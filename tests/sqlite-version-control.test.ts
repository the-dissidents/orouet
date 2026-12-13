import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    append: vi.fn(async () => ({})),
    updateAttrs: vi.fn(async () => {}),
    setCurrent: vi.fn(async () => {}),
    planPath: vi.fn(async () => []),
    get: vi.fn(),
    history: vi.fn(),
    visibleHistory: vi.fn(),
    children: vi.fn(),
    count: vi.fn(async () => 0),
}));

vi.mock("$lib/Backend", () => ({
    VcsBackend: mocks,
}));

import type { Commit, VcsCommit, VcsNewCommit, VcsSnapshot } from "$lib/Backend";
import type { Id } from "$lib/Schema";
import { SqliteVersionControl } from "$lib/VersionControl";

const id = <T>(value: string) => value as Id<T>;

/** A linear chain where commit `n` has timestamp `n * 1000`. */
function getCommit(_docId: string, idValue: string): VcsCommit {
    const commitId = id<Commit>(idValue);
    if (idValue === '1') {
        return { type: 'root', id: commitId, seq: 1, attrs: { timestamp: 0 } };
    }
    const seq = Number(idValue);
    return {
        type: 'delta',
        id: commitId,
        parent: id<Commit>(String(seq - 1)),
        seq,
        attrs: { timestamp: seq * 1000 },
    };
}

function snapshot(): VcsSnapshot {
    return {
        docId: 'doc',
        initialCommit: id<Commit>('1'),
        latestCommit: id<Commit>('2'),
        currentCommit: id<Commit>('2'),
        checkpointCommit: id<Commit>('2'),
        nextSeq: 3,
        commitCount: 1,
        source: null as never,
        target: null as never,
        chats: [],
    };
}

const commit = (idValue: string, parent: string, timestamp: number): VcsNewCommit => ({
    id: id(idValue),
    parent: id(parent),
    attrs: { timestamp },
});

describe("SqliteVersionControl", () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) mock.mockClear();
        mocks.get.mockImplementation(async (docId: string, idValue: string) =>
            getCommit(docId, idValue));
        mocks.history.mockResolvedValue({ summaries: [], hasMore: false });
        mocks.visibleHistory.mockResolvedValue({ entries: [], hasMore: false });
        mocks.children.mockResolvedValue([]);
    });

    it("loads commits on demand and keeps snapshot scalars", async () => {
        const vc = new SqliteVersionControl(snapshot());

        expect(vc.latestCommit).toBe('2');
        expect(vc.commitCount).toBe(1);
        await expect(vc.get(vc.initialCommit)).resolves.toMatchObject({ type: 'root' });
        await expect(vc.get(id<Commit>('2'))).resolves.toMatchObject({
            type: 'delta',
            parent: '1',
        });
        expect(mocks.get).toHaveBeenCalledTimes(2);

        // The second lookup is served from the cache.
        await vc.get(id<Commit>('2'));
        expect(mocks.get).toHaveBeenCalledTimes(2);
    });

    it("appends locally first and drains writes only on flush", async () => {
        const vc = new SqliteVersionControl(snapshot());
        const changes: string[] = [];
        vc.onChanged.bind({}, (change) => { changes.push(change.type); });

        vc.append(commit('3', '2', 2));

        // The graph/editor can see the new commit before IPC completes.
        await expect(vc.get(id<Commit>('3'))).resolves.toMatchObject({
            type: 'delta',
            parent: '2',
        });
        expect(vc.latestCommit).toBe('3');
        expect(vc.commitCount).toBe(2);
        expect(changes).toEqual(['add']);
        expect(mocks.append).not.toHaveBeenCalled();

        await vc.flush();

        expect(mocks.append).toHaveBeenCalledOnce();
        expect(mocks.append).toHaveBeenCalledWith('doc', {
            id: '3',
            parent: '2',
            attrs: { timestamp: 2 },
        });
    });

    it("updates attrs and current commit through the debounced outbox", async () => {
        const vc = new SqliteVersionControl(snapshot());
        await vc.get(id<Commit>('2'));

        expect(vc.addAttr({ fileSaved: true })).toBe(true);
        const cached = await vc.get(id<Commit>('2'));
        expect(cached.attrs.fileSaved).toBe(true);

        vc.setCurrent(id<Commit>('1'));
        await vc.flush();

        expect(mocks.updateAttrs).toHaveBeenCalledWith('doc', '2', { fileSaved: true });
        expect(mocks.setCurrent).toHaveBeenCalledWith('doc', '1');
    });

    it("pages history backwards from the latest commit", async () => {
        const vc = new SqliteVersionControl(snapshot());
        mocks.history.mockResolvedValueOnce({
            summaries: [
                {
                    type: 'root', id: id<Commit>('1'), seq: 1,
                    attrs: { timestamp: 0 },
                },
                {
                    type: 'delta', id: id<Commit>('2'), parent: id<Commit>('1'),
                    seq: 2, attrs: { timestamp: 1 },
                },
            ],
            hasMore: false,
        });

        const seen: string[] = [];
        for await (const c of vc.history({ limit: 10 })) seen.push(c.id);

        expect(seen).toEqual(['2', '1']);
        expect(mocks.history).toHaveBeenCalledWith('doc', '3', null, 10);
    });

    it("builds a boundary-filtered graph window", async () => {
        const vc = new SqliteVersionControl(snapshot());
        mocks.visibleHistory.mockResolvedValueOnce({
            entries: [
                {
                    commit: {
                        type: 'root', id: id<Commit>('1'), seq: 1,
                        attrs: { timestamp: 0 },
                    },
                    parent: null,
                },
                {
                    commit: {
                        type: 'delta', id: id<Commit>('2'), parent: id<Commit>('1'),
                        seq: 2, attrs: { timestamp: 1 },
                    },
                    parent: id<Commit>('1'),
                },
            ],
            hasMore: false,
        });

        const window = await vc.windowForGraph({ delay: 500 }, 10);

        expect(window.sortedCommits).toEqual(['1', '2']);
        expect(window.visibleParent(id<Commit>('2'))).toBe('1');
        expect(window.hasOlder).toBe(false);
        expect(mocks.visibleHistory).toHaveBeenCalledWith('doc', { delay: 500 }, null, 10, []);
    });

    it("finds boundaries by walking the graph, not chronological history", async () => {
        mocks.children.mockImplementation(async (_docId: string, idValue: string) => {
            const seq = Number(idValue);
            return seq < 5 ? [String(seq + 1)] : [];
        });
        const vc = new SqliteVersionControl(snapshot());

        // Timestamps jump by 1000ms per commit.
        await expect(vc.findBoundary(id<Commit>('5'), 'backward', { delay: 500 }))
            .resolves.toBe('4');
        await expect(vc.findBoundary(id<Commit>('3'), 'forward', { delay: 500 }))
            .resolves.toBe('4');

        // Without a matching boundary the backward walk reaches the root.
        await expect(vc.findBoundary(id<Commit>('3'), 'backward', {}))
            .resolves.toBe('2');

        mocks.children.mockResolvedValueOnce(['3', '4']);
        await expect(vc.findBoundary(id<Commit>('2'), 'forward', { delay: 500 }))
            .resolves.toBeNull();
    });

    it("delegates path planning to the backend", async () => {
        const vc = new SqliteVersionControl(snapshot());
        const path = [{ id: '3', direction: 'forward' }] as never;
        mocks.planPath.mockResolvedValueOnce(path);

        await expect(vc.planPath(id<Commit>('2'), id<Commit>('3')))
            .resolves.toEqual(path);
    });
});
