import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { findNodeById, makeBlock, makeCluster, makeDoc, PaneSchema, type Block, type Cluster, type Doc } from "#lib/Schema.ts";
import { createSideSelection, SideSelection } from "#lib/component/documentview/SideSelection.ts";
import { sideSelectionPlugin } from "#lib/component/documentview/SelectionPlugin.ts";
import { emphasis, selectAllInSide, shiftArrowDown, shiftArrowLeft, shiftArrowRight, shiftArrowUp } from "#lib/component/documentview/Commands.ts";

function block(text: string): Block {
    return makeBlock(text ? [PaneSchema.text(text)] : []);
}

function cluster(id: string, source: Block[], target: string): Cluster {
    return makeCluster(source, [block(target)], 'text', id as Cluster['attrs']['id']);
}

function sideBlockRange(doc: Doc, clusterId: string, side: 'source' | 'target', blockIndex: number) {
    const pointer = findNodeById(doc, clusterId)!;
    const clusterNode = pointer.node as Cluster;
    const source = clusterNode.child(0);
    const sideNode = side === 'source' ? source : clusterNode.child(1);
    let blockPos = pointer.pos + 1 + (side === 'target' ? source.nodeSize : 0) + 1;
    for (let i = 0; i < blockIndex; i++) blockPos += sideNode.child(i).nodeSize;
    const b = sideNode.child(blockIndex);
    return { start: blockPos + 1, end: blockPos + b.nodeSize - 1 };
}

function makeDocFixture() {
    const doc = makeDoc([
        cluster('c1', [block('one')], 'uno'),
        cluster('c2', [block('three')], 'dos'),
    ]);
    return {
        doc,
        c1: sideBlockRange(doc, 'c1', 'source', 0),
        c2: sideBlockRange(doc, 'c2', 'source', 0),
        c1Target: sideBlockRange(doc, 'c1', 'target', 0),
        c2Target: sideBlockRange(doc, 'c2', 'target', 0),
    };
}

function makeState(doc: Doc, selection?: TextSelection) {
    let state = EditorState.create({ schema: PaneSchema, doc });
    if (selection) state = state.apply(state.tr.setSelection(selection));
    return state;
}

function makeStateWithPlugin(doc: Doc) {
    return EditorState.create({ schema: PaneSchema, doc, plugins: [sideSelectionPlugin] });
}

function applyCommand(state: EditorState, command: any) {
    let next: EditorState | undefined;
    const handled = command(state, (tr: any) => { next = state.apply(tr); });
    return { handled, state: next };
}

function clusterTexts(doc: Doc) {
    return [...Array(doc.childCount)].map((_, i) => {
        const c = doc.child(i) as Cluster;
        return {
            source: c.child(0).textContent,
            target: c.child(1).textContent,
        };
    });
}

