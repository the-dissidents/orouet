import { chainCommands, deleteSelection, joinBackward, newlineInCode, toggleMark } from "prosemirror-commands";
import { Fragment } from "prosemirror-model";
import type { Command, Transaction } from "prosemirror-state";
import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import { canContain, documentNodes, findNodeById, id, isCluster, isContainer, isDoc, makeBlock, makeCluster, PaneSchema, type Block, type Cluster, type Container, type Doc, type NodePointer } from "#lib/Schema.ts";
import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
import type { BoundaryCondition } from "#lib/Boundary.ts";

function enclosingSideInfo(doc: Doc, pos: number) {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (node.type === PaneSchema.nodes.source || node.type === PaneSchema.nodes.target) {
            return { side: node.type.name as 'source' | 'target', pos: $pos.before(depth), node, depth };
        }
    }
    return null;
}

export function pointerAtPos(doc: Doc, pos: number): NodePointer | null {
    for (const pointer of documentNodes(doc)) {
        if (pointer.pos === pos) return pointer;
    }
    return null;
}

function clusterPointerAt(doc: Doc, pos: number): NodePointer | null {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (isCluster(node)) return findNodeById(doc, node.attrs.id);
    }
    return null;
}

export function leafSelectionAt(doc: Doc, pointer: NodePointer, side: 'source' | 'target', edge: 'start' | 'end') {
    if (!isCluster(pointer.node)) return null;
    const cluster = pointer.node;
    const source = cluster.child(0);
    const sideNode = side === 'source' ? source : cluster.child(1);
    const sidePos = side === 'source' ? pointer.pos + 1 : pointer.pos + 1 + source.nodeSize;
    const resolved = edge === 'start'
        ? doc.resolve(sidePos + 1)
        : doc.resolve(sidePos + sideNode.nodeSize - 1);
    return edge === 'start'
        ? TextSelection.near(resolved, 1)
        : TextSelection.near(resolved, -1);
}

export const stopIfAcrossSides: Command = (state) => {
    const a = enclosingSideInfo(state.doc as Doc, state.selection.from);
    const b = enclosingSideInfo(state.doc as Doc, state.selection.to);
    return a?.pos !== b?.pos;
};

export const splitBlock: Command = (state, dispatch) => {
    const { $from, $to } = state.selection;
    if (!$from.sameParent($to)) return false;
    if ($from.parent.type !== PaneSchema.nodes.block) return false;
    if (dispatch) {
        const tr = state.tr.split($from.pos, undefined, [{
            type: PaneSchema.nodes.block,
            attrs: {},
        }]);
        dispatch(tr.scrollIntoView());
    }
    return true;
};

export const mergeBlockUpIfAtStart: Command = (state, dispatch, view) => {
    const { $from } = state.selection;
    if ($from.parent.type !== PaneSchema.nodes.block) return false;
    if ($from.parentOffset > 0) return false;
    const blockIndex = $from.index($from.depth - 1);
    if (blockIndex === 0) return true;
    return joinBackward(state, dispatch, view);
};

export const gotoPrevBlockIfAtStart: Command = (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.parentOffset > 0) return false;
    const side = enclosingSideInfo(state.doc as Doc, $from.pos);
    if (!side) return false;
    const target = Selection.near(state.doc.resolve($from.pos - 1), -1);
    if (!target) return false;
    const targetSide = enclosingSideInfo(state.doc as Doc, target.from);
    if (!targetSide || targetSide.side !== side.side) return false;
    if (dispatch) dispatch(state.tr.setSelection(target).scrollIntoView());
    return true;
};

export const gotoNextBlockIfAtEnd: Command = (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.parentOffset < $from.parent.content.size) return false;
    const side = enclosingSideInfo(state.doc as Doc, $from.pos);
    if (!side) return false;
    const target = Selection.near(state.doc.resolve($from.pos + 1), 1);
    if (!target) return false;
    const targetSide = enclosingSideInfo(state.doc as Doc, target.from);
    if (!targetSide || targetSide.side !== side.side) return false;
    if (dispatch) dispatch(state.tr.setSelection(target).scrollIntoView());
    return true;
};

