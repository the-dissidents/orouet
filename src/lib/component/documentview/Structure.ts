import type { EditorState, Transaction } from "prosemirror-state";
import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import { canContain, findNodeById, isCluster, makeBlock, makeCluster, makeContainer, type Cluster, type Container, type ContainerType, type Doc } from "#lib/Schema.ts";
import { leafSelectionAt } from "./Commands.ts";

export const InsertableContainerTypes: readonly ContainerType[] = [
    'section', 'blockquote', 'dialogue', 'list', 'notes',
];

function wrapCluster(type: ContainerType, cluster: Cluster): { node: Container; clusterOffset: number } {
    if (type === 'list') {
        const item = makeContainer('list_item', [cluster]);
        return { node: makeContainer('list', [item]), clusterOffset: 2 };
    }
    if (type === 'notes') {
        const item = makeContainer('note_item', [cluster]);
        return { node: makeContainer('notes', [item]), clusterOffset: 2 };
    }
    return { node: makeContainer(type, [cluster]), clusterOffset: 1 };
}

function wrapEmptyCluster(type: ContainerType): { node: Container; cluster: Cluster } {
    const cluster = makeCluster([makeBlock()], [makeBlock()], 'text');
    return { node: wrapCluster(type, cluster).node, cluster };
}

export function turnClusterIntoContainer(
    state: EditorState,
    clusterId: string,
    type: ContainerType,
): Transaction | null {
    const pointer = findNodeById(state.doc as Doc, clusterId);
    if (!pointer || !isCluster(pointer.node)) return null;
    const cluster = pointer.node;
    const { node, clusterOffset } = wrapCluster(type, cluster);
    if (!canContain(pointer.parent, node)) return null;

    const tr = state.tr.replaceWith(pointer.pos, pointer.pos + cluster.nodeSize, node);
    const newClusterPos = pointer.pos + clusterOffset;
    const oldSelection = state.selection;

    if (oldSelection instanceof NodeSelection && oldSelection.node === cluster) {
        tr.setSelection(NodeSelection.create(tr.doc, newClusterPos));
    } else if (oldSelection.from >= pointer.pos && oldSelection.to <= pointer.pos + cluster.nodeSize) {
        const delta = newClusterPos - pointer.pos;
        const from = Math.min(tr.doc.content.size, oldSelection.from + delta);
        const to = Math.min(tr.doc.content.size, oldSelection.to + delta);
        try {
            tr.setSelection(TextSelection.create(tr.doc, from, to));
        } catch {
            tr.setSelection(Selection.near(tr.doc.resolve(from)));
        }
    } else {
        tr.setSelection(oldSelection.map(tr.doc, tr.mapping));
    }
    return tr;
}

export function insertContainerBelow(
    state: EditorState,
    clusterId: string,
    type: ContainerType,
): Transaction | null {
    const pointer = findNodeById(state.doc as Doc, clusterId);
    if (!pointer || !isCluster(pointer.node)) return null;
    const { node, cluster: emptyCluster } = wrapEmptyCluster(type);
    if (!canContain(pointer.parent, node)) return null;

    const insertPos = pointer.pos + pointer.node.nodeSize;
    const tr = state.tr.insert(insertPos, node);
    const emptyPointer = findNodeById(tr.doc as Doc, emptyCluster.attrs.id);
    if (!emptyPointer) return null;
    const selection = leafSelectionAt(tr.doc as Doc, emptyPointer, 'source', 'start');
    if (selection) tr.setSelection(selection);
    return tr;
}

export function canInsertListItemBelow(state: EditorState, clusterId: string): boolean {
    const pointer = findNodeById(state.doc as Doc, clusterId);
    if (!pointer || !isCluster(pointer.node)) return false;
    const parent = pointer.ancestors.at(-1);
    if (!parent || parent.attrs.type !== 'list_item') return false;
    const itemPointer = findNodeById(state.doc as Doc, parent.attrs.id);
    const list = itemPointer?.ancestors.at(-1);
    return !!list && list.attrs.type === 'list';
}

export function insertListItemBelow(
    state: EditorState,
    clusterId: string,
): Transaction | null {
    if (!canInsertListItemBelow(state, clusterId)) return null;
    const pointer = findNodeById(state.doc as Doc, clusterId);
    if (!pointer) return null;
    const item = pointer.ancestors.at(-1)!;
    const itemPointer = findNodeById(state.doc as Doc, item.attrs.id);
    if (!itemPointer) return null;

    const emptyCluster = makeCluster([makeBlock()], [makeBlock()], 'text');
    const listItem = makeContainer('list_item', [emptyCluster]);
    const insertPos = itemPointer.pos + itemPointer.node.nodeSize;
    const tr = state.tr.insert(insertPos, listItem);
    const emptyPointer = findNodeById(tr.doc as Doc, emptyCluster.attrs.id);
    if (!emptyPointer) return null;
    const selection = leafSelectionAt(tr.doc as Doc, emptyPointer, 'source', 'start');
    if (selection) tr.setSelection(selection);
    return tr;
}

export function canTurnClusterIntoContainer(
    state: EditorState,
    clusterId: string,
    type: ContainerType,
): boolean {
    return turnClusterIntoContainer(state, clusterId, type) !== null;
}

export function canInsertContainerBelow(
    state: EditorState,
    clusterId: string,
    type: ContainerType,
): boolean {
    return insertContainerBelow(state, clusterId, type) !== null;
}
