import type { TypedNode } from "./details/TypedNode";
import { Fragment, Mark, Node, Schema } from "prosemirror-model";
import type { Fragment as PMFragment } from "prosemirror-model";
import * as z from "zod/v4-mini";

export type IdBaseType = string;
export type Id<T> = IdBaseType & { __brand: 'id', __for: T };

export function Id<T>() {
    return z.custom<Id<T>>((x) => typeof x === 'string');
}

export const ClusterKindCategories = {
    heading: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    common: ['text', 'blockquote', 'poetry'],
    theaterInterview: ['speaker', 'stage-direction']
} as const;

export const ClusterKinds = Object.values(ClusterKindCategories).flat();
export type ClusterKind = (typeof ClusterKindCategories)[keyof typeof ClusterKindCategories][number];

export const ClusterKind = {
    categoryOf(kind: ClusterKind) {
        return Object.entries(ClusterKindCategories)
            .find(([_, kinds]) => kinds.includes(kind as never))![0];
    },
    category(category: keyof typeof ClusterKindCategories) {
        return ClusterKindCategories[category];
    },
};

export const ContainerTypes = [
    'section', 'blockquote', 'dialogue', 'list', 'list_item', 'notes', 'note_item',
] as const;
export type ContainerType = (typeof ContainerTypes)[number];

export const ContainerType = {
    all: ContainerTypes,
    is(value: unknown): value is ContainerType {
        return typeof value === 'string' && (ContainerTypes as readonly string[]).includes(value);
    },
};

export const LeafTypes = ClusterKinds;
export type LeafType = ClusterKind;

export const Sides = ['source', 'target'] as const;
export type Side = (typeof Sides)[number];

export type Block = TypedNode<Node, {}>;
export type SideNode = TypedNode<Node, {}>;
export type Cluster = TypedNode<Node, { id: Id<Cluster>, kind: ClusterKind }>;
export type Container = TypedNode<Node, { id: Id<Container>, type: ContainerType }>;
export type Doc = TypedNode<Node, { __doc: true }>;
export type BlockNode = Cluster | Container;

export const PaneSchema = new Schema({
    nodes: {
        text: {
            code: true,
            inline: true,
        },
        block: {
            code: true,
            content: "text*",
            marks: "_",
            attrs: {},
            group: "block",
            toDOM: () => ['p', 0],
        },
        source: {
            content: "block+",
            attrs: {},
            group: "side",
            isolating: true,
            defining: true,
            toDOM: () => ['div', { 'data-side': 'source' }, 0],
        },
        target: {
            content: "block+",
            attrs: {},
            group: "side",
            isolating: true,
            defining: true,
            toDOM: () => ['div', { 'data-side': 'target' }, 0],
        },
        cluster: {
            content: "source target",
            attrs: {
                id: { default: 'dummy', validate: (x) => typeof x == 'string' },
                kind: { default: 'text', validate: (x) => (ClusterKinds as readonly string[]).includes(x) },
            },
            group: "block",
            defining: true,
            toDOM: (node) => ['div', {
                'data-cluster': '',
                'data-kind': node.attrs.kind,
                'data-id': node.attrs.id,
            }, 0],
        },
        container: {
            content: "(container | cluster)*",
            attrs: {
                id: { default: 'dummy', validate: (x) => typeof x == 'string' },
                type: { default: 'section', validate: (x) => ContainerType.is(x) },
            },
            group: "block",
            defining: true,
            toDOM: (node) => ['div', {
                'data-container': '',
                'data-type': node.attrs.type,
                'data-id': node.attrs.id,
            }, 0],
        },
        doc: {
            content: "(container | cluster)*",
            whitespace: "pre",
        },
    },
    marks: {
        emphasis: {
            toDOM: () => ['em', 0],
        },
        keyword: {
            toDOM: () => ['strong', 0],
        },
    },
});

export function isBlock(x: Node): x is Block {
    return x.type === PaneSchema.nodes.block;
}

export function isCluster(x: Node): x is Cluster {
    return x.type === PaneSchema.nodes.cluster;
}

export function isContainer(x: Node): x is Container {
    return x.type === PaneSchema.nodes.container;
}