describe("SideSelection", () => {
    it("creates side-only ranges across clusters", () => {
        const { doc, c1, c2, c1Target } = makeDocFixture();
        const anchor = c1.start + 1;
        const head = c2.start + 2;
        const selection = createSideSelection(doc, anchor, head) as SideSelection;

        expect(selection).toBeInstanceOf(SideSelection);
        expect(selection.ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [anchor, c1.end],
            [c2.start, head],
        ]);
        expect(selection.ranges.some((r) => r.$from.pos >= c1Target.start && r.$to.pos <= c1Target.end)).toBe(false);
        expect(selection.from).toBe(anchor);
        expect(selection.to).toBe(head);
        expect(selection.$from.pos).toBe(anchor);
        expect(selection.$to.pos).toBe(head);
        expect(selection.content().content.textBetween(0, selection.content().content.size, "\n")).toBe("ne\nth");
    });

    it("deletes only the selected side ranges", () => {
        const { doc, c1, c2 } = makeDocFixture();
        const selection = createSideSelection(doc, c1.start + 1, c2.start + 2) as SideSelection;
        const state = makeState(doc, selection as never);
        const next = state.apply(state.tr.deleteSelection());
        expect(clusterTexts(next.doc as Doc)).toEqual([
            { source: 'o', target: 'uno' },
            { source: 'ree', target: 'dos' },
        ]);
    });

    it("toggles marks only on the selected side ranges", () => {
        const { doc, c1, c2 } = makeDocFixture();
        const selection = createSideSelection(doc, c1.start + 1, c2.start + 2) as SideSelection;
        const state = makeState(doc, selection as never);
        const result = applyCommand(state, emphasis);
        expect(result.handled).toBe(true);
        const nextDoc = result.state!.doc as Doc;
        expect(nextDoc.rangeHasMark(c1.start + 1, c1.end, PaneSchema.marks.emphasis)).toBe(true);
        expect(nextDoc.rangeHasMark(c2.start, c2.start + 2, PaneSchema.marks.emphasis)).toBe(true);
        expect(nextDoc.rangeHasMark(c1.start, c1.start + 1, PaneSchema.marks.emphasis)).toBe(false);
        expect(clusterTexts(nextDoc)).toEqual([
            { source: 'one', target: 'uno' },
            { source: 'three', target: 'dos' },
        ]);
    });

    it("normalizes native same-side selections and clamps cross-side selections", () => {
        const { doc, c1, c2, c1Target } = makeDocFixture();
        let state = makeStateWithPlugin(doc);
        state = state.apply(state.tr.setSelection(TextSelection.create(doc, c1.start + 1, c2.start + 2)));
        expect(state.selection).toBeInstanceOf(SideSelection);
        expect((state.selection as SideSelection).ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [c1.start + 1, c1.end],
            [c2.start, c2.start + 2],
        ]);

        let clamped = makeStateWithPlugin(doc);
        clamped = clamped.apply(clamped.tr.setSelection(TextSelection.create(doc, c1.start + 1, c1Target.start + 1)));
        expect(clamped.selection).not.toBeInstanceOf(SideSelection);
        expect(clamped.selection.anchor).toBe(c1.start + 1);
        expect(clamped.selection.head).toBe(c1.end);
    });

    it("selectAllInSide selects the whole active side across clusters", () => {
        const { doc, c1, c2, c1Target, c2Target } = makeDocFixture();
        const sourceState = makeState(doc, TextSelection.create(doc, c1.start + 1));
        const sourceResult = applyCommand(sourceState, selectAllInSide);
        expect(sourceResult.handled).toBe(true);
        const sourceSelection = sourceResult.state!.selection as SideSelection;
        expect(sourceSelection).toBeInstanceOf(SideSelection);
        expect(sourceSelection.ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [c1.start, c1.end],
            [c2.start, c2.end],
        ]);
        expect(sourceSelection.content().content.textBetween(0, sourceSelection.content().content.size, "\n")).toBe("one\nthree");

        const targetState = makeState(doc, TextSelection.create(doc, c1Target.start + 1));
        const targetResult = applyCommand(targetState, selectAllInSide);
        expect(targetResult.handled).toBe(true);
        const targetSelection = targetResult.state!.selection as SideSelection;
        expect(targetSelection.side).toBe('target');
        expect(targetSelection.ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [c1Target.start, c1Target.end],
            [c2Target.start, c2Target.end],
        ]);
    });

    it("extends selection across block and cluster boundaries with Shift+arrows", () => {
        const doc = makeDoc([
            cluster('c1', [block('one'), block('two')], 'uno'),
            cluster('c2', [block('three')], 'dos'),
        ]);
        const c1b0 = sideBlockRange(doc, 'c1', 'source', 0);
        const c1b1 = sideBlockRange(doc, 'c1', 'source', 1);
        const c2b0 = sideBlockRange(doc, 'c2', 'source', 0);

        const atBlockEnd = makeState(doc, TextSelection.create(doc, c1b0.end));
        const acrossBlocks = applyCommand(atBlockEnd, shiftArrowRight);
        expect(acrossBlocks.handled).toBe(true);
        expect(acrossBlocks.state!.selection.from).toBe(c1b0.end);
        expect(acrossBlocks.state!.selection.to).toBe(c1b1.start);

        const atClusterEnd = makeState(doc, TextSelection.create(doc, c1b1.end));
        const acrossClusters = applyCommand(atClusterEnd, shiftArrowRight);
        expect(acrossClusters.handled).toBe(true);
        expect(acrossClusters.state!.selection).toBeInstanceOf(SideSelection);
        expect(acrossClusters.state!.selection.anchor).toBe(c1b1.end);
        expect(acrossClusters.state!.selection.head).toBe(c2b0.start);

        const extendMore = applyCommand(acrossClusters.state!, shiftArrowRight);
        expect(extendMore.handled).toBe(true);
        expect(extendMore.state!.selection.anchor).toBe(c1b1.end);
        expect(extendMore.state!.selection.head).toBe(c2b0.start + 1);

        const shrink = applyCommand(extendMore.state!, shiftArrowLeft);
        expect(shrink.handled).toBe(true);
        expect(shrink.state!.selection.head).toBe(c2b0.start);

        const backwardsFromBlockStart = applyCommand(makeState(doc, TextSelection.create(doc, c1b1.start)), shiftArrowLeft);
        expect(backwardsFromBlockStart.handled).toBe(true);
        expect(backwardsFromBlockStart.state!.selection.anchor).toBe(c1b1.start);
        expect(backwardsFromBlockStart.state!.selection.head).toBe(c1b0.end);
        const backwardsAgain = applyCommand(backwardsFromBlockStart.state!, shiftArrowLeft);
        expect(backwardsAgain.handled).toBe(true);
        expect(backwardsAgain.state!.selection.anchor).toBe(c1b1.start);
        expect(backwardsAgain.state!.selection.head).toBe(c1b0.end - 1);

        const backwardsFromClusterStart = applyCommand(makeState(doc, TextSelection.create(doc, c2b0.start)), shiftArrowLeft);
        expect(backwardsFromClusterStart.handled).toBe(true);
        expect(backwardsFromClusterStart.state!.selection).toBeInstanceOf(SideSelection);
        expect(backwardsFromClusterStart.state!.selection.anchor).toBe(c2b0.start);
        expect(backwardsFromClusterStart.state!.selection.head).toBe(c1b1.end);
        const backwardsClusterAgain = applyCommand(backwardsFromClusterStart.state!, shiftArrowLeft);
        expect(backwardsClusterAgain.handled).toBe(true);
        expect(backwardsClusterAgain.state!.selection.head).toBe(c1b1.end - 1);

        const vertical = applyCommand(makeState(doc, TextSelection.create(doc, c1b0.start + 1)), shiftArrowDown);
        expect(vertical.handled).toBe(true);
        expect(vertical.state!.selection.anchor).toBe(c1b0.start + 1);
        expect(vertical.state!.selection.head).toBe(c1b1.start + 1);

        const verticalUp = applyCommand(vertical.state!, shiftArrowUp);
        expect(verticalUp.handled).toBe(true);
        expect(verticalUp.state!.selection.head).toBe(c1b0.start + 1);
    });

    it("keeps the anchor cluster selected when extending upward/across clusters", () => {
        const doc = makeDoc([
            cluster('c1', [block('one')], 'uno'),
            cluster('c2', [block('three')], 'dos'),
            cluster('c3', [block('five')], 'seis'),
        ]);
        const c1 = sideBlockRange(doc, 'c1', 'source', 0);
        const c2 = sideBlockRange(doc, 'c2', 'source', 0);
        const c3 = sideBlockRange(doc, 'c3', 'source', 0);

        const up = applyCommand(makeState(doc, TextSelection.create(doc, c3.start + 2)), shiftArrowUp);
        expect(up.handled).toBe(true);
        const upSelection = up.state!.selection as SideSelection;
        expect(upSelection).toBeInstanceOf(SideSelection);
        expect(upSelection.anchor).toBe(c3.start + 2);
        expect(upSelection.head).toBe(c2.start + 2);
        expect(upSelection.ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [c2.start + 2, c2.end],
            [c3.start, c3.start + 2],
        ]);

        const upAgain = applyCommand(up.state!, shiftArrowUp);
        expect(upAgain.handled).toBe(true);
        const againSelection = upAgain.state!.selection as SideSelection;
        expect(againSelection.anchor).toBe(c3.start + 2);
        expect(againSelection.head).toBe(c1.start + 2);
        expect(againSelection.ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [c1.start + 2, c1.end],
            [c2.start, c2.end],
            [c3.start, c3.start + 2],
        ]);

        const beforeBoundary = makeState(doc, TextSelection.create(doc, c3.start + 2, c3.start));
        const leftAcross = applyCommand(beforeBoundary, shiftArrowLeft);
        expect(leftAcross.handled).toBe(true);
        const leftSelection = leftAcross.state!.selection as SideSelection;
        expect(leftSelection).toBeInstanceOf(SideSelection);
        expect(leftSelection.anchor).toBe(c3.start + 2);
        expect(leftSelection.head).toBe(c2.end);
        expect(leftSelection.ranges.map((r) => [r.$from.pos, r.$to.pos])).toEqual([
            [c2.end, c2.end],
            [c3.start, c3.start + 2],
        ]);
    });
});
