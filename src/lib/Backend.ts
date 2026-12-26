import * as z from "zod/v4-mini";
import { Text } from "./legacy/TextSchema.ts";
import { DocumentData } from "./DocumentData.ts";
import { Id, type Cluster } from "./Schema.ts";
import { SerializedChatSession } from "./llm/ChatSchema";
import type { BoundaryCondition } from "./Boundary";
import { invoke } from "@tauri-apps/api/core";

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

export const VcsLegacySnapshot = z.object({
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

export type VcsLegacySnapshot = z.infer<typeof VcsLegacySnapshot>;

export const VcsSnapshot = z.object({
    docId: z.string(),
    path: z.optional(z.nullable(z.string())),
    initialCommit: Id<Commit>(),
    latestCommit: Id<Commit>(),
    currentCommit: Id<Commit>(),
    checkpointCommit: Id<Commit>(),
    nextSeq: z.number(),
    commitCount: z.number(),
    format: z.literal(2),
    doc: DocumentData,
    chats: z.array(SerializedChatSession),
});

export type VcsSnapshot = z.infer<typeof VcsSnapshot>;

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
        doc: DocumentData,
        chats: SerializedChatSession[],
        path?: string,
    ) {
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_create', {
            path: path ?? null,
            doc: z.encode(DocumentData, doc),
            chats,
        });
        return z.decode(VcsSnapshot, data);
    },

    async open(path: string) {
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_open', {path});
        return z.decode(VcsSnapshot, data);
    },

    async openLegacy(path: string) {
        const data = await invoke<z.input<typeof VcsLegacySnapshot>>('vcs_open', {path});
        return z.decode(VcsLegacySnapshot, data);
    },

    async convertLegacy(doc: DocumentData, chats: SerializedChatSession[]) {
        const data = await invoke<z.input<typeof VcsSnapshot>>('vcs_convert_legacy', {
            doc: z.encode(DocumentData, doc),
            chats,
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
        doc: DocumentData,
        chats: SerializedChatSession[],
    ) {
        await invoke<void>('vcs_save_checkpoint', {
            docId,
            currentCommit,
            doc: z.encode(DocumentData, doc),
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
}

