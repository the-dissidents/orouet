import type { Commit } from "../../Backend.ts";
import type { BoundaryCondition } from "../../Boundary.ts";
import { escapeXmlAttr } from "../../DocumentXml.ts";
import type { Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext, serializeCommit, validateLimit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const historyLogHandler: AgentHandler<Extract<AgentRequest, { method: 'historyLog' }>['params']> = {
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        const limit = Math.min(validateLimit(params.limit), 200);
        let commits: Commit[];
        let hasOlder: boolean;
        if (params.raw) {
            let start: string | undefined;
            if (params.before) {
                const n = Number(params.before);
                if (!Number.isInteger(n) || n <= 0) {
                    throw new AgentError('invalid_request', `invalid before revision ${params.before}`);
                }
                start = String(n - 1);
            }
            const list: Commit[] = [];
            for await (const commit of context.versionControl.history({
                from: start as Id<Commit> | undefined,
                direction: 'backward',
                limit: limit + 1,
            })) {
                list.push(commit);
            }
            hasOlder = list.length > limit;
            commits = list.slice(0, limit);
        } else {
            const condition: BoundaryCondition = {
                delay: 500,
                fileSaved: true,
                focusedClusterChange: true,
            };
            const before = params.before ? params.before as Id<Commit> : null;
            const window = await context.versionControl.windowForGraph(
                condition, limit + 1, [context.currentCommitId], before);
            const mapped = [...window.sortedCommits]
                .reverse()
                .map((cid) => window.get(cid))
                .filter((c): c is Commit => !!c);
            hasOlder = window.hasOlder || mapped.length > limit;
            commits = mapped.slice(0, limit);
        }
        const current = String(context.currentCommitId);
        const lines = commits.map((commit) =>
            '  ' + serializeCommit(commit, String(commit.id) === current));
        return {
            ok: true,
            revision: current,
            output: [
                `<history revision="${escapeXmlAttr(current)}" has-older="${hasOlder ? 'true' : 'false'}" raw="${params.raw ? 'true' : 'false'}">`,
                ...lines,
                '</history>',
            ].join('\n'),
        };
    },
};