export const selectAllInSide: Command = (state, dispatch) => {
    const side = enclosingSideInfo(state.doc as Doc, state.selection.from);
    if (!side) return false;
    const from = TextSelection.near(state.doc.resolve(side.pos + 1), 1);
    const to = TextSelection.near(state.doc.resolve(side.pos + side.node.nodeSize - 1), -1);
    if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, from.from, to.to)));
    return true;
};

export const gotoPrevCluster: Command = (state, dispatch) => {
    const side = enclosingSideInfo(state.doc as Doc, state.selection.from);
    if (!side) return false;
    const clusters = [...documentNodes(state.doc as Doc)].filter((p) => isCluster(p.node));
    const current = clusterPointerAt(state.doc as Doc, state.selection.from);
    if (!current) return false;
    const index = clusters.findIndex((p) => p.node.attrs.id === current.node.attrs.id);
    const previous = clusters[index - 1];
    if (!previous) return false;
    const selection = leafSelectionAt(state.doc as Doc, previous, side.side, 'end');
    if (!selection) return false;
    if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
    return true;
};

export const gotoNextCluster: Command = (state, dispatch) => {
    const side = enclosingSideInfo(state.doc as Doc, state.selection.from);
    if (!side) return false;
    const clusters = [...documentNodes(state.doc as Doc)].filter((p) => isCluster(p.node));
    const current = clusterPointerAt(state.doc as Doc, state.selection.from);
    if (!current) return false;
    const index = clusters.findIndex((p) => p.node.attrs.id === current.node.attrs.id);
    const next = clusters[index + 1];
    if (!next) return false;
    const selection = leafSelectionAt(state.doc as Doc, next, side.side, 'start');
    if (!selection) return false;
    if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
    return true;
};

export const jumpToOtherSide: Command = (state, dispatch) => {
    if (state.selection instanceof NodeSelection) return false;
    const current = enclosingSideInfo(state.doc as Doc, state.selection.from);
    if (!current) return false;
    const pointer = clusterPointerAt(state.doc as Doc, state.selection.from);
    if (!pointer || !isCluster(pointer.node)) return false;
    const cluster = pointer.node;
    const source = cluster.child(0);
    const targetSide = current.side === 'source' ? 'target' : 'source';
    const targetNode = targetSide === 'source' ? source : cluster.child(1);
    const targetPos = targetSide === 'source' ? pointer.pos + 1 : pointer.pos + 1 + source.nodeSize;

    const $from = state.selection.$from;
    const blockIndex = $from.index(current.depth);
    const offset = $from.parentOffset;
    const targetBlockIndex = Math.min(blockIndex, targetNode.childCount - 1);
    let blockStart = targetPos + 1;
    for (let i = 0; i < targetBlockIndex; i++) blockStart += targetNode.child(i).nodeSize;
    blockStart += 1;
    const targetBlock = targetNode.child(targetBlockIndex);
    const targetPosInBlock = blockStart + Math.min(offset, targetBlock.content.size);
    const selection = TextSelection.create(state.doc, targetPosInBlock);
    if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
    return true;
};

function siblingPositions(pointer: NodePointer) {
    const positions: number[] = [];
    let pos = pointer.pos;
    for (let i = 0; i < pointer.index; i++) {
        pos -= pointer.parent.child(i).nodeSize;
    }
    for (let i = 0; i < pointer.parent.childCount; i++) {
        positions.push(pos);
        pos += pointer.parent.child(i).nodeSize;
    }
    return positions;
}

