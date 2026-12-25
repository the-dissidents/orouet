import { chainCommands, deleteSelection, joinBackward, newlineInCode, toggleMark } from "prosemirror-commands";
import type { Command } from "prosemirror-state";
import { Selection, TextSelection } from "prosemirror-state";
import { PaneSchema, type Doc } from "#lib/Schema.ts";
import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
import type { BoundaryCondition } from "#lib/Boundary.ts";

function enclosingSideInfo(doc: Doc, pos: number) {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (node.type === PaneSchema.nodes.source || node.type === PaneSchema.nodes.target) {
            return { side: node.type.name, pos: $pos.before(depth), node };
        }
    }
    return null;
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

export const enterKey = chainCommands(stopIfAcrossSides, deleteSelection, splitBlock);
export const shiftEnterKey = chainCommands(stopIfAcrossSides, deleteSelection, newlineInCode);
export const backspaceKey = chainCommands(stopIfAcrossSides, deleteSelection, mergeBlockUpIfAtStart);
