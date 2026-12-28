import { describe, expect, it } from "vitest";
import { DocumentXmlError, parseDocumentXml, serializeDocumentXml } from "#lib/DocumentXml.ts";
import { makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, type Cluster, type Doc } from "#lib/Schema.ts";

function textP(text: string, marks: ('emphasis' | 'keyword')[] = []) {
    const markObjects = marks.map((m) => PaneSchema.marks[m].create());
    return makeBlock(text ? [PaneSchema.text(text, markObjects)] : []);
}

function cluster(id: string, source: string, target: string, kind: Parameters<typeof makeCluster>[2] = 'text'): Cluster {
    return makeCluster([textP(source)], [textP(target)], kind, id as Cluster['attrs']['id']);
}

describe("DocumentXml", () => {
    it("round-trips nested containers, marks, multiline text and escaped characters", () => {
        const c1 = makeCluster(
            [textP('Chapter <One> & "quotes"'), textP('')],
            [textP('第一章', ['keyword'])],
            'h1',
            'u1' as Cluster['attrs']['id'],
        );
        const c2 = makeCluster(
            [textP('A & B\nsecond line', ['emphasis'])],
            [textP("L'été — déjà vu")],
            'text',
            'u2' as Cluster['attrs']['id'],
        );
        const quote = makeContainer('blockquote', [c1, c2], 'q1' as any);
        const listItem = makeContainer('list_item', [cluster('u3', 'item', '项目')], 'li1' as any);
        const list = makeContainer('list', [listItem], 'l1' as any);
        const section = makeContainer('section', [quote, list], 's1' as any);
        const doc = makeDoc([section, cluster('u4', '', '')]);

        const xml = serializeDocumentXml(doc);
        expect(xml).toContain('&lt;One&gt; &amp; "quotes"');
        const parsed = parseDocumentXml(xml);
        expect(parsed.eq(doc)).toBe(true);
    });

    it("accepts a bare sequence of nodes and omits explicit kind as text", () => {
        const doc = parseDocumentXml(`
            <cluster id="a">
              <source><p>hi &amp; bye</p></source>
              <target><p><em>你好</em></p></target>
            </cluster>
        `);
        expect(doc.childCount).toBe(1);
        const c = doc.child(0) as Cluster;
        expect(c.attrs.kind).toBe('text');
        expect(c.child(0).textContent).toBe('hi & bye');
        expect(c.child(1).child(0).child(0).marks[0].type.name).toBe('emphasis');
    });

    it("allows omitted or empty source/target sides as empty blocks", () => {
        const doc = parseDocumentXml(`
            <doc>
              <cluster id="both-omitted" kind="text"/>
              <cluster id="source-only" kind="text"><source><p>Only source</p></source></cluster>
              <cluster id="empty-tags" kind="text"><source/><target><p>Target</p></target></cluster>
            </doc>
        `);
        const both = doc.child(0) as Cluster;
        expect(both.child(0).textContent).toBe('');
        expect(both.child(1).textContent).toBe('');
        expect(both.child(0).childCount).toBe(1);
        const sourceOnly = doc.child(1) as Cluster;
        expect(sourceOnly.child(0).textContent).toBe('Only source');
        expect(sourceOnly.child(1).textContent).toBe('');
        const emptyTags = doc.child(2) as Cluster;
        expect(emptyTags.child(0).textContent).toBe('');
        expect(emptyTags.child(1).textContent).toBe('Target');
    });

    it("rejects malformed XML, invalid structure and containment", () => {
        expect(() => parseDocumentXml('<doc><cluster id="a"></doc>')).toThrow(DocumentXmlError);
        expect(() => parseDocumentXml('<doc><cluster id="a"><source><p>x</p></source><source><p>y</p></source></cluster></doc>'))
            .toThrow(/duplicate <source>/);
        expect(() => parseDocumentXml('<doc><container id="l" type="list"><cluster id="a"><source><p>x</p></source><target><p>y</p></target></cluster></container></doc>'))
            .toThrow(/invalid-containment/);
    });
});
