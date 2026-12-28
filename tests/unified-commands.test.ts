import { describe, expect, it } from "vitest";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { altArrowDown, altArrowUp, altBackspaceKey, altEnterKey, gotoNextBlockIfAtEnd, gotoPrevBlockIfAtStart, indentSelected, jumpToOtherSide, moveSelectedUp, nodeNavDown, nodeNavUp, outdentSelected, selectParentNode, splitCluster, mergeClusterUp } from "#lib/component/documentview/Commands.ts";
import { findNodeById, isCluster, isContainer, makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, validateDocument, type Block, type Doc, type Cluster as NewCluster } from "#lib/Schema.ts";

function block(text: string): Block {
    return makeBlock(text ? [PaneSchema.text(text)] : []);
}

function cluster(id: string, source: string, target: string, kind: Parameters<typeof makeCluster>[2] = 'text'): NewCluster {
    return makeCluster([block(source)], [block(target)], kind, id as NewCluster['attrs']['id']);
}

function makeState(doc: Doc, pos?: number) {
    let state = EditorState.create({ schema: PaneSchema, doc });
    if (pos !== undefined) state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
    return state;
}

function applyCommand(state: EditorState, command: any) {
    let next: EditorState | undefined;
    const handled = command(state, (tr: any) => { next = state.apply(tr); });
    return { handled, state: next };
}

function textStartOfCluster(doc: Doc, clusterId: string, side: 'source' | 'target' = 'source') {
    return sideBlockRange(doc, clusterId, side, 0).start;
}

function sideBlockRange(doc: Doc, clusterId: string, side: 'source' | 'target', blockIndex: number) {
    const pointer = findNodeById(doc, clusterId)!;
    const cluster = pointer.node as NewCluster;
    const source = cluster.child(0);
    const sideNode = side === 'source' ? source : cluster.child(1);
    let blockPos = pointer.pos + 1 + (side === 'target' ? source.nodeSize : 0) + 1;
    for (let i = 0; i < blockIndex; i++) blockPos += sideNode.child(i).nodeSize;
    const block = sideNode.child(blockIndex);
    return { start: blockPos + 1, end: blockPos + block.nodeSize - 1 };
}

