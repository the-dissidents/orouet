import { Fragment, Slice, type Node as PMNode, type ResolvedPos } from "prosemirror-model";
import { Selection, SelectionRange, TextSelection } from "prosemirror-state";
import type { Mappable } from "prosemirror-transform";
import { documentNodes, isBlock, isCluster, PaneSchema, type Doc, type NodePointer } from "#lib/Schema.ts";

export type Side = 'source' | 'target';

export type SideInfo = {
    side: Side;
    pos: number;
    node: PMNode;
    depth: number;
};

export type SideSpan = {
    side: Side;
    cluster: NodePointer;
    sideNode: PMNode;
    sidePos: number;
    textStart: number;
    textEnd: number;
};

export function enclosingSideInfo(doc: Doc, pos: number): SideInfo | null {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (node.type === PaneSchema.nodes.source || node.type === PaneSchema.nodes.target) {
            return { side: node.type.name as Side, pos: $pos.before(depth), node, depth };
        }
    }
    return null;
}

export function sideSpanBounds(sideNode: PMNode, sidePos: number): { textStart: number, textEnd: number } | null {
    if (sideNode.childCount === 0) return null;
    let blockPos = sidePos + 1;
    const textStart = blockPos + 1;
    let lastBlockPos = blockPos;
    for (let i = 0; i < sideNode.childCount; i++) {
        lastBlockPos = blockPos;
        blockPos += sideNode.child(i).nodeSize;
    }
    const lastBlock = sideNode.child(sideNode.childCount - 1);
    return { textStart, textEnd: lastBlockPos + lastBlock.nodeSize - 1 };
}

function spanForCluster(cluster: NodePointer, side: Side): SideSpan | null {
    if (!isCluster(cluster.node)) return null;
    const source = cluster.node.child(0);
    const sideNode = side === 'source' ? source : cluster.node.child(1);
    const sidePos = cluster.pos + 1 + (side === 'target' ? source.nodeSize : 0);
    const bounds = sideSpanBounds(sideNode, sidePos);
    if (!bounds) return null;
    return { side, cluster, sideNode, sidePos, ...bounds };
}

export function sideSpans(doc: Doc, side: Side): SideSpan[] {
    const spans: SideSpan[] = [];
    for (const pointer of documentNodes(doc)) {
        if (!isCluster(pointer.node)) continue;
        const span = spanForCluster(pointer, side);
        if (span) spans.push(span);
    }
    return spans;
}

function buildSideRanges(doc: Doc, anchor: number, head: number, side: Side): SelectionRange[] {
    const from = Math.min(anchor, head);
    const to = Math.max(anchor, head);
    const ranges: SelectionRange[] = [];
    for (const span of sideSpans(doc, side)) {
        if (span.textEnd < from || span.textStart > to) continue;
        const segFrom = Math.max(from, span.textStart);
        const segTo = Math.min(to, span.textEnd);
        if (segFrom < segTo || (segFrom === segTo && (segFrom === from || segFrom === to)))
            ranges.push(new SelectionRange(doc.resolve(segFrom), doc.resolve(segTo)));
    }
    return ranges;
}

export function clampHeadToAnchorSide(doc: Doc, anchor: number, head: number): number {
    const anchorInfo = enclosingSideInfo(doc, anchor);
    const headInfo = enclosingSideInfo(doc, head);
    if (!anchorInfo || !headInfo || anchorInfo.side === headInfo.side) return head;
    const bounds = sideSpanBounds(anchorInfo.node, anchorInfo.pos);
    if (!bounds) return anchor;
    return head > anchor ? bounds.textEnd : bounds.textStart;
}

