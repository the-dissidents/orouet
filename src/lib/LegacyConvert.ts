import { id, isCluster, isContainer, makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, type Block, type BlockNode, type Cluster, type ClusterKind, type Container, type Doc } from "./Schema";
import type { Block as LegacyBlock, Cluster as LegacyCluster, Doc as LegacyDoc } from "./legacy/Schema";

export type LegacyConversionResult = {
    doc: Doc;
    warnings: string[];
};

function convertBlock(block: LegacyBlock): Block {
    return PaneSchema.nodeFromJSON(block.toJSON()) as Block;
}

function convertBlocks(cluster: LegacyCluster): Block[] {
    return cluster.children.map((block) => convertBlock(block));
}

export function convertLegacyDocument(source: LegacyDoc, target: LegacyDoc): LegacyConversionResult {
    const warnings: string[] = [];
    const targetsById = new Map<string, LegacyCluster>();
    const seenSource = new Set<string>();

    for (const child of target.children) {
        targetsById.set(child.attrs.id, child);
    }

    const children: Cluster[] = [];
    for (const sourceCluster of source.children) {
        const clusterId = sourceCluster.attrs.id;
        if (seenSource.has(clusterId)) {
            warnings.push(`duplicate legacy cluster id ${clusterId}; keeping the first`);
            continue;
        }
        seenSource.add(clusterId);

        const sourceBlocks = convertBlocks(sourceCluster);
        const targetCluster = targetsById.get(clusterId);
        let targetBlocks: Block[];
        if (targetCluster) {
            targetBlocks = convertBlocks(targetCluster);
        } else {
            warnings.push(`missing target cluster ${clusterId}; using an empty block`);
            targetBlocks = [makeBlock()];
        }

        const kind = sourceCluster.attrs.kind as ClusterKind;
        children.push(makeCluster(
            sourceBlocks.length > 0 ? sourceBlocks : [makeBlock()],
            targetBlocks.length > 0 ? targetBlocks : [makeBlock()],
            kind,
            clusterId as Cluster['attrs']['id'],
        ));
    }

    for (const targetCluster of target.children) {
        if (!seenSource.has(targetCluster.attrs.id)) {
            warnings.push(`dropping target-only cluster ${targetCluster.attrs.id}`);
        }
    }

    return { doc: makeDoc(children), warnings };
}


export type LegacyTreeNormalization = {
    doc: Doc;
    warnings: string[];
};

/** Upgrade legacy flat structures that map cleanly onto the unified tree. */
export function normalizeLegacyTree(doc: Doc): LegacyTreeNormalization {
    const warnings: string[] = [];

    const normalizeNode = (node: BlockNode): BlockNode => {
        if (isCluster(node)) {
            if (node.attrs.kind !== 'blockquote') return node;
            const inner = makeCluster(
                node.child(0).children as Block[],
                node.child(1).children as Block[],
                'text',
                node.attrs.id,
            );
            warnings.push(`wrapped legacy blockquote cluster ${node.attrs.id} in a blockquote container`);
            return makeContainer('blockquote', [inner], id<Container>());
        }
        if (!isContainer(node)) return node;
        return makeContainer(
            node.attrs.type,
            node.children.map((child) => normalizeNode(child as BlockNode)),
            node.attrs.id,
        );
    };

    return {
        doc: makeDoc(doc.children.map((child) => normalizeNode(child as BlockNode))),
        warnings,
    };
}
