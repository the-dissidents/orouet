import * as z from "zod/v4-mini";
import { Text } from "./TextSchema";
import { UnifiedDocument } from "./UnifiedDocument.ts";
import { Id, type Cluster, type Doc } from "./legacy/Schema";
import { SerializedChatSession } from "./llm/ChatSchema";
import type { Transform } from "prosemirror-transform";
import type { BoundaryCondition } from "./Boundary";
import { invoke } from "@tauri-apps/api/core";
import { getPassword, setPassword, deletePassword } from "tauri-plugin-keyring-api";

export const Backend = {
    async saveCompressed(path: string, content: string) {
        await invoke<void>('save_compressed', {path, content});
    },

    async readCompressed(path: string) {
        return await invoke<string>('read_compressed', {path});
    },
}

export const StepJson = z.looseObject({
    stepType: z.string(),
});

export type StepJson = z.infer<typeof StepJson>;

export const StepsJson = z.object({
    steps: z.array(StepJson),
    invertedSteps: z.array(StepJson),
});

export type StepsJson = z.infer<typeof StepsJson>;

export const VcsCommitAttrs = z.object({
    timestamp: z.number(),
    label: z.optional(z.string()),
    currentCluster: z.optional(Id<Cluster>()),
    fileSaved: z.optional(z.boolean()),
    selectionSet: z.optional(z.boolean()),
});

export type VcsCommitAttrs = z.infer<typeof VcsCommitAttrs>;

// we can't use z.infer<> here because of the circular reference to Commit

export type RootCommit = {
    type: 'root';
    id: Id<Commit>;
    attrs: VcsCommitAttrs;
    seq: number;
};

export type DeltaCommit = {
    type: 'delta';
    id: Id<Commit>;
    parent: Id<Commit>;
    attrs: VcsCommitAttrs;
    seq: number;
};

export type MergeCommit = {
    type: 'merge';
    id: Id<Commit>;
    attrs: VcsCommitAttrs;
    seq: number;
};

export type Commit = RootCommit | DeltaCommit | MergeCommit;
export type VcsCommit = Commit;

export const RootCommit = z.object({
    type: z.literal('root'),
    id: Id<Commit>(),
    attrs: VcsCommitAttrs,
    seq: z.number(),
});

export const DeltaCommit = z.object({
    type: z.literal('delta'),
    id: Id<Commit>(),
    parent: Id<Commit>(),
    attrs: VcsCommitAttrs,
    seq: z.number(),
});

export const MergeCommit = z.object({
    type: z.literal('merge'),
    id: Id<Commit>(),
    attrs: VcsCommitAttrs,
    seq: z.number(),
});

export const VcsCommit = z.discriminatedUnion('type', [
    RootCommit,
    DeltaCommit,
    MergeCommit,
]);

export type Docs = {
    source: Doc;
    target: Doc;
};

export type Transforms = {
    source: Transform;
    target: Transform;
};

export const VcsSnapshot = z.object({
    docId: z.string(),
    path: z.optional(z.nullable(z.string())),
    initialCommit: Id<Commit>(),
    latestCommit: Id<Commit>(),
    currentCommit: Id<Commit>(),
    checkpointCommit: Id<Commit>(),
    nextSeq: z.number(),
    commitCount: z.number(),
    source: Text,
    target: Text,
    chats: z.array(SerializedChatSession),
});

export type VcsSnapshot = z.infer<typeof VcsSnapshot>;

export const VcsUnifiedSnapshot = z.object({
    docId: z.string(),
    path: z.optional(z.nullable(z.string())),
    initialCommit: Id<Commit>(),
    latestCommit: Id<Commit>(),
    currentCommit: Id<Commit>(),
    checkpointCommit: Id<Commit>(),
    nextSeq: z.number(),
    commitCount: z.number(),
    format: z.literal(2),
    doc: UnifiedDocument,
    chats: z.array(SerializedChatSession),
});

export type VcsUnifiedSnapshot = z.infer<typeof VcsUnifiedSnapshot>;

export const VcsHistoryPage = z.object({
    summaries: z.array(VcsCommit),
    hasMore: z.boolean(),
});

export type VcsHistoryPage = z.infer<typeof VcsHistoryPage>;

export const VcsVisibleCommit = z.object({
    commit: VcsCommit,
    parent: z.nullable(Id<Commit>()),
});

export type VcsVisibleCommit = z.infer<typeof VcsVisibleCommit>;

export const VcsVisiblePage = z.object({
    entries: z.array(VcsVisibleCommit),
    hasMore: z.boolean(),
});

export type VcsVisiblePage = z.infer<typeof VcsVisiblePage>;

export const VcsPathSegment = z.object({
    id: z.string(),
    direction: z.enum(['forward', 'backward']),
    source: z.optional(StepsJson),
    target: z.optional(StepsJson),
    doc: z.optional(StepsJson),
});

export type VcsPathSegment = z.infer<typeof VcsPathSegment>;

export const VcsNewCommit = z.object({
    id: Id<Commit>(),
    parent: Id<Commit>(),
    attrs: VcsCommitAttrs,
    source: z.optional(StepsJson),
    target: z.optional(StepsJson),
    doc: z.optional(StepsJson),
});

export type VcsNewCommit = z.input<typeof VcsNewCommit>;

export const VcsImportCommit = z.object({
    id: Id<Commit>(),
    parent: Id<Commit>(),
    kind: z.enum(['delta', 'merge']),
    attrs: VcsCommitAttrs,
    source: z.optional(StepsJson),
    target: z.optional(StepsJson),
});

