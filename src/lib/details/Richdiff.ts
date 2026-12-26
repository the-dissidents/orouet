// Draft by Gemini 3 Pro, with manual extensions

import type { Node } from "prosemirror-model";
import { simpleSegmentText } from "./Segmenter";

export type Token = BlockOpenToken | BlockCloseToken | TextToken;

interface BlockOpenToken {
    kind: 'block_open';
    type: string;
}

interface BlockCloseToken {
    kind: 'block_close';
    type: string;
}

interface TextToken {
    kind: 'token';
    content: string;
    marks: string[]; // Sorted array of mark types for fast equality checks
}

export type LinearizationOptions = {
    segmenter?: (s: string) => string[],
    skipRootBoundary?: boolean
}

// --- 3. Linearization Engine ---
export function linearize(node: Node, opts?: LinearizationOptions): Token[] {
    const tokens: Token[] = [];
    const segmenter = opts?.segmenter ?? simpleSegmentText;
    const stack: Array<{ node: Node; skipBoundary: boolean; closing?: boolean }> = [
        { node, skipBoundary: opts?.skipRootBoundary ?? false },
    ];

    while (stack.length > 0) {
        const entry = stack.pop()!;
        if (entry.closing) {
            tokens.push({ kind: 'block_close', type: entry.node.type.name });
            continue;
        }

        const current = entry.node;
        if (current.isText && current.text) {
            const marks = (current.marks || []).map(m => m.type.name).sort();
            for (const segment of segmenter(current.text))
                tokens.push({ kind: 'token', content: segment, marks });
            continue;
        }

        if (!entry.skipBoundary) {
            tokens.push({ kind: 'block_open', type: current.type.name });
            stack.push({ node: current, skipBoundary: false, closing: true });
        }
        const children = current.children;
        for (let i = children.length - 1; i >= 0; i--)
            stack.push({ node: children[i], skipBoundary: false });
    }

    return tokens;
}

// --- 4. Diffing Engine ---
export type DiffOp =
    | { op: 'keep', token: Token }
    | { op: 'insert', token: Token }
    | { op: 'delete', token: Token };

// Myers is O((N+M)D), so cap D and snake work to keep worst-case diffs bounded.
const MAX_MYERS_D = 2000;
const MAX_MYERS_WORK = 5_000_000;

function internTokens(oldTokens: Token[], newTokens: Token[]): { oldIds: Int32Array, newIds: Int32Array } {
    const blockIds = new Map<string, number>();
    const textIdsByMarks = new Map<string, Map<string, number>>();
    const marksKeys = new WeakMap<string[], string>();
    let nextId = 0;

    function intern(token: Token): number {
        if (token.kind === 'token') {
            let marksKey = marksKeys.get(token.marks);
            if (marksKey === undefined) {
                marksKey = token.marks.join('\0');
                marksKeys.set(token.marks, marksKey);
            }
            let byContent = textIdsByMarks.get(marksKey);
            if (!byContent) {
                byContent = new Map();
                textIdsByMarks.set(marksKey, byContent);
            }
            let id = byContent.get(token.content);
            if (id === undefined) {
                id = nextId++;
                byContent.set(token.content, id);
            }
            return id;
        }
        const key = (token.kind === 'block_open' ? 'open\0' : 'close\0') + token.type;
        let id = blockIds.get(key);
        if (id === undefined) {
            id = nextId++;
            blockIds.set(key, id);
        }
        return id;
    }

    const oldIds = new Int32Array(oldTokens.length);
    for (let i = 0; i < oldTokens.length; i++) oldIds[i] = intern(oldTokens[i]);
    const newIds = new Int32Array(newTokens.length);
    for (let i = 0; i < newTokens.length; i++) newIds[i] = intern(newTokens[i]);
    return { oldIds, newIds };
}

