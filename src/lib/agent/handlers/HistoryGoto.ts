import type { Commit } from "../../Backend.ts";
import { escapeXmlAttr } from "../../DocumentXml.ts";
import type { Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const historyGotoHandler: AgentHandler<Extract<AgentRequest, { method: 'historyGoto' }>['params']> = {
    doc: `## \`history goto\`

\`orouet-cli history goto --base 42 40\` moves the current commit pointer to 40.
The live editor updates and no new commit is created. The next edit creates a commit whose
parent is 40. Requires \`--base\` and rejects with \`stale_base\` if the document changed.`,
    serialize: true,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        try {
            await context.versionControl.get(params.commit as Id<Commit>);
        } catch (error) {
            throw new AgentError('unknown_commit',
                `commit ${params.commit} was not found: ${error instanceof Error ? error.message : String(error)}`);
        }
        await context.checkoutCommit(params.commit as Id<Commit>, params.base as Id<Commit>);
        return {
            ok: true,
            commit: params.commit,
            output: `<checkout commit="${escapeXmlAttr(params.commit)}" base="${escapeXmlAttr(params.base)}"/>`,
        };
    },
};
