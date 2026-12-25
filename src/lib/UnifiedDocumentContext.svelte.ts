import { EventHost } from "@the_dissidents/svelte-ui";
import * as z from "zod/v4-mini";
import { Step, Transform } from "prosemirror-transform";
import { Debug } from "./details/Util.ts";
import { VcsBackend, type Commit, type DeltaCommit, type StepsJson, type VcsUnifiedSnapshot } from "./Backend.ts";
import { ChatSession } from "./llm/ChatSession.svelte.ts";
import { convertLegacyDocument } from "./LegacyConvert.ts";
import { normalizeLegacyImport } from "./LegacyImport.ts";
import { makeBlock, makeCluster, makeDoc, PaneSchema, type Cluster, type Doc, type Id } from "./Schema.ts";
import { SerializedChatSession } from "./llm/ChatSchema.ts";
import { DefaultOptions } from "./TextOptions.ts";
import { Text as LegacyText, type LocaleId } from "./TextSchema.ts";
import { type SideMeta, type UnifiedDocument } from "./UnifiedDocument.ts";
import { SqliteVersionControl } from "./VersionControl.ts";

function transformToSteps(tr: Transform): StepsJson | undefined {
    if (tr.steps.length === 0) return undefined;
    return {
        steps: tr.steps.map((s) => s.toJSON()),
        invertedSteps: tr.steps.map(
            (s, i) => s.invert(tr.docs[i]).toJSON(),
        ).reverse(),
    };
}

export class UnifiedDocumentContext {
    content: Doc;
    source: SideMeta;
    target: SideMeta;

    currentCluster = $state<Id<Cluster>>();
    currentDiffCommit = $state<Id<Commit>>();

    #currentCommit: Id<Commit>;
    #vc: SqliteVersionControl;
    #chats = $state<ChatSession[]>([]);
    #path: string | undefined;
    #lastTimestamp = 0;