export const splitCluster: Command = (state, dispatch) => {
    const selection = state.selection;
    if (!(selection instanceof TextSelection)) return false;
    const side = enclosingSideInfo(state.doc as Doc, selection.from);
    if (!side) return false;
    const pointer = clusterPointerAt(state.doc as Doc, selection.from);
    if (!pointer || !isCluster(pointer.node)) return false;
    const cluster = pointer.node;
    const $from = selection.$from;
    const blockIndex = $from.index(side.depth);
    const offset = $from.parentOffset;
    const block = $from.parent as Block;
    const sourceBlocks = cluster.child(0).children as Block[];
    const targetBlocks = cluster.child(1).children as Block[];

    const beforeBlock = makeBlock(block.content.cut(0, offset));
    const afterBlock = makeBlock(block.content.cut(offset));

    const firstSideBlocks = [...(side.side === 'source' ? sourceBlocks : targetBlocks)]
        .slice(0, blockIndex);
    firstSideBlocks.push(beforeBlock);
    const secondSideBlocks = [afterBlock, ...(side.side === 'source' ? sourceBlocks : targetBlocks).slice(blockIndex + 1)];

    const first = makeCluster(
        side.side === 'source' ? firstSideBlocks : sourceBlocks,
        side.side === 'target' ? firstSideBlocks : targetBlocks,
        cluster.attrs.kind,
        cluster.attrs.id,
    );
    const secondId = id<Cluster>();
    const second = makeCluster(
        side.side === 'source' ? secondSideBlocks : [makeBlock()],
        side.side === 'target' ? secondSideBlocks : [makeBlock()],
        cluster.attrs.kind,
        secondId,
    );

    if (!dispatch) return true;
    const tr = state.tr.replaceWith(pointer.pos, pointer.pos + cluster.nodeSize, [first, second]);
    const secondPointer = findNodeById(tr.doc as Doc, secondId);
    if (secondPointer) {
        const nextSelection = leafSelectionAt(tr.doc as Doc, secondPointer, side.side, 'start');
        if (nextSelection) tr.setSelection(nextSelection);
    }
    dispatch(tr.scrollIntoView());
    return true;
};

export const mergeClusterUp: Command = (state, dispatch) => {
    if (!(state.selection instanceof TextSelection)) return false;
    const side = enclosingSideInfo(state.doc as Doc, state.selection.from);
    if (!side) return false;
    const clusters = [...documentNodes(state.doc as Doc)].filter((p) => isCluster(p.node));
    const current = clusterPointerAt(state.doc as Doc, state.selection.from);
    if (!current) return false;
    const index = clusters.findIndex((p) => p.node.attrs.id === current.node.attrs.id);
    const previous = clusters[index - 1];
    if (!previous || !isCluster(previous.node) || !isCluster(current.node)) return false;
    if (!dispatch) return true;
    const combined = makeCluster(
        [...previous.node.child(0).children, ...current.node.child(0).children] as Block[],
        [...previous.node.child(1).children, ...current.node.child(1).children] as Block[],
        previous.node.attrs.kind,
        previous.node.attrs.id,
    );
    const tr = state.tr.replaceWith(current.pos, current.pos + current.node.nodeSize, Fragment.empty);
    tr.replaceWith(previous.pos, previous.pos + previous.node.nodeSize, combined);
    const mergedPointer = findNodeById(tr.doc as Doc, previous.node.attrs.id);
    if (mergedPointer && isCluster(mergedPointer.node)) {
        const sideIndex = side.side === 'source' ? 0 : 1;
        const sideNode = mergedPointer.node.child(sideIndex);
        const sidePos = mergedPointer.pos + 1 + (sideIndex === 1 ? mergedPointer.node.child(0).nodeSize : 0);
        const previousBlockCount = previous.node.child(sideIndex).childCount;
        let blockPos = sidePos + 1;
        for (let i = 0; i < previousBlockCount; i++) {
            blockPos += sideNode.child(i).nodeSize;
        }
        const selection = TextSelection.near(tr.doc.resolve(blockPos + 1), 1);
        if (selection) tr.setSelection(selection);
    }
    dispatch(tr.scrollIntoView());
    return true;
};

export const altEnterKey: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) return enterSelectedNode(state, dispatch);
    return splitCluster(state, dispatch, view);
};

export const altBackspaceKey: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) return deleteSelection(state, dispatch, view);
    return mergeClusterUp(state, dispatch, view);
};