export function isDoc(x: Node): x is Doc {
    return x.type === PaneSchema.nodes.doc;
}

export const Doc = z.codec(z.unknown(), z.custom<Doc>(), {
    decode: (value, ctx) => {
        try {
            const node = Node.fromJSON(PaneSchema, value);
            if (isDoc(node)) return node;
            ctx.issues.push({
                code: 'invalid_format',
                format: 'ProseMirror Doc',
                input: '...',
            });
        } catch (error) {
            ctx.issues.push({
                code: 'invalid_format',
                format: 'ProseMirror Doc',
                input: '...',
                message: error instanceof Error ? error.message : String(error),
            });
        }
        return z.NEVER;
    },
    encode: (node) => node.toJSON(),
});

export function isSide(x: Node): x is SideNode {
    return x.type === PaneSchema.nodes.source || x.type === PaneSchema.nodes.target;
}

export function id<T>(base: IdBaseType = crypto.randomUUID()) {
    return base as Id<T>;
}

export function makeBlock(content: PMFragment | Node | readonly Node[] = Fragment.empty) {
    return PaneSchema.nodes.block.createChecked({}, content as never) as Block;
}

export function makeSource(content: PMFragment | Node | readonly Node[]) {
    return PaneSchema.nodes.source.createChecked({}, content as never) as SideNode;
}

export function makeTarget(content: PMFragment | Node | readonly Node[]) {
    return PaneSchema.nodes.target.createChecked({}, content as never) as SideNode;
}

export function makeCluster(
    source: readonly Block[],
    target: readonly Block[],
    kind: ClusterKind,
    _id = id<Cluster>(),
) {
    return PaneSchema.nodes.cluster.createChecked(
        { kind, id: _id },
        [makeSource(source), makeTarget(target)],
    ) as Cluster;
}

export function makeContainer(
    type: ContainerType,
    children: readonly BlockNode[] = [],
    _id = id<Container>(),
) {
    return PaneSchema.nodes.container.createChecked({ type, id: _id }, children as never) as Container;
}

export function makeDoc(content: readonly BlockNode[] = []) {
    return PaneSchema.nodes.doc.createChecked({}, content as never) as Doc;
}

export type NodePointer = {
    node: BlockNode;
    /** Position before the node in the whole document. */
    pos: number;
    parent: Doc | Container;
    index: number;
    /** IDs of ancestor containers, outermost first. */
    ancestors: readonly Container[];
};

export function* documentNodes(doc: Doc): Generator<NodePointer> {
    function* walk(parent: Doc | Container, start: number, ancestors: readonly Container[]): Generator<NodePointer> {
        for (let i = 0; i < parent.childCount; i++) {
            const child = parent.child(i) as BlockNode;
            const pos = start + offsetAt(parent, i);
            yield { node: child, pos, parent, index: i, ancestors };
            if (isContainer(child)) {
                yield* walk(child, pos + 1, [...ancestors, child]);
            }
        }
    }
    yield* walk(doc, 0, []);
}

function offsetAt(parent: Doc | Container, index: number): number {
    let offset = 0;
    for (let i = 0; i < index; i++) offset += parent.child(i).nodeSize;
    return offset;
}

export function findNodeById(doc: Doc, nodeId: IdBaseType): NodePointer | null {
    for (const pointer of documentNodes(doc)) {
        if (pointer.node.attrs.id === nodeId) return pointer;
    }
    return null;
}

export function findNodeByIdPrefix(
    doc: Doc,
    prefix: IdBaseType,
): NodePointer | null | 'ambiguous' {
    let result: NodePointer | null = null;
    for (const pointer of documentNodes(doc)) {
        if (!pointer.node.attrs.id.startsWith(prefix)) continue;
        if (result !== null) return 'ambiguous';
        result = pointer;
    }
    return result;
}

