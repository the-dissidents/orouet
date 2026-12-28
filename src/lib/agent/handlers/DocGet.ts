import { Fragment } from "prosemirror-model";
import type { Commit } from "../../Backend.ts";
import { serializeDocumentXml } from "../../DocumentXml.ts";
import { documentNodes, findNodeByIdPrefix, isCluster, type Cluster, type Doc, type Id, type BlockNode } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { parseNonNegative, requireContext, validateLimit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

function filterDocument(doc: Doc, selectedClusterIds: Set<string>): Doc {
    const filterNode = (node: BlockNode): BlockNode | null => {
        if (isCluster(node)) {
            return selectedClusterIds.has(node.attrs.id) ? node : null;
        }
        const children = node.children
            .map((child) => filterNode(child as BlockNode))
            .filter((child): child is BlockNode => child !== null);
        if (children.length === 0) return null;
        return node.copy(Fragment.from(children as never)) as BlockNode;
    };
    const children = doc.children
        .map((child) => filterNode(child as BlockNode))
        .filter((child): child is BlockNode => child !== null);
    return doc.copy(Fragment.from(children as never)) as Doc;
}

export const docGetHandler: AgentHandler<Extract<AgentRequest, { method: 'docGet' }>['params']> = {
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        let doc: Doc = context.content;
        const attrs: Record<string, string> = {
            revision: String(context.currentCommitId),
        };
        if (params.revision) {
            try {
                doc = await context.getDocAtCommit(params.revision as Id<Commit>);
            } catch (error) {
                throw new AgentError('unknown_revision',
                    `could not read revision ${params.revision}: ${error instanceof Error ? error.message : String(error)}`);
            }
            attrs['view-revision'] = params.revision;
        }

        const allClusters = [...documentNodes(doc)].filter((p) => isCluster(p.node));
        let selected = allClusters;
        if (params.ids && params.ids.length > 0) {
            const wanted = new Set<string>();
            for (const value of params.ids) {
                const pointer = findNodeByIdPrefix(doc, value);
                if (pointer === 'ambiguous') {
                    throw new AgentError('ambiguous_cluster', `cluster id prefix ${value} is ambiguous`);
                }
                if (!pointer || !isCluster(pointer.node)) {
                    throw new AgentError('unknown_cluster', `cluster ${value} was not found`);
                }
                wanted.add(pointer.node.attrs.id as string);
            }
            selected = selected.filter((p) => wanted.has(p.node.attrs.id as string));
        }
        if (params.emptyTarget) {
            selected = selected.filter((p) => {
                const cluster = p.node as Cluster;
                return cluster.child(1).textContent.trim().length === 0;
            });
        }
        const offset = parseNonNegative(params.offset);
        const limit = validateLimit(params.limit);
        selected = selected.slice(offset, offset + limit);

        const selectedIds = new Set(selected.map((p) => p.node.attrs.id as string));
        const filtered = filterDocument(doc, selectedIds);
        attrs.clusters = String(selected.length);
        attrs.total = String(allClusters.length);
        attrs.offset = String(offset);
        attrs.limit = String(limit);
        return {
            ok: true,
            revision: String(context.currentCommitId),
            output: serializeDocumentXml(filtered, { tag: 'document', attrs }),
        };
    },
};
