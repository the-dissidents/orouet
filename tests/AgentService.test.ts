import { describe, expect, it } from "vitest";
import { AgentService } from "#lib/agent/Service.ts";
import { AgentError } from "#lib/agent/Protocol.ts";
import type { DocumentContext } from "#lib/DocumentContext.svelte.ts";
import { DefaultOptions } from "#lib/TextOptions.ts";
import { makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, type Cluster, type Doc } from "#lib/Schema.ts";

function block(text: string) {
    return makeBlock(text ? [PaneSchema.text(text)] : []);
}

function cluster(id: string, source: string, target: string): Cluster {
    return makeCluster([block(source)], [block(target)], 'text', id as Cluster['attrs']['id']);
}

function makeFakeContext(initialDoc: Doc) {
    const commits = new Map<string, any>([
        ['1', { type: 'root', id: '1', seq: 1, attrs: { timestamp: 1 } }],
        ['2', { type: 'delta', id: '2', parent: '1', seq: 2, attrs: { timestamp: 2 } }],
        ['3', { type: 'delta', id: '3', parent: '2', seq: 3, attrs: { timestamp: 3 } }],
    ]);
    const docs = new Map<string, Doc>([
        ['1', makeDoc([cluster('c1', 'Original', '')])],
        ['2', initialDoc],
        ['3', initialDoc],
    ]);
    let currentCommit = '2';
    let content = initialDoc;
    const commitCalls: { label?: string; commit: string }[] = [];
    const ctx = {
        content,
        source: { language: ['en', null, null], options: DefaultOptions.en },
        target: { language: ['zh', null, null], options: DefaultOptions.zh },
        get currentCommitId() { return currentCommit; },
        currentCluster: undefined,
        currentDiffCommit: undefined,
        path: '/tmp/test.orouet',
        docId: 'doc-1',
        commitCount: 3,
        chats: [],
        get contentValue() { return content; },
        addTransform(tr: any, opts?: { label?: string }) {
            content = tr.doc as Doc;
            currentCommit = String(Number(currentCommit) + 1);
            commits.set(currentCommit, {
                type: 'delta', id: currentCommit, parent: String(Number(currentCommit) - 1),
                seq: Number(currentCommit), attrs: { timestamp: Number(currentCommit), label: opts?.label },
            });
            docs.set(currentCommit, content);
            commitCalls.push({ label: opts?.label, commit: currentCommit });
            (ctx as any).content = content;
        },
        async getDocAtCommit(id: string) { return docs.get(id)!; },
        async checkoutCommit(id: string, base: string) {
            if (currentCommit !== base) throw new AgentError('stale_base', `base ${base} != ${currentCommit}`);
            currentCommit = id;
            content = docs.get(id)!;
            (ctx as any).content = content;
        },
        async flush() {},
        versionControl: {
            async get(id: string) {
                const commit = commits.get(id);
                if (!commit) throw new Error('not found');
                return commit;
            },
            async *history(opts: { from?: string; limit?: number } = {}) {
                let cursor = Number(opts.from ?? currentCommit);
                let yielded = 0;
                while (cursor >= 1 && yielded < (opts.limit ?? Infinity)) {
                    const commit = commits.get(String(cursor));
                    if (!commit) return;
                    yield commit;
                    cursor--;
                    yielded++;
                }
            },
            async windowForGraph(_condition: any, limit: number, _extra: any[], before: any = null) {
                const sorted = ['1', '2', '3'];
                const filtered = before ? sorted.filter((id) => Number(id) < Number(before)) : sorted;
                const slice = filtered.slice(-limit);
                const window = {
                    sortedCommits: slice,
                    hasOlder: filtered.length > slice.length,
                    get(id: string) { return commits.get(id); },
                };
                return window;
            },
            async planPath(from: string, to: string) {
                return [];
            },
        },
    };
    return { ctx: ctx as unknown as DocumentContext, commitCalls, getState: () => ({ currentCommit, content }) };
}