    get chats() { return this.#chats; }
    get path() { return this.#path; }
    get commitCount() { return this.#vc.commitCount; }
    get docId() { return this.#vc.docId; }

    /** Dispatched when a transform is applied externally. Editors update their state from the steps. */
    readonly onTransform = new EventHost<[cid: Id<Commit>, tr: Transform]>();

    /** Fired after the document content changed. */
    readonly onDocumentChanged = new EventHost<[]>();

    private constructor(
        document: UnifiedDocument,
        vc: SqliteVersionControl,
        currentCommit: Id<Commit>,
        chats: ChatSession[] = [],
    ) {
        Debug.assert(document.content.type === PaneSchema.topNodeType);

        this.source = $state(document.source);
        this.target = $state(document.target);
        this.content = $state.raw(document.content);
        this.#vc = vc;
        this.#currentCommit = $state(currentCommit);
        this.#chats = chats;
    }

    static async open(path: string) {
        let snapshot: VcsUnifiedSnapshot;
        try {
            snapshot = await VcsBackend.openUnified(path);
        } catch {
            snapshot = await UnifiedDocumentContext.#convertLegacyOpen(path);
        }
        return await UnifiedDocumentContext.#fromSnapshot(snapshot);
    }

    static async #convertLegacyOpen(path: string) {
        const legacy = await VcsBackend.open(path);
        const converted = convertLegacyDocument(legacy.source.content, legacy.target.content);
        for (const warning of converted.warnings) console.warn(warning);
        const unified: UnifiedDocument = {
            content: converted.doc,
            source: { language: legacy.source.language, options: legacy.source.options },
            target: { language: legacy.target.language, options: legacy.target.options },
        };
        return await VcsBackend.convertToUnified(unified, legacy.chats);
    }

    static async createDemo(clusters: string[]) {
        const document = UnifiedDocumentContext.#demoDocument(clusters);
        const snapshot = await VcsBackend.createUnified(document, []);
        return UnifiedDocumentContext.#fromSnapshot(snapshot);
    }

    static async fromTestClusters(clusters: string[]) {
        return await UnifiedDocumentContext.createDemo(clusters);
    }

    static async importLegacy(source: unknown) {
        const { document, warnings } = normalizeLegacyImport(source);
        for (const warning of warnings) console.warn(warning);
        const legacySource = z.decode(LegacyText, document.source);
        const legacyTarget = z.decode(LegacyText, document.target);
        const converted = convertLegacyDocument(legacySource.content, legacyTarget.content);
        for (const warning of converted.warnings) console.warn(warning);
        const unified: UnifiedDocument = {
            content: converted.doc,
            source: { language: legacySource.language, options: legacySource.options },
            target: { language: legacyTarget.language, options: legacyTarget.options },
        };
        const chats = z.decode(z.array(SerializedChatSession), document.chats);
        const snapshot = await VcsBackend.createUnified(unified, chats);
        return UnifiedDocumentContext.#fromSnapshot(snapshot);
    }

    static async #fromSnapshot(snapshot: VcsUnifiedSnapshot) {
        const chats = snapshot.chats.map((x) => ChatSession.deserialize(x));
        const vc = new SqliteVersionControl(snapshot);
        // `addAttr` targets the latest commit; keep it resident so saving works
        // before the graph has loaded its first window.
        await vc.get(snapshot.latestCommit);

        let content = snapshot.doc.content;
        let source = snapshot.doc.source;
        let target = snapshot.doc.target;

        // The checkpoint may lag behind currentCommit after a crash. Replay
        // only the commits between checkpoint and current.
        if (snapshot.checkpointCommit !== snapshot.currentCommit) {
            const segments = await vc.planPath(snapshot.checkpointCommit, snapshot.currentCommit);
            const tr = new Transform(content);
            for (const segment of segments) {
                const steps = segment.direction === 'backward'
                    ? segment.doc?.invertedSteps
                    : segment.doc?.steps;
                for (const raw of steps ?? []) tr.step(Step.fromJSON(PaneSchema, raw));
            }
            content = tr.doc as Doc;
        }

        const ctx = new UnifiedDocumentContext(
            { content, source, target },
            vc,
            snapshot.currentCommit,
            chats,
        );
        ctx.#path = snapshot.path ?? undefined;
        return ctx;
    }

    static #demoDocument(clusters: string[]): UnifiedDocument {
        const nodes = clusters.map((text, i) => {
            const _id = `demo-${i}` as Id<Cluster>;
            return makeCluster(
                [makeBlock(PaneSchema.text(text.trim()))],
                [makeBlock()],
                'text',
                _id,
            );
        });
        return {
            content: makeDoc(nodes),
            source: {
                language: ['en', null, null] as LocaleId,
                options: DefaultOptions.en,
            },
            target: {
                language: ['zh', null, 'CN'] as LocaleId,
                options: DefaultOptions.zh,
            },
        };
    }

    get currentCommitId() {
        return this.#currentCommit;
    }

    get versionControl() {
        return this.#vc;
    }

    async flush() {
        await this.#vc.flush();
    }

    addTransform(
        tr: Transform,
        opts?: {
            cid?: Id<DeltaCommit>;
            /** The editor already applied the transform and updated `content`. */
            internal?: boolean;
        },
    ) {
        if (tr.steps.length === 0) return;

        const _id = opts?.cid ?? this.#vc.nextCommitId() as Id<DeltaCommit>;
        const timestamp = Math.max(Date.now(), this.#lastTimestamp + 1);
        this.#lastTimestamp = timestamp;
        this.#vc.append({
            id: _id,
            attrs: {
                timestamp,
                currentCluster: this.currentCluster,
            },
            doc: transformToSteps(tr),
            parent: this.#currentCommit,
        });

        if (!opts?.internal) {
            this.content = tr.doc as Doc;
            this.onTransform.dispatch(_id, tr);
            this.onDocumentChanged.dispatch();
        }
        this.#currentCommit = _id;
    }

    async revertTo(cid: Id<Commit>) {
        await this.#vc.flush();
        const tr = await this.#pathTransform(this.#currentCommit, cid);
        Debug.assert(!!tr);
        this.content = tr.doc as Doc;
        this.onTransform.dispatch(cid, tr);
        this.onDocumentChanged.dispatch();
        this.#currentCommit = cid;
        this.#vc.setCurrent(cid);
    }

    async getDocAtCommit(cid: Id<Commit>) {
        await this.#vc.flush();
        const tr = await this.#pathTransform(this.#currentCommit, cid);
        Debug.assert(!!tr);
        return tr.doc as Doc;
    }

    async #pathTransform(from: Id<Commit>, to: Id<Commit>): Promise<Transform> {
        const segments = await this.#vc.planPath(from, to);
        const tr = new Transform(this.content);
        for (const segment of segments) {
            const steps = segment.direction === 'backward'
                ? segment.doc?.invertedSteps
                : segment.doc?.steps;
            for (const raw of steps ?? []) tr.step(Step.fromJSON(PaneSchema, raw));
        }
        return tr;
    }

    async save() {
        await this.#vc.flush();
        await VcsBackend.saveCheckpointUnified(
            this.docId,
            this.#currentCommit,
            { content: this.content, source: this.source, target: this.target },
            this.#chats.map((x) => x.serialize()),
        );
        this.#vc.addAttr({ fileSaved: true });
        await this.#vc.flush();
    }

    async saveAs(path: string) {
        await this.#vc.flush();
        await VcsBackend.saveCheckpointUnified(
            this.docId,
            this.#currentCommit,
            { content: this.content, source: this.source, target: this.target },
            this.#chats.map((x) => x.serialize()),
        );
        await VcsBackend.saveAsUnified(this.docId, path);
        this.#path = path;
        await this.save();
    }
}