// Standard Myers O(ND) with a compact trace; returns null if the D or work budget is exceeded.
function myersDiff(
    oldTokens: Token[], oldIds: Int32Array, oldStart: number, oldEnd: number,
    newTokens: Token[], newIds: Int32Array, newStart: number, newEnd: number,
): DiffOp[] | null {
    const n = oldEnd - oldStart;
    const m = newEnd - newStart;
    if (n === 0) {
        const ops: DiffOp[] = [];
        for (let j = 0; j < m; j++) ops.push({ op: 'insert', token: newTokens[newStart + j] });
        return ops;
    }
    if (m === 0) {
        const ops: DiffOp[] = [];
        for (let i = 0; i < n; i++) ops.push({ op: 'delete', token: oldTokens[oldStart + i] });
        return ops;
    }

    const maxD = Math.min(n + m, MAX_MYERS_D);
    const offset = maxD + 1;
    const v = new Int32Array(2 * maxD + 3);
    const trace: Int32Array[] = [];
    let work = 0;

    for (let d = 0; d <= maxD; d++) {
        trace.push(v.slice(offset - d, offset + d + 1));
        for (let k = -d; k <= d; k += 2) {
            let x: number;
            if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
                x = v[offset + k + 1];
            } else {
                x = v[offset + k - 1] + 1;
            }
            let y = x - k;
            while (x < n && y < m && oldIds[oldStart + x] === newIds[newStart + y]) {
                x++;
                y++;
                if (++work > MAX_MYERS_WORK) return null;
            }
            v[offset + k] = x;
            if (x >= n && y >= m)
                return backtrackMyers(trace, d, n, m, oldTokens, oldStart, newTokens, newStart);
        }
    }
    return null;
}

function backtrackMyers(
    trace: Int32Array[], dFound: number, n: number, m: number,
    oldTokens: Token[], oldStart: number, newTokens: Token[], newStart: number,
): DiffOp[] {
    const ops: DiffOp[] = [];
    let x = n;
    let y = m;

    for (let d = dFound; d > 0; d--) {
        const traceD = trace[d];
        const k = x - y;
        const valueAt = (kk: number) => traceD[kk + d];
        const prevK = k === -d || (k !== d && valueAt(k - 1) < valueAt(k + 1))
            ? k + 1 : k - 1;
        const prevX = valueAt(prevK);
        const prevY = prevX - prevK;

        while (x > prevX && y > prevY) {
            x--; y--;
            ops.push({ op: 'keep', token: oldTokens[oldStart + x] });
        }
        if (x === prevX) {
            y--;
            ops.push({ op: 'insert', token: newTokens[newStart + y] });
        } else {
            x--;
            ops.push({ op: 'delete', token: oldTokens[oldStart + x] });
        }
    }

    while (x > 0 && y > 0) {
        x--; y--;
        ops.push({ op: 'keep', token: oldTokens[oldStart + x] });
    }
    ops.reverse();
    normalizeChangeChunks(ops);
    return ops;
}

// Keep deletes before inserts within a change chunk so generateMarkers can pair replacements.
function normalizeChangeChunks(ops: DiffOp[]) {
    let i = 0;
    while (i < ops.length) {
        if (ops[i].op === 'keep') { i++; continue; }
        let end = i;
        while (end < ops.length && ops[end].op !== 'keep') end++;
        let write = i;
        for (let j = i; j < end; j++) {
            if (ops[j].op === 'delete') ops[write++] = ops[j];
        }
        for (let j = i; j < end; j++) {
            if (ops[j].op === 'insert') ops[write++] = ops[j];
        }
        i = end;
    }
}

export function computeDiff(oldTokens: Token[], newTokens: Token[]): DiffOp[] {
    const n = oldTokens.length;
    const m = newTokens.length;
    const { oldIds, newIds } = internTokens(oldTokens, newTokens);

    let prefix = 0;
    while (prefix < n && prefix < m && oldIds[prefix] === newIds[prefix]) prefix++;
    let suffix = 0;
    while (suffix < n - prefix && suffix < m - prefix
        && oldIds[n - 1 - suffix] === newIds[m - 1 - suffix]) suffix++;

    const diff: DiffOp[] = [];
    for (let i = 0; i < prefix; i++) diff.push({ op: 'keep', token: oldTokens[i] });

    const oldMidEnd = n - suffix;
    const newMidEnd = m - suffix;
    const middle = myersDiff(
        oldTokens, oldIds, prefix, oldMidEnd,
        newTokens, newIds, prefix, newMidEnd,
    );
    if (middle) {
        for (const op of middle) diff.push(op);
    } else {
        // Fallback for pathologically different documents: wholesale replace.
        for (let i = prefix; i < oldMidEnd; i++) diff.push({ op: 'delete', token: oldTokens[i] });
        for (let j = prefix; j < newMidEnd; j++) diff.push({ op: 'insert', token: newTokens[j] });
    }

    for (let i = oldMidEnd; i < n; i++) diff.push({ op: 'keep', token: oldTokens[i] });
    return diff;
}

export type VisualMarker =
    | { type: 'insert_text', index: number, endIndex: number, text: string, marks: string[] }
    | { type: 'delete_text', anchorIndex: number, text: string, marks: string[] }
    | { type: 'replace_text', index: number, endIndex: number, deleted: string, deletedMarks: string[], inserted: string, insertedMarks: string[] }
    | { type: 'update_marks', index: number, endIndex: number, text: string, added: string[], removed: string[] }
    | { type: 'insert_block', index: number, nodeType: string, isClose: boolean }
    | { type: 'delete_block', anchorIndex: number, nodeType: string, isClose: boolean };

