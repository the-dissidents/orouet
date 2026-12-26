import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { canInsertContainerBelow, canTurnClusterIntoContainer, insertContainerBelow, insertListItemBelow, turnClusterIntoContainer } from "#lib/component/documentview/Structure.ts";
import { findNodeById, isCluster, isContainer, makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, validateDocument, type Block, type Cluster, type Doc } from "#lib/Schema.ts";

function block(text: string): Block {
    return makeBlock(text ? [PaneSchema.text(text)] : []);
}

function cluster(id: string, source = 'source', target = 'target'): Cluster {
    return makeCluster([block(source)], [block(target)], 'text', id as Cluster['attrs']['id']);
}

function state(doc: Doc, pos?: number) {
    const s = EditorState.create({ schema: PaneSchema, doc });
    if (pos === undefined) return s;
    return s.apply(s.tr.setSelection(TextSelection.create(s.doc, pos)));
}

function textPos(doc: Doc, id: string) {
    const pointer = findNodeById(doc, id)!;
    return pointer.pos + 3;
}

describe("container structure operations", () => {
    it("turns a cluster into blockquote, list and notes containers", () => {
        const c = cluster('c1');
        const doc = makeDoc([c]);
        const s = state(doc, textPos(doc, 'c1') + 2);

        for (const type of ['blockquote', 'section', 'dialogue', 'list', 'notes'] as const) {
            const tr = turnClusterIntoContainer(s, 'c1', type)!;
            expect(tr).toBeTruthy();
            const result = s.apply(tr).doc as Doc;
            expect(validateDocument(result)).toEqual([]);
            expect(result.childCount).toBe(1);
            const container = result.child(0);
            expect(isContainer(container)).toBe(true);
            expect(container.attrs.type).toBe(type);
            const inner = type === 'list' || type === 'notes'
                ? container.child(0).child(0) as Cluster
                : container.child(0) as Cluster;
            expect(inner.attrs.id).toBe('c1');
            expect(inner.child(0).textContent).toBe('source');
            expect(inner.child(1).textContent).toBe('target');
            expect(canTurnClusterIntoContainer(s, 'c1', type)).toBe(true);
        }

        const quoteState = s.apply(turnClusterIntoContainer(s, 'c1', 'blockquote')!);
        expect(quoteState.selection.from).toBe(s.selection.from + 1);
        const listState = s.apply(turnClusterIntoContainer(s, 'c1', 'list')!);
        expect(listState.selection.from).toBe(s.selection.from + 2);
    });

    it("inserts empty containers below and places the caret in the new source block", () => {
        const c = cluster('c1');
        const doc = makeDoc([c]);
        const s = state(doc, textPos(doc, 'c1'));

        for (const type of ['blockquote', 'list', 'notes', 'section', 'dialogue'] as const) {
            const tr = insertContainerBelow(s, 'c1', type)!;
            expect(tr).toBeTruthy();
            const next = s.apply(tr);
            const result = next.doc as Doc;
            expect(validateDocument(result)).toEqual([]);
            expect(result.childCount).toBe(2);
            expect(result.child(0).attrs.id).toBe('c1');
            const inserted = result.child(1);
            expect(isContainer(inserted)).toBe(true);
            expect(inserted.attrs.type).toBe(type);
            expect(next.selection.from).toBeGreaterThan(result.child(0).nodeSize);
            expect(canInsertContainerBelow(s, 'c1', type)).toBe(true);
        }
    });

    it("inserts a sibling list item below when inside a list item", () => {
        const c = cluster('c1');
        const item = makeContainer('list_item', [c], 'li1' as any);
        const list = makeContainer('list', [item], 'l1' as any);
        const doc = makeDoc([list]);
        const s = state(doc, textPos(doc, 'c1'));

        const tr = insertListItemBelow(s, 'c1')!;
        expect(tr).toBeTruthy();
        const next = s.apply(tr);
        const result = next.doc as Doc;
        expect(validateDocument(result)).toEqual([]);
        const listNode = result.child(0);
        expect(listNode.attrs.type).toBe('list');
        expect(listNode.childCount).toBe(2);
        const second = listNode.child(1);
        expect(isContainer(second)).toBe(true);
        expect(second.attrs.type).toBe('list_item');
        expect(isCluster(second.child(0))).toBe(true);
        expect(second.child(0).child(0).textContent).toBe('');
        const secondCluster = findNodeById(result, second.child(0).attrs.id)!;
        expect(next.selection.from).toBeGreaterThan(secondCluster.pos);
    });

    it("returns null for unknown clusters", () => {
        const s = state(makeDoc([cluster('c1')]));
        expect(turnClusterIntoContainer(s, 'missing', 'blockquote')).toBeNull();
        expect(insertContainerBelow(s, 'missing', 'blockquote')).toBeNull();
        expect(insertListItemBelow(s, 'missing')).toBeNull();
    });
});
