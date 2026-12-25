import { describe, expect, it } from "vitest";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { altArrowDown, altArrowUp, indentSelected, jumpToOtherSide, moveSelectedUp, nodeNavDown, outdentSelected, selectParentNode, splitCluster, mergeClusterUp } from "#lib/component/unifiedview/commands.ts";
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
    const pointer = findNodeById(doc, clusterId)!;
    const cluster = pointer.node as NewCluster;
    const source = cluster.child(0);
    const sidePos = pointer.pos + 1 + (side === 'target' ? source.nodeSize : 0);
    return sidePos + 2; // inside first block
}

describe("unified editor commands", () => {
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
