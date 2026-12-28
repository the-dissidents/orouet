import { Fragment, type Mark, type Node as PMNode } from "prosemirror-model";
import { Transform } from "prosemirror-transform";
import { AgentError } from "./Protocol.ts";
import { DocumentXmlError, elements, onlyWhitespaceOrElements, parseBlockNode, parseBlocks, parseXml, type XmlElement } from "../DocumentXml.ts";
import { ClusterKind, ClusterKinds, documentNodes, findNodeById, findNodeByIdPrefix, isBlock, isCluster, isContainer, isDoc, makeCluster, PaneSchema, validateDocument, type Block, type BlockNode, type Cluster, type Container, type Doc, type NodePointer, type Side } from "../Schema.ts";

export type ClusterEdit = {
    type: 'cluster';
    id: string;
    kind?: ClusterKind;
    source?: Block[];
    target?: Block[];
};

export type ReplaceEdit = {
    type: 'replace';
    side: Side;
    scope: { type: 'cluster'; id: string } | { type: 'document' };
    block?: number;
    occurrence?: number;
    old: string;
    new: string;
    ignoreCase?: boolean;
    expect?: number;
};

export type GeneratedId = {
    id: string;
    type: 'cluster' | 'container';
};

export type InsertEdit = {
    type: 'insert';
    parent?: string;
    index?: number;
    before?: string;
    after?: string;
    nodes: BlockNode[];
    generatedIds: GeneratedId[];
};

export type MoveEdit = {
    type: 'move';
    id: string;
    parent?: string;
    index?: number;
    before?: string;
    after?: string;
};

export type RemoveEdit = {
    type: 'remove';
    id: string;
};

export type EditOperation = ClusterEdit | ReplaceEdit | InsertEdit | MoveEdit | RemoveEdit;
export type EditPlan = { operations: EditOperation[] };

export type EditResult = {
    transform: Transform;
    clusterEdits: number;
    replacements: number;
    insertions: number;
    moves: number;
    removals: number;
    generatedIds: GeneratedId[];
};

function parseNonNegativeInt(el: XmlElement, name: string): number | undefined {
    const raw = el.attrs[name];
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) {
        throw new AgentError('invalid_edit', `line ${el.line}: ${name} must be a non-negative integer`);
    }
    return Number(raw);
}

function parseBoolAttr(el: XmlElement, name: string): boolean | undefined {
    const raw = el.attrs[name];
    if (raw === undefined) return undefined;
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    throw new AgentError('invalid_edit', `line ${el.line}: ${name} must be true or false`);
}

function checkAttrs(el: XmlElement, allowed: readonly string[]) {
    for (const key of Object.keys(el.attrs)) {
        if (!allowed.includes(key)) {
            throw new AgentError('invalid_edit', `line ${el.line}: unknown attribute ${key} on <${el.tag}>`);
        }
    }
}

function textContent(el: XmlElement): string {
    let text = '';
    for (const child of el.children) {
        if (typeof child === 'string') text += child;
        else throw new AgentError('invalid_edit', `line ${child.line}: <${el.tag}> must contain plain text only`);
    }
    return text;
}

function parseClusterEdit(el: XmlElement): ClusterEdit {
    checkAttrs(el, ['id', 'kind']);
    const id = el.attrs.id;
    if (!id) throw new AgentError('invalid_edit', `line ${el.line}: <cluster> is missing id`);
    if (!onlyWhitespaceOrElements(el.children)) {
        throw new AgentError('invalid_edit', `line ${el.line}: unexpected text in <cluster>`);
    }
    const children = elements(el.children);
    let source: Block[] | undefined;
    let target: Block[] | undefined;
    let kind: ClusterKind | undefined;
    if (el.attrs.kind !== undefined) {
        if (!(ClusterKinds as readonly string[]).includes(el.attrs.kind)) {
            throw new AgentError('invalid_edit', `line ${el.line}: invalid cluster kind ${el.attrs.kind}`);
        }
        kind = el.attrs.kind as ClusterKind;
    }
    for (const child of children) {
        if (child.tag === 'source') {
            if (source) throw new AgentError('invalid_edit', `line ${child.line}: duplicate <source>`);
            try {
                source = parseBlocks(child);
            } catch (error) {
                throw new AgentError('invalid_edit', error instanceof Error ? error.message : String(error));
            }
        } else if (child.tag === 'target') {
            if (target) throw new AgentError('invalid_edit', `line ${child.line}: duplicate <target>`);
            try {
                target = parseBlocks(child);
            } catch (error) {
                throw new AgentError('invalid_edit', error instanceof Error ? error.message : String(error));
            }
        } else {
            throw new AgentError('invalid_edit', `line ${child.line}: unexpected <${child.tag}> in <cluster>`);
        }
    }
    if (!source && !target && kind === undefined) {
        throw new AgentError('invalid_edit', `line ${el.line}: <cluster> edit has no changes`);
    }
    return { type: 'cluster', id, kind, source, target };
}