export function createSideSelection(doc: Doc, anchor: number, head: number): Selection {
    if (anchor === head) return TextSelection.create(doc, anchor);
    const anchorInfo = enclosingSideInfo(doc, anchor);
    const headInfo = enclosingSideInfo(doc, head);
    if (!anchorInfo || !headInfo || anchorInfo.side !== headInfo.side)
        return TextSelection.create(doc, anchor, head);
    if (anchorInfo.pos === headInfo.pos)
        return TextSelection.create(doc, anchor, head);
    const ranges = buildSideRanges(doc, anchor, head, anchorInfo.side);
    if (ranges.length === 0) {
        const collapsed = doc.resolve(head);
        return new SideSelection(collapsed, collapsed, anchorInfo.side, [new SelectionRange(collapsed, collapsed)]);
    }
    return new SideSelection(doc.resolve(anchor), doc.resolve(head), anchorInfo.side, ranges);
}

function selectedBlocks(doc: Doc, from: number, to: number): PMNode[] {
    const blocks: PMNode[] = [];
    if (from >= to) return blocks;
    doc.nodesBetween(from, to, (node, pos) => {
        if (!isBlock(node)) return true;
        const contentFrom = pos + 1;
        const contentEnd = pos + node.nodeSize - 1;
        const localFrom = Math.max(from, contentFrom) - contentFrom;
        const localTo = Math.min(to, contentEnd) - contentFrom;
        if (localTo > localFrom || (node.content.size === 0 && from <= contentFrom && to >= contentEnd))
            blocks.push(node.copy(node.content.cut(localFrom, localTo)));
        return false;
    });
    return blocks;
}

class SideBookmark {
    constructor(readonly anchor: number, readonly head: number) { }

    map(mapping: Mappable) {
        return new SideBookmark(mapping.map(this.anchor), mapping.map(this.head));
    }

    resolve(doc: PMNode) {
        return createSideSelection(doc as Doc, this.anchor, this.head);
    }
}

export class SideSelection extends Selection {
    readonly side: Side;

    constructor($anchor: ResolvedPos, $head: ResolvedPos, side: Side, ranges: SelectionRange[]) {
        super($anchor, $head, ranges);
        this.side = side;
    }

    get empty(): boolean {
        return this.anchor === this.head;
    }

    get from(): number {
        return Math.min(this.anchor, this.head);
    }

    get to(): number {
        return Math.max(this.anchor, this.head);
    }

    get $from(): ResolvedPos {
        return this.$anchor.min(this.$head);
    }

    get $to(): ResolvedPos {
        return this.$anchor.max(this.$head);
    }

    map(doc: PMNode, mapping: Mappable): Selection {
        const anchor = mapping.map(this.anchor);
        const head = mapping.map(this.head);
        const anchorInfo = enclosingSideInfo(doc as Doc, anchor);
        const headInfo = enclosingSideInfo(doc as Doc, head);
        if (!anchorInfo || !headInfo)
            return Selection.near(doc.resolve(head));
        return createSideSelection(doc as Doc, anchor, head);
    }

    eq(other: Selection): boolean {
        return other instanceof SideSelection
            && other.side === this.side
            && other.anchor === this.anchor
            && other.head === this.head;
    }

    toJSON() {
        return { type: 'side-text', anchor: this.anchor, head: this.head };
    }

    static fromJSON(doc: PMNode, json: { anchor?: unknown, head?: unknown }): Selection {
        if (typeof json.anchor !== 'number' || typeof json.head !== 'number')
            throw new RangeError("Invalid input for SideSelection.fromJSON");
        return createSideSelection(doc as Doc, json.anchor, json.head);
    }

    getBookmark() {
        return new SideBookmark(this.anchor, this.head);
    }

    content(): Slice {
        const doc = this.$anchor.doc as Doc;
        const blocks: PMNode[] = [];
        for (const range of this.ranges)
            blocks.push(...selectedBlocks(doc, range.$from.pos, range.$to.pos));
        return blocks.length > 0 ? new Slice(Fragment.fromArray(blocks), 0, 0) : Slice.empty;
    }
}

Selection.jsonID("side-text", SideSelection);
