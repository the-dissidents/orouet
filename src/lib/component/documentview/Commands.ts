import { chainCommands, deleteSelection, joinBackward, newlineInCode, toggleMark } from "prosemirror-commands";
import { Fragment, type Node as PMNode } from "prosemirror-model";
import type { Command, Transaction } from "prosemirror-state";
import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { canContain, documentNodes, findNodeById, id, isCluster, isContainer, isDoc, makeBlock, makeCluster, PaneSchema, type Block, type Cluster, type Container, type Doc, type NodePointer } from "#lib/Schema.ts";
import type { DocumentContext } from "#lib/DocumentContext.svelte.ts";
import type { BoundaryCondition } from "#lib/Boundary.ts";
import { createSideSelection, enclosingSideInfo, sideSpans, SideSelection } from "./SideSelection.ts";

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
    const a = enclosingSideInfo(state.doc as Doc, state.selection.anchor);
    const b = enclosingSideInfo(state.doc as Doc, state.selection.head);
    return a?.side !== b?.side;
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

type SideBlockLocation = {
    side: 'source' | 'target';
    cluster: NodePointer;
    sideNode: PMNode;
    sidePos: number;
    blockIndex: number;
    block: PMNode;
    blockPos: number;
};

function locateSideBlock(doc: Doc, pos: number): SideBlockLocation | null {
    const sideInfo = enclosingSideInfo(doc, pos);
    if (!sideInfo) return null;
    const $pos = doc.resolve(pos);
    if ($pos.parent.type !== PaneSchema.nodes.block) return null;
    const cluster = clusterPointerAt(doc, pos);
    if (!cluster || !isCluster(cluster.node)) return null;
    return {
        side: sideInfo.side,
        cluster,
        sideNode: sideInfo.node,
        sidePos: sideInfo.pos,
        blockIndex: $pos.index(sideInfo.depth),
        block: $pos.parent,
        blockPos: $pos.before($pos.depth),
    };
}

function sideNodeInfo(cluster: NodePointer, side: 'source' | 'target') {
    if (!isCluster(cluster.node)) return null;
    const source = cluster.node.child(0);
    return {
        sideNode: side === 'source' ? source : cluster.node.child(1),
        sidePos: cluster.pos + 1 + (side === 'target' ? source.nodeSize : 0),
    };
}

function blockLocationAtIndex(cluster: NodePointer, side: 'source' | 'target', blockIndex: number): SideBlockLocation | null {
    const info = sideNodeInfo(cluster, side);
    if (!info || blockIndex < 0 || blockIndex >= info.sideNode.childCount) return null;
    let blockPos = info.sidePos + 1;
    for (let i = 0; i < blockIndex; i++) blockPos += info.sideNode.child(i).nodeSize;
    return {
        side,
        cluster,
        sideNode: info.sideNode,
        sidePos: info.sidePos,
        blockIndex,
        block: info.sideNode.child(blockIndex),
        blockPos,
    };
}

function adjacentSideBlock(doc: Doc, current: SideBlockLocation, delta: number): SideBlockLocation | null {
    const sameClusterIndex = current.blockIndex + delta;
    if (sameClusterIndex >= 0 && sameClusterIndex < current.sideNode.childCount)
        return blockLocationAtIndex(current.cluster, current.side, sameClusterIndex);

    const clusters = [...documentNodes(doc)].filter((p) => isCluster(p.node));
    let index = clusters.findIndex((p) => p.node.attrs.id === current.cluster.node.attrs.id);
    index += delta;
    while (index >= 0 && index < clusters.length) {
        const target = clusters[index];
        const info = sideNodeInfo(target, current.side);
        if (info && info.sideNode.childCount > 0) {
            const blockIndex = delta < 0 ? info.sideNode.childCount - 1 : 0;
            return blockLocationAtIndex(target, current.side, blockIndex);
        }
        index += delta;
    }
    return null;
}

function selectionAtBlockEdge(doc: Doc, location: SideBlockLocation, edge: 'start' | 'end') {
    const pos = edge === 'start'
        ? location.blockPos + 1
        : location.blockPos + location.block.nodeSize - 1;
    return TextSelection.create(doc, pos);
}

