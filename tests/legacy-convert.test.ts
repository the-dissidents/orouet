import { describe, expect, it } from "vitest";
import { convertLegacyDocument, normalizeLegacyTree } from "#lib/LegacyConvert.ts";
import { isContainer, makeBlock as makeNewBlock, makeCluster as makeNewCluster, makeDoc as makeNewDoc, validateDocument, type Cluster as NewCluster, type Block as NewBlock } from "#lib/Schema.ts";
import { makeBlock, makeCluster, makeDoc, PaneSchema, id, type Block as LegacyBlock, type Cluster as LegacyCluster, type Doc as LegacyDoc } from "#lib/legacy/Schema.ts";

function legacyBlock(text: string, marks: ('emphasis' | 'keyword')[] = []): LegacyBlock {
    if (!text) return makeBlock([]);
    const legacyMarks = marks.map((name) => PaneSchema.marks[name].create());
    return makeBlock([PaneSchema.text(text, legacyMarks)]);
}

function legacyCluster(
    idValue: string,
    kind: Parameters<typeof makeCluster>[1],
    content: string | LegacyBlock[],
): LegacyCluster {
    return makeCluster(
        typeof content === 'string' ? [legacyBlock(content)] : content,
        kind,
        id(idValue),
    );
}

function legacyDoc(clusters: LegacyCluster[]): LegacyDoc {
    return makeDoc(clusters);
}

describe("convertLegacyDocument", () => {
    it("converts flat paired clusters into paired source/target children", () => {
        const source = legacyDoc([
            legacyCluster('u1', 'h1', 'Chapter'),
            legacyCluster('u2', 'text', 'Hello'),
        ]);
        const target = legacyDoc([
            legacyCluster('u1', 'h1', '第一章'),
            legacyCluster('u2', 'text', '你好'),
        ]);

        const { doc, warnings } = convertLegacyDocument(source, target);
        expect(warnings).toEqual([]);
        expect(validateDocument(doc)).toEqual([]);
        expect(doc.childCount).toBe(2);

        const u1 = doc.child(0) as NewCluster;
        expect(u1.attrs.id).toBe('u1');
        expect(u1.attrs.kind).toBe('h1');
        expect(u1.child(0).textContent).toBe('Chapter');
        expect(u1.child(1).textContent).toBe('第一章');

        const u2 = doc.child(1) as NewCluster;
        expect(u2.child(0).textContent).toBe('Hello');
        expect(u2.child(1).textContent).toBe('你好');
    });

    it("preserves multiple blocks, empty blocks and inline marks", () => {
        const sourceCluster = legacyCluster('a', 'text', [
            legacyBlock('one ', ['emphasis']),
            legacyBlock(''),
        ]);
        const targetCluster = legacyCluster('a', 'text', [
            legacyBlock('two ', ['keyword']),
            legacyBlock('three'),
        ]);

        const { doc, warnings } = convertLegacyDocument(legacyDoc([sourceCluster]), legacyDoc([targetCluster]));
        expect(warnings).toEqual([]);
        const cluster = doc.child(0) as NewCluster;
        const source = cluster.child(0) as NewBlock;
        const target = cluster.child(1) as NewBlock;
        expect(source.childCount).toBe(2);
        expect(source.child(0).child(0).marks[0].type.name).toBe('emphasis');
        expect(target.childCount).toBe(2);
        expect(target.child(1).textContent).toBe('three');
    });

    it("handles missing and extra target clusters with warnings", () => {
        const source = legacyDoc([
            legacyCluster('a', 'text', 'A'),
            legacyCluster('b', 'text', 'B'),
        ]);
        const target = legacyDoc([
            legacyCluster('a', 'text', 'A'),
            legacyCluster('extra', 'text', 'X'),
        ]);

        const { doc, warnings } = convertLegacyDocument(source, target);
        expect(warnings).toEqual(expect.arrayContaining([
            'missing target cluster b; using an empty block',
            'dropping target-only cluster extra',
        ]));
        expect(doc.childCount).toBe(2);
        const b = doc.child(1) as NewCluster;
        expect(b.child(1).textContent).toBe('');
        expect(b.child(1).childCount).toBe(1);
        expect(validateDocument(doc)).toEqual([]);
    });

    it("drops duplicate source cluster ids after the first", () => {
        const source = legacyDoc([
            legacyCluster('same', 'text', 'A'),
            legacyCluster('same', 'text', 'B'),
        ]);
        const target = legacyDoc([
            legacyCluster('same', 'text', 'A'),
        ]);

        const { doc, warnings } = convertLegacyDocument(source, target);
        expect(warnings).toContain('duplicate legacy cluster id same; keeping the first');
        expect(doc.childCount).toBe(1);
        expect((doc.child(0) as NewCluster).child(0).textContent).toBe('A');
    });
});


describe("normalizeLegacyTree", () => {
    it("wraps legacy blockquote clusters in blockquote containers", () => {
        const legacySource = legacyDoc([legacyCluster('q', 'blockquote', 'Quoted')]);
        const legacyTarget = legacyDoc([legacyCluster('q', 'blockquote', '引文')]);
        const converted = convertLegacyDocument(legacySource, legacyTarget).doc;
        const normalized = normalizeLegacyTree(converted);
        expect(normalized.warnings).toEqual([
            'wrapped legacy blockquote cluster q in a blockquote container',
        ]);
        expect(validateDocument(normalized.doc)).toEqual([]);
        expect(normalized.doc.childCount).toBe(1);
        expect(isContainer(normalized.doc.child(0))).toBe(true);
        const container = normalized.doc.child(0);
        expect(container.attrs.type).toBe('blockquote');
        const inner = container.child(0) as NewCluster;
        expect(inner.attrs.id).toBe('q');
        expect(inner.attrs.kind).toBe('text');
        expect(inner.child(0).textContent).toBe('Quoted');
        expect(inner.child(1).textContent).toBe('引文');
    });

    it("leaves already-normalized trees unchanged", () => {
        const cluster = makeNewCluster(
            [makeNewBlock()],
            [makeNewBlock()],
            'text',
            'x' as any,
        );
        const doc = makeNewDoc([cluster]);
        const result = normalizeLegacyTree(doc);
        expect(result.warnings).toEqual([]);
        expect(result.doc.eq(doc)).toBe(true);
    });
});