function parseReplaceEdit(el: XmlElement): ReplaceEdit {
    checkAttrs(el, ['side', 'cluster', 'scope', 'block', 'occurrence', 'ignore-case', 'expect']);
    const side = el.attrs.side;
    if (side !== 'source' && side !== 'target') {
        throw new AgentError('invalid_edit', `line ${el.line}: <replace> requires side="source" or side="target"`);
    }
    const scopeAttr = el.attrs.scope;
    const cluster = el.attrs.cluster;
    let scope: ReplaceEdit['scope'];
    if (scopeAttr === 'document') {
        if (cluster !== undefined) throw new AgentError('invalid_edit', `line ${el.line}: cannot specify both scope="document" and cluster`);
        scope = { type: 'document' };
    } else {
        if (scopeAttr !== undefined) throw new AgentError('invalid_edit', `line ${el.line}: invalid scope ${scopeAttr}`);
        if (!cluster) throw new AgentError('invalid_edit', `line ${el.line}: <replace> requires cluster or scope="document"`);
        scope = { type: 'cluster', id: cluster };
    }
    const block = parseNonNegativeInt(el, 'block');
    const occurrence = parseNonNegativeInt(el, 'occurrence');
    if (scope.type === 'document' && (block !== undefined || occurrence !== undefined)) {
        throw new AgentError('invalid_edit', `line ${el.line}: block/occurrence require a cluster scope`);
    }
    if (occurrence !== undefined && block === undefined) {
        throw new AgentError('invalid_edit', `line ${el.line}: occurrence requires block`);
    }
    const ignoreCase = parseBoolAttr(el, 'ignore-case');
    const expect = parseNonNegativeInt(el, 'expect');

    if (!onlyWhitespaceOrElements(el.children)) {
        throw new AgentError('invalid_edit', `line ${el.line}: unexpected text in <replace>`);
    }
    let old: string | undefined;
    let replacement: string | undefined;
    for (const child of elements(el.children)) {
        if (child.tag === 'old') {
            if (old !== undefined) throw new AgentError('invalid_edit', `line ${child.line}: duplicate <old>`);
            old = textContent(child);
        } else if (child.tag === 'new') {
            if (replacement !== undefined) throw new AgentError('invalid_edit', `line ${child.line}: duplicate <new>`);
            replacement = textContent(child);
        } else {
            throw new AgentError('invalid_edit', `line ${child.line}: unexpected <${child.tag}> in <replace>`);
        }
    }
    if (old === undefined) throw new AgentError('invalid_edit', `line ${el.line}: <replace> is missing <old>`);
    if (old.length === 0) throw new AgentError('invalid_edit', `line ${el.line}: <old> cannot be empty`);
    if (replacement === undefined) throw new AgentError('invalid_edit', `line ${el.line}: <replace> is missing <new>`);

    return {
        type: 'replace',
        side,
        scope,
        block,
        occurrence,
        old,
        new: replacement,
        ignoreCase,
        expect,
    };
}

