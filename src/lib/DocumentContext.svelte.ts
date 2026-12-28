import { EventHost } from "@the_dissidents/svelte-ui";
import * as z from "zod/v4-mini";
import { Step, Transform } from "prosemirror-transform";
import { Debug } from "./details/Util.ts";
import { VcsBackend, type Commit, type DeltaCommit, type StepsJson, type VcsSnapshot } from "./Backend.ts";
import { ChatSession } from "./llm/ChatSession.svelte.ts";
import { convertLegacyDocument } from "./LegacyConvert.ts";
import { normalizeLegacyImport } from "./LegacyImport.ts";
import { makeBlock, makeCluster, makeDoc, PaneSchema, type Cluster, type Doc, type Id } from "./Schema.ts";
import { SerializedChatSession } from "./llm/ChatSchema.ts";
import { DefaultOptions } from "./TextOptions.ts";
import { LocaleId } from "./LocaleId.ts";
import { Text as LegacyText } from "./legacy/TextSchema.ts";
import { type SideMeta, type DocumentData } from "./DocumentData.ts";
import { SqliteVersionControl } from "./VersionControl.ts";
import { AgentError } from "./agent/Protocol.ts";

function transformToSteps(tr: Transform): StepsJson | undefined {
    if (tr.steps.length === 0) return undefined;
    return {
        steps: tr.steps.map((s) => s.toJSON()),
        invertedSteps: tr.steps.map(
            (s, i) => s.invert(tr.docs[i]).toJSON(),
        ).reverse(),
    };
}

export class DocumentContext {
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
        document: DocumentData,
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
        let snapshot: VcsSnapshot;
        try {
            snapshot = await VcsBackend.open(path);
        } catch {
            snapshot = await DocumentContext.#convertLegacyOpen(path);
        }
        return await DocumentContext.#fromSnapshot(snapshot);
    }

    static async #convertLegacyOpen(path: string) {
        const legacy = await VcsBackend.openLegacy(path);
        const converted = convertLegacyDocument(legacy.source.content, legacy.target.content);
        for (const warning of converted.warnings) console.warn(warning);
        const document: DocumentData = {
            content: converted.doc,
            source: { language: legacy.source.language, options: legacy.source.options },
            target: { language: legacy.target.language, options: legacy.target.options },
        };
        return await VcsBackend.convertLegacy(document, legacy.chats);
    }

    static async createFromData(document: DocumentData, path?: string) {
        const snapshot = await VcsBackend.create(document, [], path);
        return DocumentContext.#fromSnapshot(snapshot);
    }

    static async createDemo(clusters: string[]) {
        const document = DocumentContext.#demoDocument(clusters);
        return await DocumentContext.createFromData(document);
    }

    static async fromTestClusters(clusters: string[]) {
        return await DocumentContext.createDemo(clusters);
    }

    static async importLegacy(source: unknown) {
        const { document, warnings } = normalizeLegacyImport(source);
        for (const warning of warnings) console.warn(warning);
        const legacySource = z.decode(LegacyText, document.source);
        const legacyTarget = z.decode(LegacyText, document.target);
        const converted = convertLegacyDocument(legacySource.content, legacyTarget.content);
        for (const warning of converted.warnings) console.warn(warning);
        const documentData: DocumentData = {
            content: converted.doc,
            source: { language: legacySource.language, options: legacySource.options },
            target: { language: legacyTarget.language, options: legacyTarget.options },
        };
        const chats = z.decode(z.array(SerializedChatSession), document.chats);
        const snapshot = await VcsBackend.create(documentData, chats);
        return DocumentContext.#fromSnapshot(snapshot);
    }

    static async #fromSnapshot(snapshot: VcsSnapshot) {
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

        const ctx = new DocumentContext(
            { content, source, target },
            vc,
            snapshot.currentCommit,
            chats,
        );
        ctx.#path = snapshot.path ?? undefined;
        return ctx;
    }

    static #demoDocument(clusters: string[]): DocumentData {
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
            label?: string;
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
                ...(opts?.label ? { label: opts.label } : {}),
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
        const tr = await this.#pathTransform(this.#currentCommit, cid, this.content);
        this.content = tr.doc as Doc;
        this.onTransform.dispatch(cid, tr);
        this.onDocumentChanged.dispatch();
        this.#currentCommit = cid;
        this.#vc.setCurrent(cid);
    }

    /** Move the current graph revision without creating a commit, checked against a base revision. */
    async checkoutRevision(cid: Id<Commit>, expectedBase: Id<Commit>) {
        await this.#vc.flush();
        if (this.#currentCommit !== expectedBase) {
            throw new AgentError('stale_base',
                `base ${expectedBase} is not current revision ${this.#currentCommit}`);
        }
        if (cid === expectedBase) return;

        const baseDoc = this.content;
        const tr = await this.#pathTransform(expectedBase, cid, baseDoc);
        if (this.#currentCommit !== expectedBase || this.content !== baseDoc) {
            throw new AgentError('stale_base',
                `document changed while checking out revision ${cid}`);
        }
        this.content = tr.doc as Doc;
        this.onTransform.dispatch(cid, tr);
        this.onDocumentChanged.dispatch();
        this.#currentCommit = cid;
        this.#vc.setCurrent(cid);
    }

    async getDocAtCommit(cid: Id<Commit>) {
        await this.#vc.flush();
        const baseCommit = this.#currentCommit;
        const baseDoc = this.content;
        const tr = await this.#pathTransform(baseCommit, cid, baseDoc);
        return tr.doc as Doc;
    }

    async #pathTransform(from: Id<Commit>, to: Id<Commit>, baseDoc: Doc): Promise<Transform> {
        const segments = await this.#vc.planPath(from, to);
        const tr = new Transform(baseDoc);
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
        await VcsBackend.saveCheckpoint(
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
        await VcsBackend.saveCheckpoint(
            this.docId,
            this.#currentCommit,
            { content: this.content, source: this.source, target: this.target },
            this.#chats.map((x) => x.serialize()),
        );
        await VcsBackend.saveAs(this.docId, path);
        this.#path = path;
        await this.save();
    }
}