describe("editor commands", () => {
    it("navigates between clusters on the current side", () => {
        const c1 = cluster('c1', 'one', 'uno');
        const c2 = cluster('c2', 'two', 'dos');
        const doc = makeDoc([c1, c2]);
        const state = makeState(doc, textStartOfCluster(doc, 'c1'));
        const down = applyCommand(state, altArrowDown);
        expect(down.handled).toBe(true);
        expect(down.state!.selection.from).toBe(textStartOfCluster(doc, 'c2'));
        const up = applyCommand(down.state!, altArrowUp);
        expect(up.handled).toBe(true);
        expect(up.state!.selection.from).toBe(textStartOfCluster(doc, 'c1') + 'one'.length);
    });

    it("crosses block and cluster boundaries horizontally on the same side", () => {
        const c1 = makeCluster(
            [block('one'), block('two')],
            [block('uno')],
            'text',
            'c1' as NewCluster['attrs']['id'],
        );
        const c2 = cluster('c2', 'three', 'dos');
        const doc = makeDoc([c1, c2]);

        const c1b0 = sideBlockRange(doc, 'c1', 'source', 0);
        const c1b1 = sideBlockRange(doc, 'c1', 'source', 1);
        const c2b0 = sideBlockRange(doc, 'c2', 'source', 0);

        const b0end = makeState(doc, c1b0.end);
        const next = applyCommand(b0end, gotoNextBlockIfAtEnd);
        expect(next.handled).toBe(true);
        expect(next.state!.selection.from).toBe(c1b1.start);

        const b1end = makeState(doc, c1b1.end);
        const nextCluster = applyCommand(b1end, gotoNextBlockIfAtEnd);
        expect(nextCluster.handled).toBe(true);
        expect(nextCluster.state!.selection.from).toBe(c2b0.start);

        const c2start = makeState(doc, c2b0.start);
        const previous = applyCommand(c2start, gotoPrevBlockIfAtStart);
        expect(previous.handled).toBe(true);
        expect(previous.state!.selection.from).toBe(c1b1.end);

        const atStart = makeState(doc, c1b0.start);
        const noPrev = applyCommand(atStart, gotoPrevBlockIfAtStart);
        expect(noPrev.handled).toBe(true);
        expect(noPrev.state ?? atStart).toBe(atStart);

        const lastEnd = makeState(doc, c2b0.end);
        const noNext = applyCommand(lastEnd, gotoNextBlockIfAtEnd);
        expect(noNext.handled).toBe(true);
        expect(noNext.state ?? lastEnd).toBe(lastEnd);
    });

    it("moves vertically between blocks and clusters without changing sides", () => {
        const c1 = makeCluster(
            [block('one'), block('two')],
            [block('uno')],
            'text',
            'c1' as NewCluster['attrs']['id'],
        );
        const c2 = cluster('c2', 'three', 'dos');
        const doc = makeDoc([c1, c2]);

        const c1b0 = sideBlockRange(doc, 'c1', 'source', 0);
        const c1b1 = sideBlockRange(doc, 'c1', 'source', 1);
        const c2b0 = sideBlockRange(doc, 'c2', 'source', 0);
        const c1t = sideBlockRange(doc, 'c1', 'target', 0);
        const c2t = sideBlockRange(doc, 'c2', 'target', 0);

        const down = applyCommand(makeState(doc, c1b0.start), nodeNavDown);
        expect(down.handled).toBe(true);
        expect(down.state!.selection.from).toBe(c1b1.start);

        const fromBlockEnd = applyCommand(makeState(doc, c1b1.end), nodeNavDown);
        expect(fromBlockEnd.handled).toBe(true);
        expect(fromBlockEnd.state!.selection.from).toBe(c2b0.start + 3);

        const up = applyCommand(fromBlockEnd.state!, nodeNavUp);
        expect(up.handled).toBe(true);
        expect(up.state!.selection.from).toBe(c1b1.end);

        const targetDown = applyCommand(makeState(doc, c1t.start + 1), nodeNavDown);
        expect(targetDown.handled).toBe(true);
        expect(targetDown.state!.selection.from).toBe(c2t.start + 1);

        const targetUp = applyCommand(targetDown.state!, nodeNavUp);
        expect(targetUp.handled).toBe(true);
        expect(targetUp.state!.selection.from).toBe(c1t.start + 1);
    });

    it("jumps to the counterpart side preserving offset and block", () => {
        const c = cluster('c1', 'hello', 'bonjour');
        const doc = makeDoc([c]);
        const start = textStartOfCluster(doc, 'c1');
        const state = makeState(doc, start + 2);
        const res = applyCommand(state, jumpToOtherSide);
        expect(res.handled).toBe(true);
        expect(res.state!.selection.from).toBe(textStartOfCluster(doc, 'c1', 'target') + 2);
    });

    it("climbs from cluster selection to enclosing container and back to text", () => {
        const c = cluster('c1', 'text', 'texte');
        const quote = makeContainer('blockquote', [c], 'q' as any);
        const doc = makeDoc([quote]);
        const state = makeState(doc, textStartOfCluster(doc, 'c1'));
        const s1 = applyCommand(state, selectParentNode);
        expect(s1.handled).toBe(true);
        expect(s1.state!.selection).toBeInstanceOf(NodeSelection);
        expect((s1.state!.selection as NodeSelection).node.attrs.id).toBe('c1');
        const s2 = applyCommand(s1.state!, selectParentNode);
        expect(s2.handled).toBe(true);
        expect((s2.state!.selection as NodeSelection).node.attrs.id).toBe('q');
        const s3 = applyCommand(s2.state!, selectParentNode);
        expect(s3.handled).toBe(true);
        expect(s3.state!.selection).toBeInstanceOf(TextSelection);
    });

    it("moves between sibling nodes and reorders them", () => {
        const c1 = cluster('c1', 'one', 'uno');
        const c2 = cluster('c2', 'two', 'dos');
        const doc = makeDoc([c1, c2]);
        let state = makeState(doc);
        state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0)));
        const nav = applyCommand(state, nodeNavDown);
        expect(nav.handled).toBe(true);
        expect((nav.state!.selection as NodeSelection).from).toBe(c1.nodeSize);
        const moved = applyCommand(nav.state!, moveSelectedUp);
        expect(moved.handled).toBe(true);
        const result = moved.state!.doc as Doc;
        expect([...Array(result.childCount)].map((_, i) => result.child(i).attrs.id)).toEqual(['c2', 'c1']);
        expect(validateDocument(result)).toEqual([]);
    });

    it("indents and outdents selected nodes", () => {
        const a = cluster('a', 'A', '甲');
        const b = cluster('b', 'B', '乙');
        const quote = makeContainer('blockquote', [a], 'q' as any);
        const doc = makeDoc([quote, b]);
        let state = makeState(doc);
        state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, quote.nodeSize)));
        const indented = applyCommand(state, indentSelected);
        expect(indented.handled).toBe(true);
        const d1 = indented.state!.doc as Doc;
        expect(validateDocument(d1)).toEqual([]);
        expect(isContainer(d1.child(0))).toBe(true);
        expect(d1.child(0).childCount).toBe(2);
        expect(d1.child(0).child(1).attrs.id).toBe('b');

        const outdented = applyCommand(indented.state!, outdentSelected);
        expect(outdented.handled).toBe(true);
        const d2 = outdented.state!.doc as Doc;
        expect(validateDocument(d2)).toEqual([]);
        expect(d2.childCount).toBe(2);
        expect(isCluster(d2.child(1))).toBe(true);
        expect(d2.child(1).attrs.id).toBe('b');
    });

    it("splits a cluster cleanly at the start of a non-first block", () => {
        const c = makeCluster(
            [block('one'), block('two')],
            [block('uno')],
            'text',
            'c1' as NewCluster['attrs']['id'],
        );
        const doc = makeDoc([c]);
        const range = sideBlockRange(doc, 'c1', 'source', 1);
        const result = applyCommand(makeState(doc, range.start), altEnterKey);
        expect(result.handled).toBe(true);
        const nextDoc = result.state!.doc as Doc;
        expect(validateDocument(nextDoc)).toEqual([]);
        expect(nextDoc.childCount).toBe(2);
        const first = nextDoc.child(0) as NewCluster;
        const second = nextDoc.child(1) as NewCluster;
        expect([...first.child(0).children].map((b) => b.textContent)).toEqual(['one']);
        expect([...first.child(1).children].map((b) => b.textContent)).toEqual(['uno']);
        expect([...second.child(0).children].map((b) => b.textContent)).toEqual(['two']);
        expect([...second.child(1).children].map((b) => b.textContent)).toEqual(['']);
        expect(result.state!.selection.from).toBe(sideBlockRange(nextDoc, second.attrs.id, 'source', 0).start);
    });

    it("splits a target-side cluster cleanly at the start of a non-first block", () => {
        const c = makeCluster(
            [block('one')],
            [block('uno'), block('dos')],
            'text',
            'c1' as NewCluster['attrs']['id'],
        );
        const doc = makeDoc([c]);
        const range = sideBlockRange(doc, 'c1', 'target', 1);
        const result = applyCommand(makeState(doc, range.start), altEnterKey);
        expect(result.handled).toBe(true);
        const nextDoc = result.state!.doc as Doc;
        expect(validateDocument(nextDoc)).toEqual([]);
        const first = nextDoc.child(0) as NewCluster;
        const second = nextDoc.child(1) as NewCluster;
        expect([...first.child(0).children].map((b) => b.textContent)).toEqual(['one']);
        expect([...first.child(1).children].map((b) => b.textContent)).toEqual(['uno']);
        expect([...second.child(0).children].map((b) => b.textContent)).toEqual(['']);
        expect([...second.child(1).children].map((b) => b.textContent)).toEqual(['dos']);
    });

    it("uses regular backspace away from the start of a cluster on Alt-Backspace", () => {
        const doc = makeDoc([
            cluster('c1', 'one', 'uno'),
            cluster('c2', 'three', 'dos'),
        ]);
        const c2 = textStartOfCluster(doc, 'c2');
        const state = makeState(doc, c2 + 2);

        const midBlock = applyCommand(state, altBackspaceKey);
        expect(midBlock.handled).toBe(true);
        const midDoc = midBlock.state!.doc as Doc;
        expect(midDoc.childCount).toBe(2);
        expect((midDoc.child(1) as NewCluster).child(0).textContent).toBe('tree');

        const start = textStartOfCluster(doc, 'c2');
        const atClusterStart = applyCommand(makeState(doc, start), altBackspaceKey);
        expect(atClusterStart.handled).toBe(true);
        const mergedDoc = atClusterStart.state!.doc as Doc;
        expect(mergedDoc.childCount).toBe(1);
        expect([...(mergedDoc.child(0) as NewCluster).child(0).children].map((b) => b.textContent)).toEqual(['one', 'three']);

        const withSelection = makeState(doc, c2 + 2);
        const selectedState = withSelection.apply(withSelection.tr.setSelection(TextSelection.create(doc, c2, c2 + 2)));
        const deletedSelection = applyCommand(selectedState, altBackspaceKey);
        expect(deletedSelection.handled).toBe(true);
        const selectedDoc = deletedSelection.state!.doc as Doc;
        expect(selectedDoc.childCount).toBe(2);
        expect((selectedDoc.child(1) as NewCluster).child(0).textContent).toBe('ree');
    });

    it("splits and merges clusters", () => {
        const c = cluster('c1', 'Hello world', 'Bonjour');
        const doc = makeDoc([c]);
        const start = textStartOfCluster(doc, 'c1');
        const state = makeState(doc, start + 6);
        const split = applyCommand(state, splitCluster);
        expect(split.handled).toBe(true);
        const d1 = split.state!.doc as Doc;
        expect(validateDocument(d1)).toEqual([]);
        expect(d1.childCount).toBe(2);
        expect(d1.child(0).attrs.id).toBe('c1');
        expect(d1.child(0).child(0).textContent).toBe('Hello ');
        expect(d1.child(1).child(0).textContent).toBe('world');
        expect(d1.child(1).child(1).textContent).toBe('');

        const merged = applyCommand(split.state!, mergeClusterUp);
        expect(merged.handled).toBe(true);
        const d2 = merged.state!.doc as Doc;
        expect(validateDocument(d2)).toEqual([]);
        expect(d2.childCount).toBe(1);
        expect(d2.child(0).child(0).textContent).toBe('Hello world');
        expect(d2.child(0).child(1).textContent).toBe('Bonjour');
    });
});