export const gotoPrevBlockIfAtStart: Command = (state, dispatch) => {
    const selection = state.selection;
    if (selection instanceof SideSelection) {
        if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, Math.min(selection.anchor, selection.head))));
        return true;
    }
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const $from = selection.$from;
    if ($from.parent.type !== PaneSchema.nodes.block) return false;
    if ($from.parentOffset > 0) return false;
    const doc = state.doc as Doc;
    const current = locateSideBlock(doc, selection.head);
    if (!current) return false;
    const target = adjacentSideBlock(doc, current, -1);
    if (!target) return true;
    if (dispatch) dispatch(state.tr.setSelection(selectionAtBlockEdge(doc, target, 'end')).scrollIntoView());
    return true;
};

export const gotoNextBlockIfAtEnd: Command = (state, dispatch) => {
    const selection = state.selection;
    if (selection instanceof SideSelection) {
        if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, Math.max(selection.anchor, selection.head))));
        return true;
    }
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const $from = selection.$from;
    if ($from.parent.type !== PaneSchema.nodes.block) return false;
    if ($from.parentOffset < $from.parent.content.size) return false;
    const doc = state.doc as Doc;
    const current = locateSideBlock(doc, selection.head);
    if (!current) return false;
    const target = adjacentSideBlock(doc, current, 1);
    if (!target) return true;
    if (dispatch) dispatch(state.tr.setSelection(selectionAtBlockEdge(doc, target, 'start')).scrollIntoView());
    return true;
};

export const selectAllInSide: Command = (state, dispatch) => {
    const doc = state.doc as Doc;
    const side = enclosingSideInfo(doc, state.selection.anchor);
    if (!side) return false;
    const spans = sideSpans(doc, side.side).filter((span) => span.textEnd > span.textStart);
    if (spans.length === 0) return false;
    const selection = createSideSelection(doc, spans[0].textStart, spans[spans.length - 1].textEnd);
    if (dispatch) dispatch(state.tr.setSelection(selection));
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

    let firstSideBlocks: Block[];
    let secondSideBlocks: Block[];
    if (offset === 0 && blockIndex > 0) {
        const blocks = side.side === 'source' ? sourceBlocks : targetBlocks;
        firstSideBlocks = [...blocks].slice(0, blockIndex);
        secondSideBlocks = [...blocks].slice(blockIndex);
    } else {
        const beforeBlock = makeBlock(block.content.cut(0, offset));
        const afterBlock = makeBlock(block.content.cut(offset));
        firstSideBlocks = [...(side.side === 'source' ? sourceBlocks : targetBlocks)].slice(0, blockIndex);
        firstSideBlocks.push(beforeBlock);
        secondSideBlocks = [afterBlock, ...(side.side === 'source' ? sourceBlocks : targetBlocks).slice(blockIndex + 1)];
    }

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
    const selection = state.selection;
    if (!(selection instanceof TextSelection) || !selection.empty)
        return backspaceKey(state, dispatch, view);
    const doc = state.doc as Doc;
    const $from = selection.$from;
    const side = enclosingSideInfo(doc, selection.from);
    if (!side || $from.parent.type !== PaneSchema.nodes.block)
        return backspaceKey(state, dispatch, view);
    const blockIndex = $from.index(side.depth);
    if (blockIndex === 0 && $from.parentOffset === 0)
        return mergeClusterUp(state, dispatch, view);
    if ($from.parentOffset > 0) {
        const prevOffset = stepCharOffset($from.parent.textContent, $from.parentOffset, -1);
        if (dispatch) {
            const from = $from.pos - ($from.parentOffset - prevOffset);
            dispatch(state.tr.delete(from, $from.pos).scrollIntoView());
        }
        return true;
    }
    return backspaceKey(state, dispatch, view);
};

type LineRect = { top: number, bottom: number, left: number, right: number };

function collectBlockLines(view: EditorView, blockPos: number): LineRect[] | null {
    const nodeDOM = view.nodeDOM(blockPos) as Element | null | undefined;
    if (!nodeDOM || typeof nodeDOM.getBoundingClientRect !== 'function') return null;
    const contentDOM = nodeDOM.matches('[data-node-view-content]')
        ? nodeDOM
        : nodeDOM.querySelector('[data-node-view-content]') ?? nodeDOM;
    const range = nodeDOM.ownerDocument.createRange();
    range.selectNodeContents(contentDOM);
    const rects = Array.from(range.getClientRects())
        .filter((r) => r.width > 0 && r.height > 0)
        .sort((a, b) => a.top - b.top || a.left - b.left);

    const lines: LineRect[] = [];
    for (const rect of rects) {
        const line = lines.find((candidate) => {
            const overlap = Math.min(candidate.bottom, rect.bottom) - Math.max(candidate.top, rect.top);
            const minHeight = Math.min(candidate.bottom - candidate.top, rect.bottom - rect.top);
            return overlap > minHeight * 0.5;
        });
        if (line) {
            line.top = Math.min(line.top, rect.top);
            line.bottom = Math.max(line.bottom, rect.bottom);
            line.left = Math.min(line.left, rect.left);
            line.right = Math.max(line.right, rect.right);
        } else {
            lines.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
        }
    }
    return lines.sort((a, b) => a.top - b.top);
}