function parsePositionAttrs(el: XmlElement): { index?: number, before?: string, after?: string } {
    const index = parseNonNegativeInt(el, 'index');
    const before = el.attrs.before;
    const after = el.attrs.after;
    if (before !== undefined && before.length === 0) {
        throw new AgentError('invalid_edit', `line ${el.line}: before cannot be empty`);
    }
    if (after !== undefined && after.length === 0) {
        throw new AgentError('invalid_edit', `line ${el.line}: after cannot be empty`);
    }
    const count = [index !== undefined, before !== undefined, after !== undefined].filter(Boolean).length;
    if (count > 1) {
        throw new AgentError('invalid_edit', `line ${el.line}: specify only one of index, before, or after`);
    }
    return { index, before, after };
}

function parseInsertEdit(el: XmlElement, append: boolean): InsertEdit {
    checkAttrs(el, append ? ['parent'] : ['parent', 'index', 'before', 'after']);
    if (!onlyWhitespaceOrElements(el.children)) {
        throw new AgentError('invalid_edit', `line ${el.line}: unexpected text in <${el.tag}>`);
    }
    const nodes: BlockNode[] = [];
    const generatedIds: GeneratedId[] = [];
    const parseOptions = {
        generateMissingIds: true,
        onIdGenerated: (id: string, type: 'cluster' | 'container') => generatedIds.push({ id, type }),
    };
    for (const child of elements(el.children)) {
        try {
            nodes.push(parseBlockNode(child, parseOptions));
        } catch (error) {
            if (error instanceof DocumentXmlError) throw new AgentError('invalid_edit', error.message);
            throw error;
        }
    }
    if (nodes.length === 0) {
        throw new AgentError('invalid_edit', `line ${el.line}: <${el.tag}> must contain at least one node`);
    }
    const parent = el.attrs.parent;
    if (parent !== undefined && parent.length === 0) {
        throw new AgentError('invalid_edit', `line ${el.line}: parent cannot be empty`);
    }
    const position = append ? {} : parsePositionAttrs(el);
    return { type: 'insert', parent, ...position, nodes, generatedIds };
}

function parseMoveEdit(el: XmlElement): MoveEdit {
    checkAttrs(el, ['id', 'parent', 'index', 'before', 'after']);
    if (!onlyWhitespaceOrElements(el.children)) {
        throw new AgentError('invalid_edit', `line ${el.line}: unexpected text in <move>`);
    }
    const children = elements(el.children);
    if (children.length > 0) {
        throw new AgentError('invalid_edit', `line ${children[0].line}: unexpected <${children[0].tag}> in <move>`);
    }
    const id = el.attrs.id;
    if (!id) throw new AgentError('invalid_edit', `line ${el.line}: <move> is missing id`);
    const parent = el.attrs.parent;
    if (parent !== undefined && parent.length === 0) {
        throw new AgentError('invalid_edit', `line ${el.line}: parent cannot be empty`);
    }
    return { type: 'move', id, parent, ...parsePositionAttrs(el) };
}

function parseRemoveEdit(el: XmlElement): RemoveEdit {
    checkAttrs(el, ['id']);
    if (!onlyWhitespaceOrElements(el.children)) {
        throw new AgentError('invalid_edit', `line ${el.line}: unexpected text in <remove>`);
    }
    const children = elements(el.children);
    if (children.length > 0) {
        throw new AgentError('invalid_edit', `line ${children[0].line}: unexpected <${children[0].tag}> in <remove>`);
    }
    const id = el.attrs.id;
    if (!id) throw new AgentError('invalid_edit', `line ${el.line}: <remove> is missing id`);
    return { type: 'remove', id };
}

export function parseEditXml(xml: string): EditPlan {
    let roots: XmlElement[];
    try {
        roots = parseXml(xml);
    } catch (error) {
        if (error instanceof DocumentXmlError) {
            throw new AgentError('invalid_edit', error.message);
        }
        throw error;
    }
    if (roots.length !== 1 || roots[0].tag !== 'edits') {
        throw new AgentError('invalid_edit', 'edit script must have a single <edits> root');
    }
    const root = roots[0];
    if (Object.keys(root.attrs).length > 0) {
        throw new AgentError('invalid_edit', `line ${root.line}: <edits> does not accept attributes`);
    }
    if (!onlyWhitespaceOrElements(root.children)) {
        throw new AgentError('invalid_edit', `line ${root.line}: unexpected text in <edits>`);
    }
    const operations: EditOperation[] = [];
    for (const child of elements(root.children)) {
        if (child.tag === 'cluster') operations.push(parseClusterEdit(child));
        else if (child.tag === 'replace') operations.push(parseReplaceEdit(child));
        else if (child.tag === 'insert') operations.push(parseInsertEdit(child, false));
        else if (child.tag === 'append') operations.push(parseInsertEdit(child, true));
        else if (child.tag === 'move') operations.push(parseMoveEdit(child));
        else if (child.tag === 'remove') operations.push(parseRemoveEdit(child));
        else throw new AgentError('invalid_edit', `line ${child.line}: unexpected <${child.tag}> in <edits>`);
    }
    if (operations.length === 0) {
        throw new AgentError('invalid_edit', '<edits> contains no operations');
    }
    return { operations };
}