export function generateMarkers(diffs: DiffOp[]): VisualMarker[] {
    const rawMarkers: VisualMarker[] = [];
    let newDocIndex = 0; // Exclusively tracks positions in the NEW document

    for (let i = 0; i < diffs.length; i++) {
        const current = diffs[i];

        if (current.op === 'keep') {
            newDocIndex += current.token.kind == 'token'
                ? current.token.content.length : 1;
            continue;
        }

        if (current.op === 'insert') {
            if (current.token.kind === 'token') {
                rawMarkers.push({
                    type: 'insert_text',
                    index: newDocIndex,
                    endIndex: newDocIndex + current.token.content.length,
                    text: current.token.content,
                    marks: current.token.marks
                });
                newDocIndex += current.token.content.length;
            } else {
                rawMarkers.push({
                    type: 'insert_block',
                    index: newDocIndex,
                    nodeType: current.token.type,
                    isClose: current.token.kind === 'block_close'
                });
                newDocIndex++;
            }
        }

        if (current.op === 'delete') {
            if (current.token.kind === 'token') {
                rawMarkers.push({
                    type: 'delete_text',
                    anchorIndex: newDocIndex, // Points to the gap where it used to be
                    text: current.token.content,
                    marks: current.token.marks
                });
            } else {
                rawMarkers.push({
                    type: 'delete_block',
                    anchorIndex: newDocIndex,
                    nodeType: current.token.type,
                    isClose: current.token.kind === 'block_close'
                });
            }
        }
    }

    let m = opt1(rawMarkers);
    return opt2(m);
}

function opt1(markers: VisualMarker[]): VisualMarker[] {
    const optimized: VisualMarker[] = [];

    for (const marker of markers) {
        if (optimized.length === 0) {
            optimized.push(marker);
            continue;
        }

        const last = optimized[optimized.length - 1];

        // Merge contiguous text deletions at the exact same anchor
        if (marker.type === 'delete_text' && last.type === 'delete_text'
         && last.anchorIndex === marker.anchorIndex
         && JSON.stringify(last.marks) === JSON.stringify(marker.marks)
        ) {
            last.text += marker.text;
        }
        // Merge contiguous text insertions
        else if (marker.type === 'insert_text' && last.type === 'insert_text'
              && last.endIndex === marker.index
              && JSON.stringify(last.marks) === JSON.stringify(marker.marks)
        ) {
            last.text += marker.text;
            last.endIndex = marker.endIndex;
        }
        // No mark updates yet
        // Do not merge block markers; they represent discrete structural boundaries
        else {
            optimized.push(marker);
        }
    }
    return optimized;
}

function opt2(optimized: VisualMarker[]): VisualMarker[] {
    const result: VisualMarker[] = [];
    for (let i = 0; i < optimized.length; i++) {
        const current = optimized[i];
        if (i == optimized.length - 1) {
            result.push(current);
            continue;
        }

        const next = optimized[i + 1];
        if (current.type === 'delete_text' && next.type === 'insert_text') {
            if (current.text == next.text) result.push({
                type: 'update_marks',
                index: next.index,
                endIndex: next.endIndex,
                text: current.text,
                added: next.marks.filter(m => !new Set(current.marks).has(m)),
                removed: current.marks.filter(m => !new Set(next.marks).has(m)),
            });
            else result.push({
                type: 'replace_text',
                index: next.index,
                endIndex: next.endIndex,
                deleted: current.text, deletedMarks: current.marks,
                inserted: next.text, insertedMarks: next.marks,
            });
            i++;
            continue;
        }
        result.push(current);
    }

    return result;
}

// todo: merge replace patches with only punctuation and whitespace in between, important for western languages

// function opt3(optimized: VisualMarker[]): VisualMarker[] {
//     const result: VisualMarker[] = [];
//     let lastReplace: { type: 'replace_text', index: number, endIndex: number, deleted: string, inserted: string } | undefined;
//     for (let i = 0; i < optimized.length; i++) {
//         const current = optimized[i];

//         if (current.type == 'replace_text') {
//             if (!lastReplace) {
//                 lastReplace = current;
//                 result.push(current);
//             } else {
//                 const between = ;
//                 lastReplace.inserted += lastSkippable + current.inserted;
//                 lastReplace.deleted += lastSkippable + current.deleted;
//                 lastReplace.endIndex = current.endIndex;
//             }
//             continue;
//         } else {
//             lastReplace = undefined;
//         }
//     }

//     return result;
// }