function caretRectAt(view: EditorView, pos: number): LineRect | null {
    try {
        const domPos = view.domAtPos(pos);
        const range = view.dom.ownerDocument.createRange();
        range.setStart(domPos.node, domPos.offset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        if (rect.height > 0) {
            return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.left };
        }
    } catch {
        // fall through to ProseMirror's own coordinate helper
    }
    try {
        const rect = view.coordsAtPos(pos);
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.left };
    } catch {
        return null;
    }
}

function nearestLineIndex(lines: LineRect[], rect: LineRect): number {
    const center = (rect.top + rect.bottom) / 2;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const distance = Math.abs((line.top + line.bottom) / 2 - center);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = i;
        }
    }
    return best;
}

function posFromLine(
    view: EditorView,
    location: SideBlockLocation,
    line: LineRect,
    x: number,
): number | null {
    const hit = view.posAtCoords({
        left: Math.min(Math.max(x, line.left), line.right),
        top: (line.top + line.bottom) / 2,
    });
    if (!hit) return null;
    const minPos = location.blockPos + 1;
    const maxPos = location.blockPos + location.block.nodeSize - 1;
    return hit.pos >= minPos && hit.pos <= maxPos ? hit.pos : null;
}

function posInBlockAtOffset(location: SideBlockLocation, offset: number): number {
    const clampedOffset = Math.max(0, Math.min(offset, location.block.content.size));
    return location.blockPos + 1 + clampedOffset;
}

function verticalTargetPos(
    doc: Doc,
    headPos: number,
    view: EditorView | undefined,
    delta: number,
): number | null | undefined {
    const current = locateSideBlock(doc, headPos);
    if (!current) return undefined;
    const $head = doc.resolve(headPos);
    const offset = $head.parentOffset;

    const caret = view ? caretRectAt(view, headPos) : null;
    const lines = view ? collectBlockLines(view, current.blockPos) : null;
    if (view && caret && lines && lines.length > 0) {
        const currentLine = nearestLineIndex(lines, caret);
        const targetLine = lines[currentLine + delta];
        if (targetLine) {
            const pos = posFromLine(view, current, targetLine, caret.left);
            if (pos !== null) return pos;
        }
    }

    const adjacent = adjacentSideBlock(doc, current, delta);
    if (!adjacent) return null;

    if (view && caret) {
        const targetLines = collectBlockLines(view, adjacent.blockPos);
        if (targetLines && targetLines.length > 0) {
            const targetLine = delta < 0 ? targetLines[targetLines.length - 1] : targetLines[0];
            const pos = posFromLine(view, adjacent, targetLine, caret.left);
            if (pos !== null) return pos;
        }
    }

    return posInBlockAtOffset(adjacent, offset);
}

function moveVertical(state: import("prosemirror-state").EditorState, dispatch: ((tr: Transaction) => void) | undefined, view: EditorView | undefined, delta: number): boolean {
    const selection = state.selection;
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const doc = state.doc as Doc;
    const target = verticalTargetPos(doc, selection.head, view, delta);
    if (target === undefined) return false;
    if (target === null) return true;
    if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(doc, target)).scrollIntoView());
    return true;
}

function extendVertical(state: import("prosemirror-state").EditorState, dispatch: ((tr: Transaction) => void) | undefined, view: EditorView | undefined, delta: number): boolean {
    const selection = state.selection;
    if (!(selection instanceof TextSelection) && !(selection instanceof SideSelection)) return false;
    const doc = state.doc as Doc;
    const anchor = selection.anchor;
    const head = selection.head;
    const anchorInfo = enclosingSideInfo(doc, anchor);
    const headInfo = enclosingSideInfo(doc, head);
    if (!anchorInfo || !headInfo || anchorInfo.side !== headInfo.side) return false;
    const target = verticalTargetPos(doc, head, view, delta);
    if (target === undefined) return false;
    if (target === null) return true;
    const next = createSideSelection(doc, anchor, target);
    if (dispatch) dispatch(state.tr.setSelection(next).scrollIntoView());
    return true;
}

