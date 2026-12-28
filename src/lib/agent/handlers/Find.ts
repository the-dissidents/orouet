import { escapeXmlAttr, escapeXmlText } from "../../DocumentXml.ts";
import { documentNodes, isCluster, type Cluster } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { escapeRegExp, parseNonNegative, requireContext, validateLimit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const findHandler: AgentHandler<Extract<AgentRequest, { method: 'find' }>['params']> = {
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        const pattern = params.pattern;
        if (!pattern) throw new AgentError('invalid_request', 'search pattern cannot be empty');
        const sideParam = params.side ?? 'both';
        if (sideParam !== 'source' && sideParam !== 'target' && sideParam !== 'both') {
            throw new AgentError('invalid_request', 'side must be source, target, or both');
        }
        const sides: ('source' | 'target')[] = sideParam === 'both' ? ['source', 'target'] : [sideParam];
        const regexSource = params.regex ? pattern : escapeRegExp(pattern);
        const flags = params.ignoreCase ? 'gi' : 'g';
        try {
            new RegExp(regexSource, flags);
        } catch (error) {
            throw new AgentError('invalid_request', `invalid search pattern: ${error instanceof Error ? error.message : String(error)}`);
        }

        type FoundMatch = {
            cluster: string;
            side: 'source' | 'target';
            block: number;
            occurrence: number;
            before: string;
            hit: string;
            after: string;
        };
        const matches: FoundMatch[] = [];
        for (const pointer of documentNodes(context.content)) {
            if (!isCluster(pointer.node)) continue;
            const cluster = pointer.node as Cluster;
            for (const side of sides) {
                const sideNode = cluster.child(side === 'source' ? 0 : 1);
                for (let blockIndex = 0; blockIndex < sideNode.childCount; blockIndex++) {
                    const text = sideNode.child(blockIndex).textContent;
                    const regex = new RegExp(regexSource, flags);
                    let occurrence = 0;
                    let match: RegExpExecArray | null;
                    while ((match = regex.exec(text)) !== null) {
                        if (match[0].length === 0) {
                            regex.lastIndex++;
                            continue;
                        }
                        const start = match.index;
                        const end = start + match[0].length;
                        matches.push({
                            cluster: cluster.attrs.id as string,
                            side,
                            block: blockIndex,
                            occurrence: occurrence++,
                            before: text.slice(0, start),
                            hit: text.slice(start, end),
                            after: text.slice(end),
                        });
                    }
                }
            }
        }
        const offset = parseNonNegative(params.offset);
        const limit = validateLimit(params.limit);
        const selected = matches.slice(offset, offset + limit);
        const lines = selected.map((m) =>
            `  <match cluster="${escapeXmlAttr(m.cluster)}" side="${m.side}" block="${m.block}" occurrence="${m.occurrence}">` +
            `<before>${escapeXmlText(m.before)}</before><hit>${escapeXmlText(m.hit)}</hit><after>${escapeXmlText(m.after)}</after>` +
            `</match>`);
        const output = [
            `<matches revision="${escapeXmlAttr(String(context.currentCommitId))}" query="${escapeXmlAttr(pattern)}" side="${sideParam}" total="${matches.length}" returned="${selected.length}">`,
            ...lines,
            '</matches>',
        ].join('\n');
        return { ok: true, revision: String(context.currentCommitId), output };
    },
};
