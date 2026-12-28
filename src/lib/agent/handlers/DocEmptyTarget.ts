import type { Commit } from "../../Backend.ts";
import { documentNodes, isCluster, type Cluster, type Doc, type Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { parseNonNegative, renderClustersXml, requireContext, validateLimit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const docEmptyTargetHandler: AgentHandler<Extract<AgentRequest, { method: 'docEmptyTarget' }>['params']> = {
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
        const matches = [...documentNodes(doc)]
            .filter((p) => isCluster(p.node)
                && (p.node as Cluster).child(1).textContent.trim().length === 0)
            .map((p) => p.node as Cluster);
        const offset = parseNonNegative(params.offset);
        const limit = validateLimit(params.limit);
        const selected = matches.slice(offset, offset + limit);
        const attrs: Record<string, string> = {
            commit,
            total: String(matches.length),
            offset: String(offset),
            limit: String(limit),
        };
        if (params.commit) attrs['view-commit'] = params.commit;
        return { ok: true, commit, output: renderClustersXml(selected, attrs) };
    },
};