export const nodeNavUp: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
    if (!pointer || pointer.index === 0) return false;
    const positions = siblingPositions(pointer);
    const selection = NodeSelection.create(state.doc, positions[pointer.index - 1]);
    if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
    return true;
};

export const nodeNavDown: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
    if (!pointer || pointer.index >= pointer.parent.childCount - 1) return false;
    const positions = siblingPositions(pointer);
    const selection = NodeSelection.create(state.doc, positions[pointer.index + 1]);
    if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
    return true;
};

export const moveSelectedUp: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    return moveSelected(state, dispatch, -1);
};

export const moveSelectedDown: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    return moveSelected(state, dispatch, 1);
};

function moveSelected(state: import("prosemirror-state").EditorState, dispatch: ((tr: Transaction) => void) | undefined, delta: number) {
    if (!(state.selection instanceof NodeSelection)) return false;
    const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
    if (!pointer) return false;
    const targetIndex = pointer.index + delta;
    if (targetIndex < 0 || targetIndex >= pointer.parent.childCount) return false;
    const positions = siblingPositions(pointer);
    const insertPos = targetIndex > pointer.index
        ? positions[targetIndex] + pointer.parent.child(targetIndex).nodeSize
        : positions[targetIndex];
    if (!dispatch) return true;
    const tr = state.tr;
    tr.delete(pointer.pos, pointer.pos + pointer.node.nodeSize);
    const adjusted = targetIndex > pointer.index ? insertPos - pointer.node.nodeSize : insertPos;
    tr.insert(adjusted, pointer.node);
    const moved = findNodeById(tr.doc as Doc, pointer.node.attrs.id);
    if (moved) tr.setSelection(NodeSelection.create(tr.doc, moved.pos));
    dispatch(tr.scrollIntoView());
    return true;
}

function replaceParent(
    state: import("prosemirror-state").EditorState,
    pointer: NodePointer,
    children: readonly import("prosemirror-model").Node[],
) {
    const tr = state.tr;
    const fragment = Fragment.fromArray(children as import("prosemirror-model").Node[]);
    if (isDoc(pointer.parent)) {
        tr.replaceWith(0, state.doc.content.size, fragment);
    } else {
        const parentPointer = findNodeById(state.doc as Doc, pointer.parent.attrs.id);
        if (!parentPointer) return null;
        const parentPos = parentPointer.pos;
        tr.replaceWith(parentPos, parentPos + pointer.parent.nodeSize, pointer.parent.copy(fragment));
    }
    return tr;
}

export const indentSelected: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
    if (!pointer || pointer.index === 0) return false;
    const previous = pointer.parent.child(pointer.index - 1);
    if (!isContainer(previous)) return false;
    if (!canContain(previous, pointer.node)) return false;
    if (!dispatch) return true;
    const children = [...pointer.parent.content.content];
    children.splice(pointer.index, 1);
    children[pointer.index - 1] = previous.copy(previous.content.append(Fragment.from(pointer.node)));
    const tr = replaceParent(state, pointer, children);
    if (!tr) return false;
    const moved = findNodeById(tr.doc as Doc, pointer.node.attrs.id);
    if (moved) tr.setSelection(NodeSelection.create(tr.doc, moved.pos));
    dispatch(tr.scrollIntoView());
    return true;
};

export const outdentSelected: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
    if (!pointer || pointer.ancestors.length === 0) return false;
    const parent = pointer.ancestors.at(-1)!;
    if (!isContainer(parent)) return false;
    const parentPointer = findNodeById(state.doc as Doc, parent.attrs.id);
    if (!parentPointer) return false;
    const grandParent = parentPointer.parent;
    if (!canContain(grandParent, pointer.node)) return false;
    if (!dispatch) return true;
    if (!isDoc(grandParent) && !isContainer(grandParent)) return false;
    const parentChildren = [...parent.content.content];
    parentChildren.splice(pointer.index, 1);
    const grandChildren = [...grandParent.content.content];
    grandChildren[parentPointer.index] = parent.copy(Fragment.fromArray(parentChildren));
    grandChildren.splice(parentPointer.index + 1, 0, pointer.node);
    const tr = state.tr;
    if (isDoc(grandParent)) {
        tr.replaceWith(0, state.doc.content.size, Fragment.fromArray(grandChildren));
    } else {
        const grandPointer = findNodeById(state.doc as Doc, grandParent.attrs.id);
        if (!grandPointer) return false;
        tr.replaceWith(grandPointer.pos, grandPointer.pos + grandParent.nodeSize, grandParent.copy(Fragment.fromArray(grandChildren)));
    }
    const moved = findNodeById(tr.doc as Doc, pointer.node.attrs.id);
    if (moved) tr.setSelection(NodeSelection.create(tr.doc, moved.pos));
    dispatch(tr.scrollIntoView());
    return true;
};

