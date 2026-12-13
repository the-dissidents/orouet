import { EventHost } from "@the_dissidents/svelte-ui";
import type { Id } from "./Schema";
import { VcsBackend, type Commit, type DeltaCommit, type RootCommit, type VcsCommit, type VcsCommitAttrs, type VcsNewCommit, type VcsPathSegment, type VcsSnapshot } from "./Backend";
import { isBoundary, type BoundaryCondition, type CommitLookup } from "./Boundary";

const HISTORY_PAGE = 256;
const CACHE_LIMIT = 4096;
const WRITE_DEBOUNCE_MS = 150;

export type VersionControlChange =
    | { type: 'add'; id: Id<Commit>; parent?: Id<Commit>; commit: Commit; }
    | { type: 'attrs'; id: Id<Commit>; commit: Commit; };

export type HistoryOptions = {
    /** Defaults to the latest commit. */
    from?: Id<Commit>;
    direction?: 'forward' | 'backward';
    limit?: number;
};

/**
 * Document-level handle. Only `get` and `history` touch the backend; writes are
 * buffered in an ordered outbox so the ProseMirror dispatch path never awaits.
 */
export interface VersionControl {
    readonly docId: string;
    readonly initialCommit: Id<Commit>;
    readonly latestCommit: Id<Commit>;
    readonly commitCount: number;
    readonly onChanged: EventHost<[change: VersionControlChange]>;

    append(commit: VcsNewCommit): Id<Commit>;
    addAttr(attrs: Partial<VcsCommitAttrs>): boolean;
    setCurrent(id: Id<Commit>): void;
    flush(): Promise<void>;

    get<C extends Commit>(id: Id<C>): Promise<C>;
    /** Chronological iteration, not a graph walk. */
    history(opts?: HistoryOptions): AsyncIterableIterator<VcsCommit>;
    children(id: Id<Commit>): Promise<Id<Commit>[]>;
    findBoundary(
        from: Id<Commit>,
        direction: 'forward' | 'backward',
        condition: BoundaryCondition,
    ): Promise<Id<Commit> | null>;

    /** Boundary-filtered, materialized view for the commit graph. */
    windowForGraph(
        condition: BoundaryCondition,
        limit: number,
        extra?: readonly Id<Commit>[],
    ): Promise<HistoryWindow>;

    planPath(from: Id<Commit>, to: Id<Commit>): Promise<VcsPathSegment[]>;
}

/**
 * A finite, materialized set of summaries. Sync accessors are total only over
 * `sortedCommits`; `get` is explicitly partial.
 */
export interface HistoryWindow {
    readonly initialCommit: Id<Commit>;
    readonly latestCommit: Id<Commit>;
    readonly sortedCommits: readonly Id<Commit>[];
    /** True when older commits exist but are not in this window. */
    readonly hasOlder: boolean;

    get<C extends Commit>(id: Id<C>): C | undefined;
    /** Nearest older visible commit; undefined when the window is truncated. */
    visibleParent(id: Id<Commit>): Id<Commit> | undefined;
    isDelta(id: Id<Commit>): id is Id<DeltaCommit>;
    isRoot(id: Id<Commit>): id is Id<RootCommit>;
}

type WindowEntry = {
    commit: VcsCommit;
    parent: Id<Commit> | null;
};

function buildWindow(
    initialCommit: Id<Commit>,
    latestCommit: Id<Commit>,
    input: WindowEntry[],
    hasOlder: boolean,
): HistoryWindow {
    const entries = input.slice().sort((a, b) => a.commit.seq - b.commit.seq);
    const byId = new Map<Id<Commit>, VcsCommit>();
    const visibleParent = new Map<Id<Commit>, Id<Commit>>();

    for (const { commit, parent } of entries) {
        byId.set(commit.id, commit);
        if (parent !== null) visibleParent.set(commit.id, parent);
    }

    return {
        initialCommit,
        latestCommit,
        sortedCommits: entries.map((e) => e.commit.id),
        hasOlder,
        get<C extends Commit>(id: Id<C>) {
            return byId.get(id) as C | undefined;
        },
        visibleParent(id) {
            return visibleParent.get(id);
        },
        isDelta(id): id is Id<DeltaCommit> {
            return byId.get(id)?.type === 'delta';
        },
        isRoot(id): id is Id<RootCommit> {
            return byId.get(id)?.type === 'root';
        },
    };
}

/**
 * SQLite-backed version control. Summaries are cached in bounded pages and
 * writes go through a debounced outbox, so the editor never awaits IPC.
 */
export class SqliteVersionControl implements VersionControl {
    readonly onChanged = new EventHost<[VersionControlChange]>();
    readonly docId: string;
    readonly initialCommit: Id<Commit>;

    #latest: Id<Commit>;
    #count: number;
    #nextSeq: number;
    /** Highest seq known to be written to the backend. */
    #persistedThrough: number;

    #cache = new Map<Id<Commit>, VcsCommit>();
    #inflight = new Map<Id<Commit>, Promise<VcsCommit>>();
    #childrenCache = new Map<Id<Commit>, Id<Commit>[]>();
    /** Children appended since the last successful write. */
    #optimisticChildren = new Map<Id<Commit>, Id<Commit>[]>();

