import { describe, expect, it } from "vitest";
import { AgentError } from "#lib/agent/Protocol.ts";
import { buildEditTransform, parseEditXml } from "#lib/agent/Edits.ts";
import { makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, validateDocument, type Block, type Cluster, type Container, type Doc } from "#lib/Schema.ts";

function block(text: string, marks: ('emphasis' | 'keyword')[] = []): Block {
    return makeBlock(text
        ? [PaneSchema.text(text, marks.map((m) => PaneSchema.marks[m].create()))]
        : []);
}

function cluster(id: string, source: string, target: string, kind: Parameters<typeof makeCluster>[2] = 'text'): Cluster {
    return makeCluster([block(source)], [block(target)], kind, id as Cluster['attrs']['id']);
}

function expectError(fn: () => unknown, code: string) {
    try {
        fn();
    } catch (error) {
        expect(error).toBeInstanceOf(AgentError);
        expect((error as AgentError).code).toBe(code);
        return;
    }
    throw new Error('expected AgentError');
}

describe("AgentEdits", () => {
    it("updates cluster target while preserving id and source", () => {
        const doc = makeDoc([cluster('c1', 'Hello', 'old')]);
        const plan = parseEditXml(`
            <edits>
              <cluster id="c1" kind="h2">
                <target><p>New <em>text</em></p></target>
              </cluster>
            </edits>
        `);
        const { transform, clusterEdits } = buildEditTransform(doc, plan);
        const next = transform.doc as Doc;
        expect(validateDocument(next)).toEqual([]);
        expect(clusterEdits).toBe(1);
        const c = next.child(0) as Cluster;
        expect(c.attrs.id).toBe('c1');
        expect(c.attrs.kind).toBe('h2');
        expect(c.child(0).textContent).toBe('Hello');
        expect(c.child(1).textContent).toBe('New text');
        const targetBlock = c.child(1).child(0);
        expect(targetBlock.child(1).text).toBe('text');
        expect(targetBlock.child(1).marks[0].type.name).toBe('emphasis');
    });

    it("replaces literal text within a cluster and respects expect", () => {
        const quoted = cluster('q', 'The old old text', 'Le vieux texte');
        const doc = makeDoc([makeContainer('blockquote', [quoted])]);
        const plan = parseEditXml(`
            <edits>
              <replace side="source" cluster="q" expect="2">
                <old>old</old>
                <new>new</new>
              </replace>
            </edits>
        `);
        const next = buildEditTransform(doc, plan).transform.doc as Doc;
        expect(validateDocument(next)).toEqual([]);
        const q = next.child(0).child(0) as Cluster;
        expect(q.child(0).textContent).toBe('The new new text');
        expect(q.child(1).textContent).toBe('Le vieux texte');

        expectError(() => buildEditTransform(doc, parseEditXml(`
            <edits><replace side="target" scope="document" expect="2"><old>zzz</old><new>x</new></replace></edits>
        `)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, parseEditXml(`
            <edits><replace side="target" scope="document"><old>missing</old><new>x</new></replace></edits>
        `)), 'no_matches');
    });

    it("supports document scope, ignore-case and block/occurrence scoping", () => {
        const c1 = makeCluster([block('foo FOO')], [block('bar')], 'text', 'c1' as Cluster['attrs']['id']);
        const c2 = makeCluster([block('foo')], [block('baz')], 'text', 'c2' as Cluster['attrs']['id']);
        const doc = makeDoc([c1, c2]);

        const docPlan = parseEditXml(`<edits><replace side="source" scope="document" ignore-case="true"><old>foo</old><new>qux</new></replace></edits>`);
        const after = buildEditTransform(doc, docPlan).transform.doc as Doc;
        expect(after.child(0).child(0).textContent).toBe('qux qux');
        expect(after.child(1).child(0).textContent).toBe('qux');

        const singlePlan = parseEditXml(`<edits><replace side="source" cluster="c1" block="0" occurrence="1" ignore-case="true"><old>foo</old><new>last</new></replace></edits>`);
        const single = buildEditTransform(doc, singlePlan).transform.doc as Doc;
        expect(single.child(0).child(0).textContent).toBe('foo last');
        expectError(() => buildEditTransform(doc, parseEditXml(`<edits><replace side="source" cluster="c1" block="0" occurrence="1"><old>FOO</old><new>last</new></replace></edits>`)), 'no_matches');
    });

    it("preserves marks common to the matched range", () => {
        const c = makeCluster(
            [block('note', [])],
            [block('alpha beta', ['emphasis'])],
            'text',
            'm' as Cluster['attrs']['id'],
        );
        const doc = makeDoc([c]);
        const plan = parseEditXml(`<edits><replace side="target" cluster="m"><old>beta</old><new>gamma</new></replace></edits>`);
        const next = buildEditTransform(doc, plan).transform.doc as Doc;
        const target = (next.child(0) as Cluster).child(1);
        expect(target.textContent).toBe('alpha gamma');
        const text = target.child(0).child(0);
        expect(text.text).toBe('alpha gamma');
        expect(text.marks[0].type.name).toBe('emphasis');
    });

    it("inserts and appends nodes into the document and containers", () => {
        const doc = makeDoc([
            cluster('c1', 'One', 'Eins'),
            makeContainer('blockquote', [cluster('q1', 'Quote', 'Zitat')], 'qcontainer' as any),
        ]);
        const plan = parseEditXml(`
            <edits>
              <insert index="0">
                <cluster id="c2" kind="text">
                  <source><p>Two</p></source>
                  <target><p>Zwei</p></target>
                </cluster>
              </insert>
              <append parent="qcontainer">
                <container id="sec" type="section">
                  <cluster id="s1" kind="text">
                    <source><p>Nested</p></source>
                    <target><p>Verschachtelt</p></target>
                  </cluster>
                </container>
              </append>
            </edits>
        `);
        const { transform, insertions } = buildEditTransform(doc, plan);
        const next = transform.doc as Doc;
        expect(insertions).toBe(2);
        expect(validateDocument(next)).toEqual([]);
        expect(next.childCount).toBe(3);
        expect(next.child(0).attrs.id).toBe('c2');
        expect(next.child(1).attrs.id).toBe('c1');
        const q = next.child(2) as Container;
        expect(q.attrs.id).toBe('qcontainer');
        expect(q.childCount).toBe(2);
        expect(q.child(1).attrs.id).toBe('sec');
        expect(q.child(1).child(0).attrs.id).toBe('s1');
    });

    it("uses insert without parent/index as root append and allows later operations on inserted nodes", () => {
        const doc = makeDoc([cluster('c1', 'One', 'Eins')]);
        const plan = parseEditXml(`
            <edits>
              <insert>
                <cluster id="c2" kind="text">
                  <source><p>Two</p></source>
                  <target><p>Zwei</p></target>
                </cluster>
              </insert>
              <cluster id="c2">
                <target><p>Zwei!</p></target>
              </cluster>
            </edits>
        `);
        const next = buildEditTransform(doc, plan).transform.doc as Doc;
        expect(validateDocument(next)).toEqual([]);
        expect((next.child(1) as Cluster).child(1).textContent).toBe('Zwei!');
    });

    it("generates missing ids for inserted nodes and preserves provided ids", () => {
        const doc = makeDoc([cluster('c1', 'One', 'Eins')]);
        const plan = parseEditXml(`
            <edits>
              <insert>
                <container type="section">
                  <cluster kind="text">
                    <source><p>New</p></source>
                    <target><p>Neu</p></target>
                  </cluster>
                  <cluster id="kept" kind="text">
                    <source><p>Kept</p></source>
                    <target><p>Behalten</p></target>
                  </cluster>
                </container>
              </insert>
            </edits>
        `);
        const result = buildEditTransform(doc, plan);
        const next = result.transform.doc as Doc;
        expect(validateDocument(next)).toEqual([]);
        const container = next.child(1) as Container;
        const generatedCluster = container.child(0) as Cluster;
        const keptCluster = container.child(1) as Cluster;
        expect(container.attrs.id).toBeTruthy();
        expect(generatedCluster.attrs.id).toBeTruthy();
        expect(keptCluster.attrs.id).toBe('kept');
        expect(result.generatedIds).toEqual([
            { id: container.attrs.id, type: 'container' },
            { id: generatedCluster.attrs.id, type: 'cluster' },
        ]);
    });

    it("anchors insertion by sibling and supports move and remove operations", () => {
        const doc = makeDoc([
            cluster('a1', 'A', '甲'),
            makeContainer('blockquote', [cluster('q1', 'Q1', '一'), cluster('q2', 'Q2', '二')], 'box' as any),
            cluster('b2', 'B', '乙'),
        ]);
        const plan = parseEditXml(`
            <edits>
              <insert before="b2">
                <cluster id="c3" kind="text"><source><p>C</p></source><target><p>丙</p></target></cluster>
              </insert>
              <insert parent="box" after="q1">
                <cluster id="q3" kind="text"><source><p>Q3</p></source><target><p>三</p></target></cluster>
              </insert>
              <move id="b2" before="a1"/>
              <move id="q2" before="q1"/>
              <move id="c3" parent="box" index="0"/>
              <remove id="a1"/>
            </edits>
        `);
        const result = buildEditTransform(doc, plan);
        const next = result.transform.doc as Doc;
        expect(validateDocument(next)).toEqual([]);
        expect(result.insertions).toBe(2);
        expect(result.moves).toBe(3);
        expect(result.removals).toBe(1);
        expect([...Array(next.childCount)].map((_, i) => next.child(i).attrs.id)).toEqual(['b2', 'box']);
        const box = next.child(1) as Container;
        expect([...Array(box.childCount)].map((_, i) => box.child(i).attrs.id)).toEqual(['c3', 'q2', 'q1', 'q3']);
    });

    it("moves nodes to document root and rejects invalid moves/removals", () => {
        const inner = makeContainer('blockquote', [cluster('c1', 'One', 'Eins')], 'inner' as any);
        const outer = makeContainer('section', [inner], 'outer' as any);
        const doc = makeDoc([cluster('b2', 'B', '乙'), outer]);

        const moved = buildEditTransform(doc, parseEditXml(`<edits><move id="outer" parent="document" index="0"/></edits>`));
        const next = moved.transform.doc as Doc;
        expect(validateDocument(next)).toEqual([]);
        expect([...Array(next.childCount)].map((_, i) => next.child(i).attrs.id)).toEqual(['outer', 'b2']);

        const edit = (body: string) => parseEditXml(`<edits>${body}</edits>`);
        expectError(() => buildEditTransform(doc, edit(`<move id="outer" parent="inner"/>`)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, edit(`<move id="c1" before="c1"/>`)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, edit(`<move id="c1" parent="inner" index="5"/>`)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, edit(`<move id="nope" before="b2"/>`)), 'unknown_cluster');
        expectError(() => buildEditTransform(doc, edit(`<remove id="nope"/>`)), 'unknown_cluster');
        expectError(() => edit(`<move id="b2" index="0" before="outer"/>`), 'invalid_edit');
        expectError(() => edit(`<remove/>`), 'invalid_edit');
        expectError(() => edit(`<move/>`), 'invalid_edit');
        expectError(() => edit(`<remove id="b2"><cluster id="x"/></remove>`), 'invalid_edit');
        expectError(() => buildEditTransform(doc, edit(`
            <insert parent="inner" before="b2">
              <cluster id="x" kind="text"><source><p>x</p></source><target><p>y</p></target></cluster>
            </insert>
        `)), 'invalid_edit');
        expectError(() => edit(`
            <insert index="0" before="b2">
              <cluster id="x" kind="text"><source><p>x</p></source><target><p>y</p></target></cluster>
            </insert>
        `), 'invalid_edit');
    });

    it("rejects invalid insert/append operations", () => {
        const doc = makeDoc([makeContainer('blockquote', [cluster('q1', 'Quote', 'Zitat')], 'qcontainer' as any)]);
        const insertXml = (body: string) => parseEditXml(`<edits>${body}</edits>`);

        expectError(() => insertXml(`<insert></insert>`), 'invalid_edit');
        expectError(() => insertXml(`<insert>text</insert>`), 'invalid_edit');
        expectError(() => insertXml(`<insert><p>bad</p></insert>`), 'invalid_edit');
        expectError(() => insertXml(`<append parent="qcontainer" index="0"><cluster id="c2"><source><p>x</p></source><target><p>y</p></target></cluster></append>`), 'invalid_edit');
        expectError(() => buildEditTransform(doc, insertXml(`<insert index="2"><cluster id="c2"><source><p>x</p></source><target><p>y</p></target></cluster></insert>`)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, insertXml(`<insert parent="nope"><cluster id="c2"><source><p>x</p></source><target><p>y</p></target></cluster></insert>`)), 'unknown_cluster');
        expectError(() => buildEditTransform(doc, insertXml(`<insert parent="q1"><cluster id="c2"><source><p>x</p></source><target><p>y</p></target></cluster></insert>`)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, insertXml(`<insert parent="qcontainer"><list_item id="li" type="list_item"/></insert>`)), 'invalid_edit');
        expectError(() => buildEditTransform(doc, insertXml(`<insert><cluster id="q1"><source><p>x</p></source><target><p>y</p></target></cluster></insert>`)), 'invalid_edit');
    });

    it("rejects malformed edits and unknown/ambiguous cluster prefixes", () => {
        expectError(() => parseEditXml('<edits>'), 'invalid_edit');
        expectError(() => parseEditXml('<edits><cluster id="c1"/></edits>'), 'invalid_edit');
        expectError(() => parseEditXml('<edits><replace side="target"><old>x</old><new>y</new></replace></edits>'), 'invalid_edit');
        expectError(() => parseEditXml('<edits><replace side="target" scope="document" block="0"><old>x</old><new>y</new></replace></edits>'), 'invalid_edit');

        const doc = makeDoc([cluster('aaaa1111', 'a', ''), cluster('aaaa2222', 'b', '')]);
        expectError(() => buildEditTransform(doc, parseEditXml('<edits><cluster id="zzz"><target><p>x</p></target></cluster></edits>')), 'unknown_cluster');
        expectError(() => buildEditTransform(doc, parseEditXml('<edits><cluster id="aaaa"><target><p>x</p></target></cluster></edits>')), 'ambiguous_cluster');
        expectError(() => buildEditTransform(doc, parseEditXml('<edits><replace side="target" scope="document"><old>a</old><new>a</new><extra/></replace></edits>')), 'invalid_edit');
    });

    it("omits or clears source/target sides on updates and inserted nodes", () => {
        const doc = makeDoc([cluster('c1', 'Hello', 'old')]);

        const unchanged = buildEditTransform(doc, parseEditXml(
            `<edits><cluster id="c1"><target><p>new</p></target></cluster></edits>`)).transform.doc as Doc;
        const c1 = unchanged.child(0) as Cluster;
        expect(c1.child(0).textContent).toBe('Hello');
        expect(c1.child(1).textContent).toBe('new');

        const cleared = buildEditTransform(doc, parseEditXml(
            `<edits><cluster id="c1"><target/></cluster></edits>`)).transform.doc as Doc;
        const c2 = cleared.child(0) as Cluster;
        expect(c2.child(0).textContent).toBe('Hello');
        expect(c2.child(1).textContent).toBe('');
        expect(c2.child(1).childCount).toBe(1);

        const inserted = buildEditTransform(doc, parseEditXml(
            `<edits><append><cluster kind="text"><source><p>Only source</p></source></cluster></append></edits>`)).transform.doc as Doc;
        const newCluster = inserted.child(1) as Cluster;
        expect(newCluster.child(0).textContent).toBe('Only source');
        expect(newCluster.child(1).textContent).toBe('');
        expect(newCluster.child(1).childCount).toBe(1);
    });
});
