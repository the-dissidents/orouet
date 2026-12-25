import { describe, expect, it } from "vitest";
import * as z from "zod/v4-mini";
import { Node as PMNode } from "prosemirror-model";
import { UnifiedDocument } from "#lib/UnifiedDocument.ts";
import { DefaultOptions } from "#lib/TextOptions.ts";
import { PaneSchema, canContain, documentNodes, findNodeById, findNodeByIdPrefix, id, isCluster, makeBlock, makeCluster, makeContainer, makeDoc, validateDocument, type Block, type Container, type Doc } from "#lib/Schema.ts";

function textBlock(text: string): Block {
    return makeBlock(text ? [PaneSchema.text(text)] : []);
}

function cluster(source: string, target: string, kind: Parameters<typeof makeCluster>[2] = 'text') {
    return makeCluster([textBlock(source)], [textBlock(target)], kind);
}

describe("unified document schema", () => {
    it("builds and walks nested containers and paired clusters", () => {
        const h = cluster("Chapter One", "第一章", 'h1');
        const q = cluster("Inside quote", "引文内", 'text');
        const after = cluster("After", "之后", 'text');
        const quote = makeContainer('blockquote', [q]);
        const section = makeContainer('section', [h, quote, after]);
        const doc = makeDoc([section]);

        expect(doc.toJSON()).toMatchObject({ type: 'doc' });
        const roundTrip = PMNode.fromJSON(PaneSchema, doc.toJSON()) as Doc;
        expect(roundTrip.eq(doc)).toBe(true);

        expect([...documentNodes(doc)].map((p) => p.node.attrs.id))
            .toEqual([section.attrs.id, h.attrs.id, quote.attrs.id, q.attrs.id, after.attrs.id]);

        const found = findNodeById(doc, q.attrs.id);
        expect(found?.node.eq(q)).toBe(true);
        expect(found?.ancestors.map((c) => c.attrs.type)).toEqual(['section', 'blockquote']);
        expect(found?.ancestors.at(-1)?.attrs.id).toBe(quote.attrs.id);
        expect(found?.pos).toBeGreaterThan(0);
    });

    it("resolves unique id prefixes and reports ambiguity", () => {
        const a = makeCluster([textBlock("a")], [textBlock("")], 'text', id('aaaa1111'));
        const b = makeCluster([textBlock("b")], [textBlock("")], 'text', id('aaaa2222'));
        const doc = makeDoc([a, b]);

        expect(findNodeByIdPrefix(doc, 'aaaa') === 'ambiguous').toBe(true);
        const found = findNodeByIdPrefix(doc, 'aaaa1');
        expect(found && found !== 'ambiguous' ? found.node.attrs.id : null).toBe('aaaa1111');
        expect(findNodeByIdPrefix(doc, 'zzzz')).toBeNull();
    });

    it("validates duplicate ids and containment rules", () => {
        const valid = makeCluster([textBlock("a")], [textBlock("b")], 'h2');
        expect(validateDocument(makeDoc([valid]))).toEqual([]);

        const duplicate = makeCluster([textBlock("a")], [textBlock("b")], 'text', valid.attrs.id);
        expect(validateDocument(makeDoc([valid, duplicate]))).toEqual([
            expect.objectContaining({ code: 'duplicate-id', nodeId: valid.attrs.id }),
        ]);

        const item = makeContainer('list_item', [cluster("item", "项目")]);
        expect(validateDocument(makeDoc([item]))).toEqual([
            expect.objectContaining({ code: 'invalid-containment' }),
        ]);
        expect(validateDocument(makeDoc([makeContainer('list', [item])]))).toEqual([]);
        expect(validateDocument(makeDoc([makeContainer('list', [cluster("x", "y")])]))).toEqual([
            expect.objectContaining({ code: 'invalid-containment' }),
        ]);

        const note = makeContainer('note_item', [cluster("note", "注")]);
        expect(validateDocument(makeDoc([makeContainer('notes', [note])]))).toEqual([]);
        expect(validateDocument(makeDoc([makeContainer('section', [note])]))).toEqual([
            expect.objectContaining({ code: 'invalid-containment' }),
        ]);

        const quote = makeContainer('blockquote', []);
        expect(canContain(makeDoc([]), quote)).toBe(true);
        expect(canContain(quote, item)).toBe(false);
    });

    it("allows empty containers and empty side blocks", () => {
        const empty = makeContainer('blockquote');
        const doc = makeDoc([empty, cluster("", "")]);
        expect(validateDocument(doc)).toEqual([]);
        const c = doc.child(1);
        expect(isCluster(c)).toBe(true);
        if (isCluster(c)) {
            expect(c.child(0).childCount).toBe(1);
            expect(c.child(1).childCount).toBe(1);
        }
    });
});

describe("UnifiedDocument codec", () => {
    it("round-trips content and side metadata", () => {
        const c = cluster("Hello", "你好", 'text');
        const doc = { content: makeDoc([c]), source: { language: ['en', null, null] as ['en', null, null], options: DefaultOptions.en }, target: { language: ['zh', null, 'CN'] as ['zh', null, 'CN'], options: DefaultOptions.zh } };
        const encoded = z.encode(UnifiedDocument, doc);
        expect(encoded.content).toMatchObject({ type: 'doc' });
        const decoded = z.decode(UnifiedDocument, encoded);
        expect(decoded.content.eq(doc.content)).toBe(true);
        expect(decoded.source.language).toEqual(['en', null, null]);
        expect(decoded.target.language).toEqual(['zh', null, 'CN']);
    });
});
