import { describe, expect, it } from "vitest";
import { computeDiff, generateMarkers, linearize, type DiffOp, type Token } from "#lib/details/Richdiff.ts";
import { PaneSchema } from "#lib/Schema.ts";

function textToken(content: string, marks: string[] = []): Token {
    return { kind: 'token', content, marks };
}

function tokenKey(token: Token): string {
    if (token.kind === 'token') return `t:${token.content}:${token.marks.join(',')}`;
    return `${token.kind}:${token.type}`;
}

function validateDiff(oldTokens: Token[], newTokens: Token[], ops: DiffOp[]) {
    let oldIndex = 0;
    const result: Token[] = [];

    for (const op of ops) {
        if (op.op === 'insert') {
            result.push(op.token);
            continue;
        }
        expect(oldIndex).toBeLessThan(oldTokens.length);
        expect(tokenKey(op.token)).toBe(tokenKey(oldTokens[oldIndex]));
        oldIndex++;
        if (op.op === 'keep') result.push(op.token);
    }

    expect(oldIndex).toBe(oldTokens.length);
    expect(result.map(tokenKey)).toEqual(newTokens.map(tokenKey));
}

function lcsLength(a: string[], b: string[]): number {
    const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            dp[i][j] = a[i - 1] === b[j - 1]
                ? dp[i - 1][j - 1] + 1
                : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
    }
    return dp[a.length][b.length];
}

function expectDeletesBeforeInsertsInChunks(ops: DiffOp[]) {
    let seenInsert = false;
    for (const op of ops) {
        if (op.op === 'keep') {
            seenInsert = false;
        } else if (op.op === 'insert') {
            seenInsert = true;
        } else {
            expect(seenInsert).toBe(false);
        }
    }
}

describe("Richdiff", () => {
    it("linearizes iterate-style and respects root boundary option", () => {
        const doc = PaneSchema.node('doc', null, [
            PaneSchema.node('cluster', { id: 'a', kind: 'text' }, [
                PaneSchema.node('source', null, [
                    PaneSchema.node('block', null, [
                        PaneSchema.text('Hello world', [
                            PaneSchema.marks.keyword.create(),
                            PaneSchema.marks.emphasis.create(),
                        ]),
                    ]),
                ]),
                PaneSchema.node('target', null, [
                    PaneSchema.node('block', null, [PaneSchema.text('Hi')]),
                ]),
            ]),
        ]);
        const opts = { segmenter: (s: string) => [s] };
        const tokens = linearize(doc, { ...opts, skipRootBoundary: true });

        expect(tokens.map(tokenKey)).toEqual([
            'block_open:cluster',
            'block_open:source',
            'block_open:block',
            't:Hello world:emphasis,keyword',
            'block_close:block',
            'block_close:source',
            'block_open:target',
            'block_open:block',
            't:Hi:',
            'block_close:block',
            'block_close:target',
            'block_close:cluster',
        ]);

        const withRoot = linearize(doc, opts);
        expect(withRoot[0]).toEqual({ kind: 'block_open', type: 'doc' });
        expect(withRoot[withRoot.length - 1]).toEqual({ kind: 'block_close', type: 'doc' });
    });

    it("produces valid minimal diffs and groups deletes before inserts", () => {
        const oldTokens = [textToken('The'), textToken(' '), textToken('cat')];
        const newTokens = [textToken('The'), textToken(' '), textToken('dog')];
        const ops = computeDiff(oldTokens, newTokens);

        validateDiff(oldTokens, newTokens, ops);
        expectDeletesBeforeInsertsInChunks(ops);
        const markers = generateMarkers(ops);
        expect(markers).toHaveLength(1);
        expect(markers[0]).toMatchObject({
            type: 'replace_text',
            index: 4,
            endIndex: 7,
            deleted: 'cat',
            inserted: 'dog',
        });
    });

    it("pairs mark changes into update_marks markers", () => {
        const oldTokens = [textToken('cat', ['emphasis'])];
        const newTokens = [textToken('cat', ['keyword'])];
        const ops = computeDiff(oldTokens, newTokens);
        const markers = generateMarkers(ops);

        expect(markers).toEqual([{
            type: 'update_marks',
            index: 0,
            endIndex: 3,
            text: 'cat',
            added: ['keyword'],
            removed: ['emphasis'],
        }]);
    });

    it("matches LCS edit counts on random small inputs", () => {
        let seed = 0x12345678;
        const random = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 0x100000000;
        };
        const alphabet = ['a', 'b', 'c', ' ', '.'];
        const marks = [[], ['emphasis'], ['keyword']];

        for (let iteration = 0; iteration < 300; iteration++) {
            const makeSequence = () => {
                const length = Math.floor(random() * 14);
                const result: Token[] = [];
                for (let i = 0; i < length; i++) {
                    if (random() < 0.1) {
                        result.push({
                            kind: random() < 0.5 ? 'block_open' : 'block_close',
                            type: random() < 0.5 ? 'block' : 'source',
                        });
                    } else {
                        result.push(textToken(
                            alphabet[Math.floor(random() * alphabet.length)],
                            [...marks[Math.floor(random() * marks.length)]],
                        ));
                    }
                }
                return result;
            };
            const oldTokens = makeSequence();
            const newTokens = makeSequence();
            const ops = computeDiff(oldTokens, newTokens);

            validateDiff(oldTokens, newTokens, ops);
            expectDeletesBeforeInsertsInChunks(ops);

            const oldKeys = oldTokens.map(tokenKey);
            const newKeys = newTokens.map(tokenKey);
            const edits = ops.filter(op => op.op !== 'keep').length;
            expect(edits).toBe(oldKeys.length + newKeys.length - 2 * lcsLength(oldKeys, newKeys));
        }
    });

    it("handles large documents with a local change quickly", () => {
        const oldTokens = Array.from({ length: 10_000 }, (_, i) => textToken(`word${i}`));
        const newTokens = [...oldTokens];
        newTokens[5_000] = textToken('changed');
        newTokens.splice(5_001, 0, textToken('inserted'));

        const ops = computeDiff(oldTokens, newTokens);
        validateDiff(oldTokens, newTokens, ops);
        expect(ops.filter(op => op.op === 'keep')).toHaveLength(9_999);
        expect(ops.filter(op => op.op === 'delete')).toHaveLength(1);
        expect(ops.filter(op => op.op === 'insert')).toHaveLength(2);
    });

    it("falls back to a wholesale replace when documents are too different", () => {
        const oldTokens = Array.from({ length: 1_500 }, (_, i) => textToken(`old${i}`));
        const newTokens = Array.from({ length: 1_500 }, (_, i) => textToken(`new${i}`));

        const ops = computeDiff(oldTokens, newTokens);
        validateDiff(oldTokens, newTokens, ops);
        expect(ops.filter(op => op.op === 'delete')).toHaveLength(1_500);
        expect(ops.filter(op => op.op === 'insert')).toHaveLength(1_500);
    });
});
