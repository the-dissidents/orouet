import type { Commit } from "../../Backend.ts";
import { serializeDocumentXml } from "../../DocumentXml.ts";
import type { Doc, Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext, serializeCommit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const historyShowHandler: AgentHandler<Extract<AgentRequest, { method: 'historyShow' }>['params']> = {
    doc: `## \`history show\`

\`orouet-cli history show COMMIT [--doc]\` shows commit metadata and optionally the document at that commit.
\`orouet-cli doc get --commit 40\` reads a historical document without moving current commit.`,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        let commitRecord: Commit;
        try {
            commitRecord = await context.versionControl.get(params.commit as Id<Commit>);
        } catch (error) {
            throw new AgentError('unknown_commit',
                `commit ${params.commit} was not found: ${error instanceof Error ? error.message : String(error)}`);
        }
        const current = String(context.currentCommitId);
        const parts = [serializeCommit(commitRecord, String(commitRecord.id) === current)];
        if (params.includeDoc) {
            let doc: Doc;
            try {
                doc = params.commit === current
                    ? context.content
                    : await context.getDocAtCommit(params.commit as Id<Commit>);
            } catch (error) {
                throw new AgentError('unknown_commit',
                    `could not read document at commit ${params.commit}: ${error instanceof Error ? error.message : String(error)}`);
            }
            parts.push(serializeDocumentXml(doc, {
                tag: 'document',
                attrs: { commit: current, 'view-commit': params.commit },
                includeIndices: true,
            }));
        }
        return { ok: true, commit: current, output: parts.join('\n') };
    },
};