export function canContain(parent: Doc | Container, child: BlockNode): boolean {
    if (isContainer(child) && child.attrs.type === 'list_item') {
        return isContainer(parent) && parent.attrs.type === 'list';
    }
    if (isContainer(child) && child.attrs.type === 'note_item') {
        return isContainer(parent) && parent.attrs.type === 'notes';
    }
    if (isDoc(parent)) return true;
    if (!isContainer(parent)) return false;
    if (parent.attrs.type === 'list' || parent.attrs.type === 'notes') return false;
    return true;
}

export function enclosingCluster(doc: Doc, pos: number): Cluster | null {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (isCluster(node)) return node;
    }
    return null;
}

export function enclosingSide(doc: Doc, pos: number): Side | null {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (node.type === PaneSchema.nodes.source) return 'source';
        if (node.type === PaneSchema.nodes.target) return 'target';
    }
    return null;
}

export function containerAncestorCount(doc: Doc, pos: number): number {
    const $pos = doc.resolve(Math.min(pos + 1, doc.content.size));
    let count = 0;
    for (let depth = 1; depth <= $pos.depth; depth++) {
        if (isContainer($pos.node(depth))) count++;
    }
    return count;
}

export type StructureError = {
    code: 'duplicate-id'
        | 'missing-id'
        | 'invalid-container-type'
        | 'invalid-cluster-kind'
        | 'invalid-containment';
    path: readonly number[];
    nodeId?: string;
    message: string;
};

export function validateDocument(doc: Doc): StructureError[] {
    const errors: StructureError[] = [];
    if (!isDoc(doc)) {
        errors.push({
            code: 'invalid-containment',
            path: [],
            message: 'top node is not a document',
        });
        return errors;
    }

    const seen = new Set<string>();
    const visit = (parent: Doc | Container, path: readonly number[]) => {
        for (let i = 0; i < parent.childCount; i++) {
            const child = parent.child(i);
            const childPath = [...path, i];
            if (!isCluster(child) && !isContainer(child)) {
                errors.push({
                    code: 'invalid-containment',
                    path: childPath,
                    message: `unexpected ${child.type.name} node`,
                });
                continue;
            }

            const nodeId = child.attrs.id as string | undefined;
            if (!nodeId) {
                errors.push({
                    code: 'missing-id',
                    path: childPath,
                    message: `${child.type.name} node has no id`,
                });
            } else if (seen.has(nodeId)) {
                errors.push({
                    code: 'duplicate-id',
                    path: childPath,
                    nodeId,
                    message: `duplicate node id ${nodeId}`,
                });
            } else {
                seen.add(nodeId);
            }

            if (isContainer(child)) {
                if (!ContainerType.is(child.attrs.type)) {
                    errors.push({
                        code: 'invalid-container-type',
                        path: childPath,
                        nodeId,
                        message: `invalid container type ${String(child.attrs.type)}`,
                    });
                }
            } else if (!(ClusterKinds as readonly string[]).includes(child.attrs.kind)) {
                errors.push({
                    code: 'invalid-cluster-kind',
                    path: childPath,
                    nodeId,
                    message: `invalid cluster kind ${String(child.attrs.kind)}`,
                });
            }

            if (!canContain(parent, child)) {
                errors.push({
                    code: 'invalid-containment',
                    path: childPath,
                    nodeId,
                    message: `${describeNode(child)} cannot appear in ${describeNode(parent)}`,
                });
            }

            if (isContainer(child)) visit(child, childPath);
        }
    };

    visit(doc, []);
    return errors;
}

function describeNode(node: Doc | Container | BlockNode): string {
    if (isDoc(node)) return 'document';
    if (isContainer(node)) return `container(${node.attrs.type})`;
    return `cluster(${node.attrs.kind})`;
}

export type Placement = {
    parent: Doc | Container;
    parentPos: number | null;
    index: number;
};

export function placementAtPos(doc: Doc, pos: number): Placement | null {
    const $pos = doc.resolve(pos);
    if ($pos.depth === 0) {
        return { parent: doc, parentPos: null, index: $pos.index() };
    }
    const parent = $pos.node(1);
    if (!isContainer(parent) && !isDoc(parent)) return null;
    return {
        parent,
        parentPos: isDoc(parent) ? null : $pos.before(1),
        index: $pos.index(1),
    };
}

export { Fragment, Mark };
export type { PMFragment };