function resolveCluster(doc: Doc, prefix: string): NodePointer {
    const pointer = findNodeByIdPrefix(doc, prefix);
    if (pointer === 'ambiguous') {
        throw new AgentError('ambiguous_cluster', `cluster id prefix ${prefix} is ambiguous`);
    }
    if (!pointer) {
        throw new AgentError('unknown_cluster', `cluster ${prefix} was not found`);
    }
    if (!isCluster(pointer.node)) {
        throw new AgentError('unknown_cluster', `${prefix} is not a cluster`);
    }
    return pointer;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

type MatchRange = { start: number; end: number };

function findLiteralMatches(text: string, needle: string, ignoreCase: boolean): MatchRange[] {
    const pattern = new RegExp(escapeRegExp(needle), ignoreCase ? 'gi' : 'g');
    const matches: MatchRange[] = [];
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        matches.push({ start: match.index, end: match.index + match[0].length });
    }
    return matches;
}

function commonMarks(block: PMNode, start: number, end: number): readonly Mark[] {
    let offset = 0;
    let common: readonly Mark[] | undefined;
    for (const child of block.children) {
        if (!child.isText) {
            offset += child.nodeSize;
            continue;
        }
        const childStart = offset;
        const childEnd = offset + child.nodeSize;
        offset = childEnd;
        if (childEnd <= start || childStart >= end) continue;
        if (!common) common = [...child.marks];
        else common = common.filter((mark) => child.marks.some((other) => other.eq(mark)));
    }
    return common ?? [];
}

function blockNodePosition(sidePos: number, sideNode: PMNode, blockIndex: number): number {
    let pos = sidePos + 1;
    for (let i = 0; i < blockIndex; i++) pos += sideNode.child(i).nodeSize;
    return pos;
}

function applyReplaceOperation(
    doc: Doc,
    tr: Transform,
    operation: ReplaceEdit,
): number {
    const scopedClusters = operation.scope.type === 'document'
        ? [...documentNodes(doc)].filter((p) => isCluster(p.node))
        : [resolveCluster(doc, operation.scope.id)];

    type PendingReplacement = {
        from: number;
        to: number;
        text: string;
        marks: readonly Mark[];
    };
    const pending: PendingReplacement[] = [];

    for (const pointer of scopedClusters) {
        const cluster = pointer.node as Cluster;
        const sideIndex = operation.side === 'source' ? 0 : 1;
        const sideNode = cluster.child(sideIndex);
        const sidePos = pointer.pos + 1 + (sideIndex === 1 ? cluster.child(0).nodeSize : 0);
        const blockCount = sideNode.childCount;
        if (operation.block !== undefined && operation.block >= blockCount) {
            throw new AgentError('invalid_edit', `block ${operation.block} is out of range for cluster ${cluster.attrs.id}`);
        }
        const blockIndices = operation.block !== undefined
            ? [operation.block]
            : [...Array(blockCount).keys()];

        for (const blockIndex of blockIndices) {
            const block = sideNode.child(blockIndex);
            if (!isBlock(block)) continue;
            const blockPos = blockNodePosition(sidePos, sideNode, blockIndex);
            const text = block.textContent;
            let matches = findLiteralMatches(text, operation.old, operation.ignoreCase ?? false);
            if (operation.occurrence !== undefined) {
                const selected = matches[operation.occurrence];
                matches = selected ? [selected] : [];
            }
            for (const match of matches) {
                pending.push({
                    from: blockPos + 1 + match.start,
                    to: blockPos + 1 + match.end,
                    text: operation.new,
                    marks: commonMarks(block, match.start, match.end),
                });
            }
        }
    }

    if (operation.expect !== undefined) {
        if (pending.length !== operation.expect) {
            throw new AgentError('invalid_edit',
                `expected ${operation.expect} replacements, found ${pending.length}`);
        }
    } else if (pending.length === 0) {
        throw new AgentError('no_matches', `no matches for "${operation.old}"`);
    }

    pending.sort((a, b) => b.from - a.from);
    for (const replacement of pending) {
        if (replacement.text.length === 0) {
            tr.delete(replacement.from, replacement.to);
        } else {
            tr.replaceWith(replacement.from, replacement.to,
                PaneSchema.text(replacement.text, replacement.marks));
        }
    }
    return pending.length;
}

