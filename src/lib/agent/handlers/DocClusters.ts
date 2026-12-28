import type { Commit } from "../../Backend.ts";
import { documentNodes, isCluster, type Cluster, type Doc, type Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { renderClustersXml, requireContext, resolvePointer } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const docClustersHandler: AgentHandler<Extract<AgentRequest, { method: 'docClusters' }>['params']> = {
    doc: `## \`doc clusters\`

Reads one or more clusters directly; offset/limit do not apply here.
- \`--id ID\` repeatable cluster ID/prefix selectors (required)
- \`--commit COMMIT\` optional historical document

Output root is \`<clusters commit="..." total="N">\` containing \`<cluster>\` elements in
document order.`,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        let doc: Doc = context.content;
        const commit = String(context.currentCommitId);
        if (params.commit) {
            try {
                doc = await context.getDocAtCommit(params.commit as Id<Commit>);
            } catch (error) {
                throw new AgentError('unknown_commit',
                    `could not read commit ${params.commit}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        if (params.ids.length === 0) {
            throw new AgentError('invalid_request', 'provide at least one --id');
        }

        const wanted = new Set<string>();
        for (const value of params.ids) {
            const pointer = resolvePointer(doc, value);
            if (!isCluster(pointer.node)) {
                throw new AgentError('invalid_request',
                    `id ${value} is a container; use \`doc get --id ${value}\``);
            }
            wanted.add(pointer.node.attrs.id as string);
        }
        const selected = [...documentNodes(doc)]
            .filter((p) => isCluster(p.node) && wanted.has(p.node.attrs.id as string))
            .map((p) => p.node as Cluster);

        const attrs: Record<string, string> = {
            commit,
            total: String(selected.length),
        };
        if (params.commit) attrs['view-commit'] = params.commit;
        return { ok: true, commit, output: renderClustersXml(selected, attrs) };
    },
};
