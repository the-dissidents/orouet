import { NodeSelection, Plugin, TextSelection, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { clampHeadToAnchorSide, createSideSelection, enclosingSideInfo } from "./SideSelection.ts";
import type { Doc } from "#lib/Schema.ts";

function selectionDecorations(state: EditorState): DecorationSet {
    const selection = state.selection;
    if (selection instanceof NodeSelection) return DecorationSet.empty;
    const decorations: Decoration[] = [];
    for (const range of selection.ranges) {
        const from = range.$from.pos;
        const to = range.$to.pos;
        if (from === to) continue;
        state.doc.nodesBetween(from, to, (node, pos) => {
            if (!node.isText) return true;
            const textFrom = Math.max(from, pos);
            const textTo = Math.min(to, pos + node.nodeSize);
            if (textTo > textFrom)
                decorations.push(Decoration.inline(textFrom, textTo, { class: 'selection-highlight' }));
            return false;
        });
    }
    return DecorationSet.create(state.doc, decorations);
}

export const sideSelectionPlugin = new Plugin({
    appendTransaction(transactions, _oldState, newState) {
        if (!transactions.some((tr) => tr.selectionSet)) return null;
        const selection = newState.selection;
        if (!(selection instanceof TextSelection)) return null;
        const doc = newState.doc as Doc;
        const anchor = selection.anchor;
        let head = selection.head;
        const anchorInfo = enclosingSideInfo(doc, anchor);
        const headInfo = enclosingSideInfo(doc, head);
        if (!anchorInfo || !headInfo) return null;
        if (anchorInfo.side !== headInfo.side)
            head = clampHeadToAnchorSide(doc, anchor, head);
        if (anchorInfo.pos === headInfo.pos && anchor === head) return null;
        const normalized = createSideSelection(doc, anchor, head);
        if (normalized.eq(selection)) return null;
        return newState.tr.setSelection(normalized);
    },

    props: {
        decorations(state) {
            return selectionDecorations(state);
        },
    },
});