type ParentLocation = { parent: Doc | Container; pos: number | null };

function resolveNode(doc: Doc, prefix: string): NodePointer {
    const pointer = findNodeByIdPrefix(doc, prefix);
    if (pointer === 'ambiguous') {
        throw new AgentError('ambiguous_cluster', `node id prefix ${prefix} is ambiguous`);
    }
    if (!pointer) throw new AgentError('unknown_cluster', `node ${prefix} was not found`);
    return pointer;
}

function resolveContainerParent(doc: Doc, parentId: string): ParentLocation {
    if (parentId === 'root' || parentId === 'document') return { parent: doc, pos: null };
    const pointer = resolveNode(doc, parentId);
    if (!isContainer(pointer.node)) {
        throw new AgentError('invalid_edit', `node ${parentId} is not a container`);
    }
    return { parent: pointer.node, pos: pointer.pos };
}

function resolveInsertParent(doc: Doc, parentId: string | undefined): ParentLocation {
    if (parentId === undefined) return { parent: doc, pos: null };
    return resolveContainerParent(doc, parentId);
}

function resolveMoveDestination(doc: Doc, parentId: string | undefined, node: NodePointer): ParentLocation {
    if (parentId === undefined) {
        if (isDoc(node.parent)) return { parent: doc, pos: null };
        const parentPointer = findNodeById(doc, node.parent.attrs.id as string);
        if (!parentPointer || !isContainer(parentPointer.node)) {
            throw new AgentError('invalid_edit', `could not resolve parent of node ${node.node.attrs.id}`);
        }
        return { parent: parentPointer.node, pos: parentPointer.pos };
    }
    const destination = resolveContainerParent(doc, parentId);
    if (isContainer(destination.parent)) {
        const destinationId = destination.parent.attrs.id as string;
        if (destinationId === node.node.attrs.id
            || destination.parent === node.node
            || (isContainer(node.node) && [...documentNodes(doc)]
                .filter((p) => p.node.attrs.id === destinationId)
                .some((p) => p.ancestors.some((a) => a.attrs.id === node.node.attrs.id)))) {
            throw new AgentError('invalid_edit', `cannot move node ${node.node.attrs.id} into itself or its descendant`);
        }
    }
    return destination;
}

function resolveInsertionIndex(
    doc: Doc,
    destination: ParentLocation,
    position: { index?: number, before?: string, after?: string },
): number {
    const { parent, pos } = destination;
    if (position.index !== undefined) {
        if (position.index < 0 || position.index > parent.childCount) {
            throw new AgentError('invalid_edit',
                `insert index ${position.index} is out of range for parent with ${parent.childCount} children`);
        }
        return position.index;
    }
    const anchorId = position.before ?? position.after;
    if (anchorId !== undefined) {
        const anchor = resolveNode(doc, anchorId);
        const childBase = pos === null ? 0 : pos + 1;
        const relative = anchor.pos - childBase;
        let offset = 0;
        for (let i = 0; i < parent.childCount; i++) {
            if (offset === relative) {
                return position.after !== undefined ? i + 1 : i;
            }
            offset += parent.child(i).nodeSize;
        }
        throw new AgentError('invalid_edit', `anchor node ${anchorId} is not a child of the destination parent`);
    }
    return parent.childCount;
}

