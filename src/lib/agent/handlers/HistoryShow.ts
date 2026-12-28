import type { Commit } from "../../Backend.ts";
import { serializeDocumentXml } from "../../DocumentXml.ts";
import type { Doc, Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext, serializeCommit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const historyShowHandler: AgentHandler<Extract<AgentRequest, { method: 'historyShow' }>['params']> = {
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        let commit: Commit;
        try {
            commit = await context.versionControl.get(params.revision as Id<Commit>);
        } catch (error) {
            throw new AgentError('unknown_revision',
                `revision ${params.revision} was not found: ${error instanceof Error ? error.message : String(error)}`);
        }
        const current = String(context.currentCommitId);
        const parts = [serializeCommit(commit, String(commit.id) === current)];
        if (params.includeDoc) {
            let doc: Doc;
            try {
                doc = params.revision === current
                    ? context.content
                    : await context.getDocAtCommit(params.revision as Id<Commit>);
            } catch (error) {
                throw new AgentError('unknown_revision',
                    `could not read document at revision ${params.revision}: ${error instanceof Error ? error.message : String(error)}`);
            }
            parts.push(serializeDocumentXml(doc, {
                tag: 'document',
                attrs: { revision: current, 'view-revision': params.revision },
            }));
        }
        return { ok: true, revision: current, output: parts.join('\n') };
    },
};
