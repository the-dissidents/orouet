import { escapeXmlAttr } from "../../DocumentXml.ts";
import { buildEditTransform, parseEditXml } from "../Edits.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const editHandler: AgentHandler<Extract<AgentRequest, { method: 'edit' }>['params']> = {
    serialize: true,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        if (context.currentCommitId !== params.base) {
            throw new AgentError('stale_base',
                `base ${params.base} is not current revision ${context.currentCommitId}`);
        }
        const plan = parseEditXml(params.xml);
        const result = buildEditTransform(context.content, plan);
        if (params.dryRun) {
            return {
                ok: true,
                revision: String(context.currentCommitId),
                output: `<edit-result revision="${escapeXmlAttr(String(context.currentCommitId))}" dry-run="true" cluster-edits="${result.clusterEdits}" replacements="${result.replacements}"/>`,
            };
        }
        if (context.currentCommitId !== params.base) {
            throw new AgentError('stale_base',
                `base ${params.base} is not current revision ${context.currentCommitId}`);
        }
        context.addTransform(result.transform, { label: params.label ?? 'agent' });
        const revision = String(context.currentCommitId);
        return {
            ok: true,
            revision,
            output: `<edit-result revision="${escapeXmlAttr(revision)}" cluster-edits="${result.clusterEdits}" replacements="${result.replacements}"/>`,
        };
    },
};