function insertionPosition(destination: ParentLocation, index: number): number {
    let pos = destination.pos === null ? 0 : destination.pos + 1;
    for (let i = 0; i < index; i++) pos += destination.parent.child(i).nodeSize;
    return pos;
}

function applyInsertOperation(doc: Doc, tr: Transform, operation: InsertEdit): number {
    const destination = resolveInsertParent(doc, operation.parent);
    const index = resolveInsertionIndex(doc, destination, operation);
    tr.insert(insertionPosition(destination, index), Fragment.fromArray(operation.nodes));
    return operation.nodes.length;
}

function applyMoveOperation(doc: Doc, tr: Transform, operation: MoveEdit): number {
    const pointer = resolveNode(doc, operation.id);
    const destinationBefore = resolveMoveDestination(doc, operation.parent, pointer);
    const anchorId = operation.before ?? operation.after;
    if (anchorId !== undefined) {
        const anchor = resolveNode(doc, anchorId);
        if (anchor.node.attrs.id === pointer.node.attrs.id) {
            throw new AgentError('invalid_edit', `cannot move node ${operation.id} relative to itself`);
        }
    }

    const destinationParentId = isContainer(destinationBefore.parent)
        ? destinationBefore.parent.attrs.id as string
        : undefined;

    tr.delete(pointer.pos, pointer.pos + pointer.node.nodeSize);
    const nextDoc = tr.doc as Doc;
    let destinationAfter: ParentLocation;
    if (destinationParentId === undefined) {
        destinationAfter = { parent: nextDoc, pos: null };
    } else {
        const parentPointer = findNodeById(nextDoc, destinationParentId);
        if (!parentPointer || !isContainer(parentPointer.node)) {
            throw new AgentError('invalid_edit', `destination container ${destinationParentId} was not found`);
        }
        destinationAfter = { parent: parentPointer.node, pos: parentPointer.pos };
    }
    const index = resolveInsertionIndex(nextDoc, destinationAfter, operation);
    tr.insert(insertionPosition(destinationAfter, index), pointer.node);
    return 1;
}

function applyRemoveOperation(doc: Doc, tr: Transform, operation: RemoveEdit): number {
    const pointer = resolveNode(doc, operation.id);
    tr.delete(pointer.pos, pointer.pos + pointer.node.nodeSize);
    return 1;
}

export function buildEditTransform(doc: Doc, plan: EditPlan): EditResult {
    const tr = new Transform(doc);
    let clusterEdits = 0;
    let replacements = 0;
    let insertions = 0;
    let moves = 0;
    let removals = 0;
    const generatedIds: GeneratedId[] = [];

    for (const operation of plan.operations) {
        if (operation.type === 'cluster') {
            const pointer = resolveCluster(tr.doc as Doc, operation.id);
            const cluster = pointer.node as Cluster;
            const source = operation.source ?? cluster.child(0).children as Block[];
            const target = operation.target ?? cluster.child(1).children as Block[];
            const kind = operation.kind ?? cluster.attrs.kind;
            const replacement = makeCluster(source, target, kind, cluster.attrs.id);
            tr.replaceWith(pointer.pos, pointer.pos + cluster.nodeSize, replacement);
            clusterEdits++;
        } else if (operation.type === 'replace') {
            replacements += applyReplaceOperation(tr.doc as Doc, tr, operation);
        } else if (operation.type === 'insert') {
            insertions += applyInsertOperation(tr.doc as Doc, tr, operation);
            generatedIds.push(...operation.generatedIds);
        } else if (operation.type === 'move') {
            moves += applyMoveOperation(tr.doc as Doc, tr, operation);
        } else {
            removals += applyRemoveOperation(tr.doc as Doc, tr, operation);
        }
    }

    if (tr.steps.length === 0) {
        throw new AgentError('invalid_edit', 'edit script produced no changes');
    }
    const errors = validateDocument(tr.doc as Doc);
    if (errors.length > 0) {
        throw new AgentError('invalid_edit',
            errors.map((e) => `${e.code}: ${e.message}`).join('; '));
    }
    return { transform: tr, clusterEdits, replacements, insertions, moves, removals, generatedIds };
}