export const selectParentNode: Command = (state, dispatch) => {
    const selection = state.selection;
    if (selection instanceof NodeSelection) {
        const pointer = pointerAtPos(state.doc as Doc, selection.from);
        if (!pointer) return false;
        const parent = pointer.ancestors.at(-1);
        if (parent) {
            const parentPointer = findNodeById(state.doc as Doc, parent.attrs.id);
            if (parentPointer && dispatch) {
                dispatch(state.tr.setSelection(NodeSelection.create(state.doc, parentPointer.pos)));
            }
            return true;
        }
        if (dispatch) {
            const next = Selection.near(state.doc.resolve(pointer.pos + 1), 1);
            dispatch(state.tr.setSelection(next));
        }
        return true;
    }
    const cluster = clusterPointerAt(state.doc as Doc, selection.from);
    if (!cluster) return false;
    if (dispatch) dispatch(state.tr.setSelection(NodeSelection.create(state.doc, cluster.pos)));
    return true;
};

export const enterSelectedNode: Command = (state, dispatch) => {
    if (!(state.selection instanceof NodeSelection)) return false;
    const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
    if (!pointer) return false;
    if (isCluster(pointer.node)) {
        const selection = leafSelectionAt(state.doc as Doc, pointer, 'source', 'start');
        if (selection && dispatch) dispatch(state.tr.setSelection(selection));
        return true;
    }
    const firstCluster = [...documentNodes(state.doc as Doc)].find((p) => isCluster(p.node) && p.ancestors.includes(pointer.node as Container));
    if (!firstCluster) return true;
    const selection = leafSelectionAt(state.doc as Doc, firstCluster, 'source', 'start');
    if (selection && dispatch) dispatch(state.tr.setSelection(selection));
    return true;
};

const historyBoundary: BoundaryCondition = {
    delay: 1000,
    hasLabel: true,
};

export const undo: (dc: UnifiedDocumentContext) => Command = (dc) => () => {
    void (async () => {
        const id = await dc.versionControl.findBoundary(
            dc.currentCommitId, 'backward', historyBoundary);
        if (id) await dc.revertTo(id);
    })().catch((e) => console.warn('undo failed', e));
    return true;
};

export const redo: (dc: UnifiedDocumentContext) => Command = (dc) => () => {
    void (async () => {
        const id = await dc.versionControl.findBoundary(
            dc.currentCommitId, 'forward', historyBoundary);
        if (id) await dc.revertTo(id);
    })().catch((e) => console.warn('redo failed', e));
    return true;
};

export const emphasis = toggleMark(PaneSchema.marks.emphasis);
export const keyword = toggleMark(PaneSchema.marks.keyword);

export const enterKey: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) return enterSelectedNode(state, dispatch);
    return chainCommands(stopIfAcrossSides, deleteSelection, splitBlock)(state, dispatch, view);
};
export const shiftEnterKey = chainCommands(stopIfAcrossSides, deleteSelection, newlineInCode);
export const backspaceKey = chainCommands(stopIfAcrossSides, deleteSelection, mergeBlockUpIfAtStart);

export const altArrowUp: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) return moveSelectedUp(state, dispatch);
    return gotoPrevCluster(state, dispatch, view);
};

export const altArrowDown: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) return moveSelectedDown(state, dispatch);
    return gotoNextCluster(state, dispatch, view);
};
