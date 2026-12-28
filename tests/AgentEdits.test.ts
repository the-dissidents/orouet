import { describe, expect, it } from "vitest";
import { AgentError } from "#lib/agent/Protocol.ts";
import { buildEditTransform, parseEditXml } from "#lib/agent/Edits.ts";
import { makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, validateDocument, type Block, type Cluster, type Doc } from "#lib/Schema.ts";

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
});