    #pending: (() => Promise<unknown>)[] = [];
    #draining: Promise<void> | null = null;
    #timer: ReturnType<typeof setTimeout> | undefined;
    #error: unknown;

    constructor(snapshot: VcsSnapshot) {
        this.docId = snapshot.docId;
        this.initialCommit = snapshot.initialCommit;
        this.#latest = snapshot.latestCommit;
        this.#count = snapshot.commitCount;
        this.#nextSeq = snapshot.nextSeq;
        this.#persistedThrough = Number(snapshot.latestCommit);
    }

    nextCommitId() {
        return String(this.#nextSeq++) as Id<Commit>;
    }

    get latestCommit() {
        return this.#latest;
    }

    get commitCount() {
        return this.#count;
    }

    async get<C extends Commit>(id: Id<C>): Promise<C> {
        const cached = this.#cache.get(id);
        if (cached) return cached as C;

        const inflight = this.#inflight.get(id);
        if (inflight) return await inflight as C;

        const promise = VcsBackend.get(this.docId, id)
            .then((commit) => {
                this.#remember(commit);
                this.#persistedThrough = Math.max(this.#persistedThrough, commit.seq);
                return commit;
            })
            .finally(() => this.#inflight.delete(id));
        this.#inflight.set(id, promise);
        return await promise as C;
    }

    async *history(opts: HistoryOptions = {}): AsyncIterableIterator<VcsCommit> {
        const direction = opts.direction ?? 'backward';
        const limit = opts.limit ?? Number.POSITIVE_INFINITY;
        let cursor = Number(opts.from ?? this.#latest);
        let yielded = 0;

        if (direction === 'forward') {
            while (yielded < limit) {
                if (cursor > Number(this.#latest)) return;

                const id = String(cursor) as Id<Commit>;
                const cached = this.#cache.get(id);
                if (cached) {
                    yield cached;
                    yielded++;
                    cursor++;
                    continue;
                }

                if (cursor <= this.#persistedThrough) {
                    const page = await VcsBackend.history(
                        this.docId, null, String(cursor - 1),
                        Math.min(HISTORY_PAGE, limit - yielded),
                    );
                    if (page.summaries.length === 0) return;
                    for (const summary of page.summaries) {
                        this.#remember(summary);
                        yield summary;
                        yielded++;
                        cursor = summary.seq + 1;
                        if (yielded >= limit) return;
                    }
                    if (!page.hasMore) return;
                    continue;
                }

                // An optimistic commit that is not cached means a gap in the
                // outbox; do not silently skip it.
                return;
            }
            return;
        }

        while (yielded < limit) {
            if (cursor < 1) return;

            const id = String(cursor) as Id<Commit>;
            const cached = this.#cache.get(id);
            if (cached) {
                yield cached;
                yielded++;
                cursor--;
                continue;
            }

            if (cursor > this.#persistedThrough) {
                // See the forward case above.
                return;
            }

            const page = await VcsBackend.history(
                this.docId, String(cursor + 1), null,
                Math.min(HISTORY_PAGE, limit - yielded),
            );
            if (page.summaries.length === 0) return;
            for (let i = page.summaries.length - 1; i >= 0; i--) {
                const summary = page.summaries[i];
                this.#remember(summary);
                yield summary;
                yielded++;
                cursor = summary.seq - 1;
                if (yielded >= limit) return;
            }
            if (!page.hasMore) return;
        }
    }

    async children(id: Id<Commit>): Promise<Id<Commit>[]> {
        const cached = this.#childrenCache.get(id);
        if (cached) return mergeIds(cached, this.#optimisticChildren.get(id) ?? []);

        const fetched = await VcsBackend.children(this.docId, id) as Id<Commit>[];
        this.#childrenCache.set(id, fetched);
        return mergeIds(fetched, this.#optimisticChildren.get(id) ?? []);
    }

    async findBoundary(
        from: Id<Commit>,
        direction: 'forward' | 'backward',
        condition: BoundaryCondition,
    ): Promise<Id<Commit> | null> {
        if (direction === 'backward') {
            let id = from;
            for (;;) {
                const commit = await this.get(id);
                if (commit.type !== 'delta') return id;
                id = commit.parent;
                if (await this.#isBoundaryAt(id, 'backward', condition)) return id;
            }
        }

        let id = from;
        for (;;) {
            const nexts = await this.children(id);
            if (nexts.length !== 1) return null;
            id = nexts[0];
            if (await this.#isBoundaryAt(id, 'forward', condition)) return id;
        }
    }

    async windowForGraph(
        condition: BoundaryCondition,
        limit: number,
        extra: readonly Id<Commit>[] = [],
    ) {
        // The backend cannot filter commits it has not seen yet. Flushing here
        // keeps graph updates aligned with the debounced outbox.
        try {
            await this.flush();
        } catch (error) {
            console.warn('could not flush before graph layout', error);
        }

        const page = await VcsBackend.visibleHistory(
            this.docId, condition, null, limit, extra);
        const entries: WindowEntry[] = page.entries.map((entry) => ({
            commit: entry.commit,
            parent: entry.parent,
        }));
        const seen = new Set(entries.map((entry) => entry.commit.id));

        for (const id of extra) {
            if (seen.has(id) || id === this.initialCommit) continue;
            try {
                entries.push({ commit: await this.get(id), parent: null });
                seen.add(id);
            } catch (error) {
                console.warn(`could not load commit ${id} for graph`, error);
            }
        }

        return buildWindow(this.initialCommit, this.#latest, entries, page.hasMore);
    }

    addAttr(attr: Partial<VcsCommitAttrs>): boolean {
        if (this.#latest === this.initialCommit) return false;

        const latest = this.#cache.get(this.#latest);
        if (latest) {
            Object.assign(latest.attrs, attr);
            this.onChanged.dispatch({ type: 'attrs', id: this.#latest, commit: latest });
        }

        this.#enqueue(() => VcsBackend.updateAttrs(
            this.docId, this.#latest, attr as Partial<VcsCommitAttrs>));
        return true;
    }

    append(commit: VcsNewCommit): Id<Commit> {
        const id = commit.id as Id<Commit>;
        const parent = commit.parent as Id<Commit>;
        const seq = Number(id);
        const summary: VcsCommit = {
            type: 'delta',
            id,
            parent,
            attrs: { ...commit.attrs } as VcsCommitAttrs,
            seq,
        };
        this.#nextSeq = Math.max(this.#nextSeq, seq + 1);
        this.#count += 1;
        this.#latest = id;

        this.#remember(summary);
        this.#linkOptimisticChild(parent, id);

        this.onChanged.dispatch({ type: 'add', id, parent, commit: summary });
        this.#enqueue(async () => {
            await VcsBackend.append(this.docId, commit);
            this.#persistedThrough = Math.max(this.#persistedThrough, seq);
            const links = (this.#optimisticChildren.get(parent) ?? [])
                .filter((child) => child !== id);
            if (links.length === 0) this.#optimisticChildren.delete(parent);
            else this.#optimisticChildren.set(parent, links);
        });
        return id;
    }

    setCurrent(id: Id<Commit>) {
        this.#enqueue(() => VcsBackend.setCurrent(this.docId, id));
    }

    async planPath(from: Id<Commit>, to: Id<Commit>) {
        return await VcsBackend.planPath(this.docId, from, to);
    }

    async flush() {
        this.#cancelTimer();
        await this.#drain();
        if (this.#error) {
            const error = this.#error;
            this.#error = undefined;
            throw error;
        }
    }

    async #isBoundaryAt(
        id: Id<Commit>,
        direction: 'forward' | 'backward',
        condition: BoundaryCondition,
    ) {
        const commit = await this.get(id);
        const lookup = new Map<Id<Commit>, Commit>([[id, commit]]);

        let nexts: Id<Commit>[] | undefined;
        if (direction === 'forward') {
            nexts = await this.children(id);
        } else if (commit.type === 'delta') {
            nexts = [commit.parent];
        }

        if (nexts?.length === 1) {
            lookup.set(nexts[0], await this.get(nexts[0]));
        }

        const source: CommitLookup = {
            get: (x) => lookup.get(x),
            forwardLinks: (x) => x === id ? nexts : [],
        };
        return isBoundary(source, id, direction, condition);
    }

    #linkOptimisticChild(parent: Id<Commit>, child: Id<Commit>) {
        const links = this.#optimisticChildren.get(parent) ?? [];
        links.push(child);
        this.#optimisticChildren.set(parent, links);

        const cached = this.#childrenCache.get(parent);
        if (cached) cached.push(child);
    }

    #remember(commit: VcsCommit) {
        this.#cache.set(commit.id, commit);
        if (this.#cache.size <= CACHE_LIMIT) return;

        for (const key of this.#cache.keys()) {
            const cached = this.#cache.get(key);
            if (cached && cached.seq > this.#persistedThrough) continue;
            this.#cache.delete(key);
            break;
        }
    }

    #enqueue(task: () => Promise<unknown>) {
        this.#pending.push(task);
        this.#schedule();
    }

    #schedule() {
        if (this.#timer !== undefined) return;
        this.#timer = setTimeout(() => {
            this.#timer = undefined;
            void this.#drain();
        }, WRITE_DEBOUNCE_MS);
    }

    #cancelTimer() {
        if (this.#timer === undefined) return;
        clearTimeout(this.#timer);
        this.#timer = undefined;
    }

    #drain(): Promise<void> {
        if (this.#draining) return this.#draining;

        this.#draining = (async () => {
            while (this.#pending.length > 0) {
                const task = this.#pending.shift()!;
                try {
                    await task();
                } catch (error) {
                    this.#error = error;
                    console.error('VCS write failed', error);
                }
            }
            this.#draining = null;
        })();
        return this.#draining;
    }
}

function mergeIds(
    ids: readonly Id<Commit>[],
    extra: readonly Id<Commit>[],
): Id<Commit>[] {
    if (extra.length === 0) return [...ids];
    const merged = new Set(ids);
    for (const id of extra) merged.add(id);
    return [...merged];
}
