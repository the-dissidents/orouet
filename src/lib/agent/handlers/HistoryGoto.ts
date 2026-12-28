import type { Commit } from "../../Backend.ts";
import { escapeXmlAttr } from "../../DocumentXml.ts";
import type { Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const historyGotoHandler: AgentHandler<Extract<AgentRequest, { method: 'historyGoto' }>['params']> = {
    serialize: true,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        try {
            await context.versionControl.get(params.revision as Id<Commit>);
        } catch (error) {
            throw new AgentError('unknown_revision',
                `revision ${params.revision} was not found: ${error instanceof Error ? error.message : String(error)}`);
        }
        await context.checkoutRevision(params.revision as Id<Commit>, params.base as Id<Commit>);
        return {
            ok: true,
            revision: params.revision,
            output: `<checkout revision="${escapeXmlAttr(params.revision)}" base="${escapeXmlAttr(params.base)}"/>`,
        };
    },
};
