import { ClusterKinds, id, makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, type Block, type BlockNode, type Cluster, type ClusterKind, type Container, type Doc } from "./Schema";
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

    const children: BlockNode[] = [];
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

        const sourceNodes = sourceBlocks.length > 0 ? sourceBlocks : [makeBlock()];
        const targetNodes = targetBlocks.length > 0 ? targetBlocks : [makeBlock()];
        const legacyKind = sourceCluster.attrs.kind as string;

        if (legacyKind === 'blockquote') {
            warnings.push(`converted legacy blockquote cluster ${clusterId} into a blockquote container`);
            const inner = makeCluster(
                sourceNodes,
                targetNodes,
                'text',
                clusterId as Cluster['attrs']['id'],
            );
            children.push(makeContainer('blockquote', [inner], id<Container>()));
            continue;
        }

        const kind = (ClusterKinds as readonly string[]).includes(legacyKind)
            ? legacyKind as ClusterKind
            : 'text';
        if (kind !== legacyKind) {
            warnings.push(`unknown legacy cluster kind ${legacyKind}; using text`);
        }
        children.push(makeCluster(
            sourceNodes,
            targetNodes,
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
