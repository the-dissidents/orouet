import type { Commit } from "../../Backend.ts";
import { escapeXmlAttr, escapeXmlText, serializeNodeXml } from "../../DocumentXml.ts";
import { documentNodes, isCluster, type Cluster, type Doc, type Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const historyDiffHandler: AgentHandler<Extract<AgentRequest, { method: 'historyDiff' }>['params']> = {
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        const current = String(context.currentCommitId);
        const toId = params.to ?? current;
        let fromId = params.from;
        if (!fromId) {
            let commit: Commit;
            try {
                commit = await context.versionControl.get(toId as Id<Commit>);
            } catch (error) {
                throw new AgentError('unknown_revision',
                    `revision ${toId} was not found: ${error instanceof Error ? error.message : String(error)}`);
            }
            if (commit.type !== 'delta') {
                throw new AgentError('invalid_request',
                    `revision ${toId} has no parent; specify from explicitly`);
            }
            fromId = String(commit.parent);
        }
        let docFrom: Doc;
        let docTo: Doc;
        try {
            docFrom = fromId === current
                ? context.content
                : await context.getDocAtCommit(fromId as Id<Commit>);
            docTo = toId === current
                ? context.content
                : await context.getDocAtCommit(toId as Id<Commit>);
        } catch (error) {
            throw new AgentError('unknown_revision',
                `could not read revisions ${fromId}..${toId}: ${error instanceof Error ? error.message : String(error)}`);
        }

        const fromMap = new Map<string, Cluster>();
        const toMap = new Map<string, Cluster>();
        for (const pointer of documentNodes(docFrom)) {
            if (isCluster(pointer.node)) fromMap.set(pointer.node.attrs.id as string, pointer.node);
        }
        for (const pointer of documentNodes(docTo)) {
            if (isCluster(pointer.node)) toMap.set(pointer.node.attrs.id as string, pointer.node);
        }
        const ordered = [
            ...[...toMap.keys()],
            ...[...fromMap.keys()].filter((id) => !toMap.has(id)),
        ];
        const lines: string[] = [];
        for (const id of ordered) {
            const oldCluster = fromMap.get(id);
            const newCluster = toMap.get(id);
            if (oldCluster && newCluster && oldCluster.eq(newCluster)) continue;
            const change = !oldCluster ? 'added' : !newCluster ? 'removed' : 'modified';
            lines.push(`  <changed cluster="${escapeXmlAttr(id)}" change="${change}">`);
            if (oldCluster) lines.push(`    <old>${escapeXmlText(serializeNodeXml(oldCluster, 0))}</old>`);
            if (newCluster) lines.push(`    <new>${escapeXmlText(serializeNodeXml(newCluster, 0))}</new>`);
            lines.push('  </changed>');
        }
        return {
            ok: true,
            revision: current,
            output: [
                `<diff from="${escapeXmlAttr(fromId)}" to="${escapeXmlAttr(toId)}" revision="${escapeXmlAttr(current)}">`,
                ...lines,
                '</diff>',
            ].join('\n'),
        };
    },
};