export type VcsImportCommit = z.input<typeof VcsImportCommit>;

export const VcsImportDocument = z.object({
    initialCommit: Id<Commit>(),
    currentCommit: Id<Commit>(),
    source: Text,
    target: Text,
    chats: z.array(SerializedChatSession),
    commits: z.array(VcsImportCommit),
});

export type VcsImportDocument = z.input<typeof VcsImportDocument>;

export const VcsBackend = {
    async create(
        source: Text,
        target: Text,
        chats: SerializedChatSession[],
        path?: string,
    ) {
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_create', {
            path: path ?? null,
            source: z.encode(Text, source),
            target: z.encode(Text, target),
            chats,
        });
        return z.decode(VcsSnapshot, data);
    },

    async createUnified(
        doc: UnifiedDocument,
        chats: SerializedChatSession[],
        path?: string,
    ) {
        const data = await invoke<z.input<typeof VcsUnifiedSnapshot>>('vcs_create_unified', {
            path: path ?? null,
            doc: z.encode(UnifiedDocument, doc),
            chats,
        });
        return z.decode(VcsUnifiedSnapshot, data);
    },

    async open(path: string) {
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_open', {path});
        return z.decode(VcsSnapshot, data);
    },

    async openUnified(path: string) {
        const data = await invoke<z.input<typeof VcsUnifiedSnapshot>>('vcs_open', {path});
        return z.decode(VcsUnifiedSnapshot, data);
    },

    async convertToUnified(doc: UnifiedDocument, chats: SerializedChatSession[]) {
        const data = await invoke<z.input<typeof VcsUnifiedSnapshot>>('vcs_convert_to_unified', {
            doc: z.encode(UnifiedDocument, doc),
            chats,
        });
        return z.decode(VcsUnifiedSnapshot, data);
    },

    async importLegacy(document: VcsImportDocument) {
        const decoded = z.decode(VcsImportDocument, document);
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_import', {
            document: {
                ...decoded,
                source: z.encode(Text, decoded.source),
                target: z.encode(Text, decoded.target),
            },
        });
        return z.decode(VcsSnapshot, data);
    },

    async get(docId: string, id: string) {
        const data = await invoke<z.input<typeof VcsCommit>>('vcs_get', {docId, id});
        return z.decode(VcsCommit, data);
    },

    async history(
        docId: string,
        before: string | null,
        after: string | null,
        limit: number,
    ) {
        const data = await invoke<z.input<typeof VcsHistoryPage>>('vcs_history', {
            docId, before, after, limit,
        });
        return z.decode(VcsHistoryPage, data);
    },

    async visibleHistory(
        docId: string,
        condition: BoundaryCondition,
        before: string | null,
        limit: number,
        forced: readonly string[],
    ) {
        const data = await invoke<z.input<typeof VcsVisiblePage>>('vcs_visible_history', {
            docId, condition, before, limit, forced,
        });
        return z.decode(VcsVisiblePage, data);
    },

    async findBoundary(
        docId: string,
        from: string,
        direction: 'forward' | 'backward',
        condition: BoundaryCondition,
    ) {
        const data = await invoke<string | null>('vcs_find_boundary', {
            docId, from, direction, condition,
        });
        return z.decode(z.nullable(z.string()), data);
    },

    async children(docId: string, id: string) {
        return await invoke<string[]>('vcs_children', {docId, id});
    },

    async append(docId: string, commit: VcsNewCommit) {
        const data = await invoke<z.input<typeof VcsCommit>>('vcs_append', {docId, commit});
        return z.decode(VcsCommit, data);
    },

    async updateAttrs(
        docId: string, id: string, attrs: Partial<VcsCommitAttrs>,
    ) {
        await invoke<void>('vcs_update_attrs', {docId, id, attrs});
    },

    async setCurrent(docId: string, id: string) {
        await invoke<void>('vcs_set_current', {docId, id});
    },

    async saveCheckpoint(
        docId: string,
        currentCommit: string,
        source: Text,
        target: Text,
        chats: SerializedChatSession[],
    ) {
        await invoke<void>('vcs_save_checkpoint', {
            docId,
            currentCommit,
            source: z.encode(Text, source),
            target: z.encode(Text, target),
            chats,
        });
    },

    async saveCheckpointUnified(
        docId: string,
        currentCommit: string,
        doc: UnifiedDocument,
        chats: SerializedChatSession[],
    ) {
        await invoke<void>('vcs_save_checkpoint_unified', {
            docId,
            currentCommit,
            doc: z.encode(UnifiedDocument, doc),
            chats,
        });
    },

    async planPath(docId: string, from: string, to: string) {
        const data = await invoke<z.input<typeof VcsPathSegment>[]>('vcs_plan_path', {docId, from, to});
        return z.decode(z.array(VcsPathSegment), data);
    },

    async count(docId: string) {
        const data = await invoke<number>('vcs_count', {docId});
        return z.decode(z.number(), data);
    },

    async saveAs(docId: string, path: string) {
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_save_as', {docId, path});
        return z.decode(VcsSnapshot, data);
    },

    async saveAsUnified(docId: string, path: string) {
        const data = await invoke<z.input<typeof VcsUnifiedSnapshot>>('vcs_save_as', {docId, path});
        return z.decode(VcsUnifiedSnapshot, data);
    },
}

export const Secrets = {
    async get(name: string) {
        const value = await getPassword('secret', name);
        return value ?? null;
    },

    async set(name: string, value: string) {
        await setPassword('secret', name, value);
    },

    async delete(name: string) {
        await deletePassword('secret', name);
    },
}