describe("AgentService", () => {
    it("reads status, filtered docs and search matches", async () => {
        const doc = makeDoc([cluster('c1', 'Hello world', ''), cluster('c2', 'Another', '已有')]);
        const fake = makeFakeContext(doc);
        const service = new AgentService({ getContext: () => fake.ctx });

        const status = await service.handle({ method: 'status' });
        expect(status.ok).toBe(true);
        expect(status.output).toContain('current-commit: 2');

        const docGet = await service.handle({
            method: 'docGet',
            params: { id: undefined, offset: undefined, limit: 50, commit: undefined },
        });
        expect(docGet.ok).toBe(true);
        expect(docGet.output).toContain('id="c1"');
        expect(docGet.output).toContain('id="c2"');
        expect(docGet.output).toContain('total="2"');

        const clusters = await service.handle({
            method: 'docClusters',
            params: { commit: undefined, ids: ['c2'] },
        });
        expect(clusters.ok).toBe(true);
        expect(clusters.output).toContain('id="c2"');
        expect(clusters.output).not.toContain('id="c1"');

        const emptyTarget = await service.handle({
            method: 'docEmptyTarget',
            params: { commit: undefined, offset: undefined, limit: 10 },
        });
        expect(emptyTarget.ok).toBe(true);
        expect(emptyTarget.output).toContain('id="c1"');
        expect(emptyTarget.output).not.toContain('id="c2"');
        expect(emptyTarget.output).toContain('total="1"');

        const found = await service.handle({
            method: 'find',
            params: { pattern: 'world', side: 'source', ignoreCase: true, regex: false, offset: undefined, limit: 50 },
        });
        expect(found.ok).toBe(true);
        expect(found.output).toContain('<hit>world</hit>');
        expect(found.output).toContain('cluster="c1"');
    });

    it("returns merged inline hit contexts for find", async () => {
        const doc = makeDoc([
            cluster('c1', 'aa foo bb foo cc', ''),
            cluster('c2', 'aa foo bbbbbbbbbbbb foo cc', ''),
        ]);
        const fake = makeFakeContext(doc);
        const service = new AgentService({ getContext: () => fake.ctx });

        const merged = await service.handle({
            method: 'find',
            params: { pattern: 'foo', side: 'source', ignoreCase: false, regex: false, context: 2, offset: undefined, limit: 50 },
        });
        expect(merged.ok).toBe(true);
        expect(merged.output).toContain('a <hit>foo</hit> bb <hit>foo</hit> c');
        expect(merged.output).toContain('total="4"');
        expect(merged.output).not.toContain('<before>');
        expect(merged.output).not.toContain('<after>');

        const separated = await service.handle({
            method: 'find',
            params: { pattern: 'foo', side: 'source', ignoreCase: false, regex: false, context: 1, offset: undefined, limit: 50 },
        });
        expect(separated.ok).toBe(true);
        // two non-overlapping snippets in c2
        const c2Matches = separated.output!.split('cluster="c2"').length - 1;
        expect(c2Matches).toBe(2);
    });

    it("pages a container's direct content and reads clusters by id", async () => {
        const sec = makeContainer('section', [
            cluster('a', 'Alpha', ''),
            cluster('b', 'Beta', ''),
            cluster('c', 'Gamma', ''),
        ], 'sec' as any);
        const doc = makeDoc([sec]);
        const fake = makeFakeContext(doc);
        const service = new AgentService({ getContext: () => fake.ctx });

        const page = await service.handle({
            method: 'docGet',
            params: { id: 'sec', offset: 1, limit: 2, commit: undefined },
        });
        expect(page.ok).toBe(true);
        expect(page.output).toMatch(/^<container [^>]*total="3" offset="1" limit="2"/);
        expect(page.output).toContain('id="b"');
        expect(page.output).toContain('id="c"');
        expect(page.output).toContain('index="1"');
        expect(page.output).toContain('index="2"');
        expect(page.output).not.toContain('id="a"');

        const byId = await service.handle({
            method: 'docClusters',
            params: { commit: undefined, ids: ['a', 'c'] },
        });
        expect(byId.ok).toBe(true);
        expect(byId.output).toContain('id="a"');
        expect(byId.output).toContain('id="c"');
        expect(byId.output).not.toContain('id="b"');

        const clusterOnGet = await service.handle({
            method: 'docGet',
            params: { id: 'a', offset: undefined, limit: 10, commit: undefined },
        });
        expect(clusterOnGet.error?.code).toBe('invalid_request');
        const containerOnClusters = await service.handle({
            method: 'docClusters',
            params: { commit: undefined, ids: ['sec'] },
        });
        expect(containerOnClusters.error?.code).toBe('invalid_request');
    });

    it("validates edits against base and commits atomically", async () => {
        const doc = makeDoc([cluster('c1', 'Hello', '')]);
        const fake = makeFakeContext(doc);
        const service = new AgentService({ getContext: () => fake.ctx });
        const xml = `<edits><cluster id="c1"><target><p>Bonjour</p></target></cluster></edits>`;

        const dry = await service.handle({ method: 'edit', params: { base: '2', xml, dryRun: true, label: undefined } });
        expect(dry.ok).toBe(true);
        expect(dry.output).toContain('dry-run="true"');
        expect(fake.commitCalls).toEqual([]);

        const stale = await service.handle({ method: 'edit', params: { base: '1', xml, dryRun: false, label: undefined } });
        expect(stale.ok).toBe(false);
        expect(stale.error?.code).toBe('stale_base');

        const applied = await service.handle({ method: 'edit', params: { base: '2', xml, label: 'agent:test', dryRun: false } });
        expect(applied.ok).toBe(true);
        expect(applied.commit).toBe('3');
        expect(fake.commitCalls).toEqual([{ label: 'agent:test', commit: '3' }]);
        expect(fake.getState().content.child(0).child(1).textContent).toBe('Bonjour');

        const staleAfter = await service.handle({ method: 'edit', params: { base: '2', xml, dryRun: false, label: undefined } });
        expect(staleAfter.error?.code).toBe('stale_base');
    });

    it("returns generated ids for inserted nodes", async () => {
        const doc = makeDoc([cluster('c1', 'One', 'Eins')]);
        const fake = makeFakeContext(doc);
        const service = new AgentService({ getContext: () => fake.ctx });
        const xml = `
            <edits>
              <insert>
                <container type="section">
                  <cluster kind="text">
                    <source><p>New</p></source>
                    <target><p>Neu</p></target>
                  </cluster>
                </container>
              </insert>
            </edits>
        `;
        const result = await service.handle({
            method: 'edit',
            params: { base: '2', xml, label: 'import', dryRun: false },
        });
        expect(result.ok).toBe(true);
        const content = fake.getState().content;
        const container = content.child(1);
        const inserted = container.child(0);
        expect(result.output).toContain('insertions="1"');
        expect(result.output).toContain(`<generated-id id="${container.attrs.id}" type="container"/>`);
        expect(result.output).toContain(`<generated-id id="${inserted.attrs.id}" type="cluster"/>`);
    });

    it("handles history log/show/goto and diff", async () => {
        const doc = makeDoc([cluster('c1', 'Hello', 'Salut')]);
        const fake = makeFakeContext(doc);
        const service = new AgentService({ getContext: () => fake.ctx });

        const raw = await service.handle({ method: 'historyLog', params: { limit: 2, before: undefined, raw: true } });
        expect(raw.ok).toBe(true);
        expect(raw.output).toContain('id="2"');
        expect(raw.output).toContain('id="1"');
        expect(raw.output).not.toContain('id="3"');

        const visible = await service.handle({ method: 'historyLog', params: { limit: 2, before: undefined, raw: false } });
        expect(visible.ok).toBe(true);
        expect(visible.output).toContain('has-older="true"');

        const show = await service.handle({ method: 'historyShow', params: { commit: '1', includeDoc: true } });
        expect(show.ok).toBe(true);
        expect(show.output).toContain('Original');
        expect(show.output).toContain('<document');

        const diff = await service.handle({ method: 'historyDiff', params: { from: '1', to: '2' } });
        expect(diff.ok).toBe(true);
        expect(diff.output).toContain('change="modified"');
        expect(diff.output).toContain('<old><cluster');
        expect(diff.output).not.toContain('&lt;cluster');

        const gotoStale = await service.handle({ method: 'historyGoto', params: { base: '1', commit: '1' } });
        expect(gotoStale.error?.code).toBe('stale_base');
        const gotoOk = await service.handle({ method: 'historyGoto', params: { base: '2', commit: '1' } });
        expect(gotoOk.ok).toBe(true);
        expect(fake.getState().currentCommit).toBe('1');
        expect(fake.getState().content.child(0).child(0).textContent).toBe('Original');
    });

    it("returns no_document when unavailable and generates skill files", async () => {
        const service = new AgentService({ getContext: () => undefined });
        expect((await service.handle({ method: 'status' })).error?.code).toBe('no_document');

        const fake = makeFakeContext(makeDoc([cluster('c1', 'a', 'b')]));
        const withCtx = new AgentService({ getContext: () => fake.ctx });
        const skill = await withCtx.handle({ method: 'skill' });
        expect(skill.ok).toBe(true);
        const paths = skill.files?.map((f) => f.path) ?? [];
        expect(paths).toEqual(['SKILL.md']);
        const content = skill.files?.[0].content ?? '';
        expect(content).toContain('orouet-cli edit --base');
        expect(content).toContain('## `doc get`');
        expect(content).toContain('## `find`');
        expect(content).toContain('### Literal text replacement');
        expect(content).toContain('### Insert / append nodes');
        expect(content).toContain('# History');
        expect(content).toContain('# Document XML format');
        expect(content).toContain('# Error codes');
        expect(content).not.toContain('references/');
    });
});