function stepCharOffset(text: string, offset: number, delta: number): number {
    if (delta < 0) {
        let next = offset - 1;
        if (next > 0 && /[\uDC00-\uDFFF]/.test(text[next]) && /[\uD800-\uDBFF]/.test(text[next - 1])) next--;
        return next;
    }
    let next = offset + 1;
    if (next < text.length && /[\uD800-\uDBFF]/.test(text[offset]) && /[\uDC00-\uDFFF]/.test(text[next])) next++;
    return next;
}

function extendHorizontal(state: import("prosemirror-state").EditorState, dispatch: ((tr: Transaction) => void) | undefined, delta: number): boolean {
    const selection = state.selection;
    if (!(selection instanceof TextSelection) && !(selection instanceof SideSelection)) return false;
    const doc = state.doc as Doc;
    const anchor = selection.anchor;
    const head = selection.head;
    const anchorInfo = enclosingSideInfo(doc, anchor);
    const headInfo = enclosingSideInfo(doc, head);
    if (!anchorInfo || !headInfo || anchorInfo.side !== headInfo.side) return false;
    const current = locateSideBlock(doc, head);
    if (!current) return false;
    const $head = doc.resolve(head);
    if ($head.parent.type !== PaneSchema.nodes.block) return false;
    const offset = $head.parentOffset;
    const atStart = offset === 0;
    const atEnd = offset === $head.parent.content.size;

    const sameBlock = selection instanceof TextSelection
        && (selection.empty || selection.$anchor.sameParent(selection.$head));
    if (sameBlock && ((delta < 0 && !atStart) || (delta > 0 && !atEnd))) return false;

    let newHead: number;
    if (delta < 0) {
        if (!atStart) {
            newHead = current.blockPos + 1 + stepCharOffset($head.parent.textContent, offset, -1);
        } else {
            const adjacent = adjacentSideBlock(doc, current, -1);
            if (!adjacent) return true;
            newHead = adjacent.blockPos + adjacent.block.nodeSize - 1;
        }
    } else {
        if (!atEnd) {
            newHead = current.blockPos + 1 + stepCharOffset($head.parent.textContent, offset, 1);
        } else {
            const adjacent = adjacentSideBlock(doc, current, 1);
            if (!adjacent) return true;
            newHead = adjacent.blockPos + 1;
        }
    }
    const next = createSideSelection(doc, anchor, newHead);
    if (dispatch) dispatch(state.tr.setSelection(next).scrollIntoView());
    return true;
}

export const shiftArrowLeft: Command = (state, dispatch) => extendHorizontal(state, dispatch, -1);
export const shiftArrowRight: Command = (state, dispatch) => extendHorizontal(state, dispatch, 1);
export const shiftArrowUp: Command = (state, dispatch, view) => extendVertical(state, dispatch, view, -1);
export const shiftArrowDown: Command = (state, dispatch, view) => extendVertical(state, dispatch, view, 1);

export const nodeNavUp: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) {
        const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
        if (!pointer || pointer.index === 0) return false;
        const positions = siblingPositions(pointer);
        const selection = NodeSelection.create(state.doc, positions[pointer.index - 1]);
        if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
        return true;
    }
    if (state.selection instanceof SideSelection) {
        if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, Math.min(state.selection.anchor, state.selection.head))));
        return true;
    }
    return moveVertical(state, dispatch, view, -1);
};

export const nodeNavDown: Command = (state, dispatch, view) => {
    if (state.selection instanceof NodeSelection) {
        const pointer = pointerAtPos(state.doc as Doc, state.selection.from);
        if (!pointer || pointer.index >= pointer.parent.childCount - 1) return false;
        const positions = siblingPositions(pointer);
        const selection = NodeSelection.create(state.doc, positions[pointer.index + 1]);
        if (dispatch) dispatch(state.tr.setSelection(selection).scrollIntoView());
        return true;
    }
    if (state.selection instanceof SideSelection) {
        if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, Math.max(state.selection.anchor, state.selection.head))));
        return true;
    }
    return moveVertical(state, dispatch, view, 1);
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

export const undo: (dc: DocumentContext) => Command = (dc) => () => {
    void (async () => {
        const id = await dc.versionControl.findBoundary(
            dc.currentCommitId, 'backward', historyBoundary);
        if (id) await dc.revertTo(id);
    })().catch((e) => console.warn('undo failed', e));
    return true;
};

export const redo: (dc: DocumentContext) => Command = (dc) => () => {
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
