import { makeBlock, makeCluster, makeDoc, PaneSchema, type Block, type Cluster, type ClusterKind, type Doc } from "./Schema";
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
