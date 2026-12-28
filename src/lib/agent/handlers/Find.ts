import { escapeXmlAttr, escapeXmlText } from "../../DocumentXml.ts";
import { documentNodes, isCluster, type Cluster } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { escapeRegExp, parseNonNegative, requireContext, validateLimit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

const DEFAULT_CONTEXT = 40;

type RawMatch = {
    cluster: string;
    side: 'source' | 'target';
    block: number;
    occurrence: number;
    text: string;
    start: number;
    end: number;
};

type Snippet = {
    start: number;
    end: number;
    matches: RawMatch[];
};

export const findHandler: AgentHandler<Extract<AgentRequest, { method: 'find' }>['params']> = {
    doc: `## \`find\`

\`orouet-cli find "phrase" --limit 20 [--context 40] [--side source|target|both] [--ignore-case] [--regex]\`

\`--context N\` controls how many characters of surrounding text are shown before/after
matches (default 40). Multiple matches in the same cluster/side/block whose context windows
overlap are merged into one snippet with multiple \`<hit>\` elements.

Output:
\`\`\`xml
<matches commit="1234" query="phrase" side="both" total="2" returned="2">
  <match cluster="8f3a1c2d" side="target" block="0">Der <hit>phrase</hit> ist hier.</match>
</matches>
\`\`\``,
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
        const contextLength = Math.max(0, Math.floor(params.context ?? DEFAULT_CONTEXT));

        const matches: RawMatch[] = [];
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
                            text,
                            start,
                            end,
                        });
                    }
                }
            }
        }

        const offset = parseNonNegative(params.offset);
        const limit = validateLimit(params.limit);
        const selected = matches.slice(offset, offset + limit);

        const groups = new Map<string, RawMatch[]>();
        for (const match of selected) {
            const key = `${match.cluster}\u0000${match.side}\u0000${match.block}`;
            const group = groups.get(key);
            if (group) group.push(match);
            else groups.set(key, [match]);
        }

        const lines: string[] = [];
        for (const group of groups.values()) {
            const snippets: Snippet[] = [];
            for (const match of group) {
                const windowStart = Math.max(0, match.start - contextLength);
                const windowEnd = Math.min(match.text.length, match.end + contextLength);
                const previous = snippets.at(-1);
                if (previous && windowStart <= previous.end) {
                    previous.end = Math.max(previous.end, windowEnd);
                    previous.matches.push(match);
                } else {
                    snippets.push({ start: windowStart, end: windowEnd, matches: [match] });
                }
            }
            for (const snippet of snippets) {
                const text = snippet.matches[0].text;
                let cursor = snippet.start;
                let body = '';
                for (const match of snippet.matches) {
                    if (match.start > cursor) {
                        body += escapeXmlText(text.slice(cursor, match.start));
                    }
                    body += `<hit>${escapeXmlText(text.slice(match.start, match.end))}</hit>`;
                    cursor = match.end;
                }
                if (cursor < snippet.end) {
                    body += escapeXmlText(text.slice(cursor, snippet.end));
                }
                const first = snippet.matches[0];
                lines.push(
                    `  <match cluster="${escapeXmlAttr(first.cluster)}" side="${first.side}" block="${first.block}">${body}</match>`,
                );
            }
        }

        const output = [
            `<matches commit="${escapeXmlAttr(String(context.currentCommitId))}" query="${escapeXmlAttr(pattern)}" side="${sideParam}" total="${matches.length}" returned="${selected.length}">`,
            ...lines,
            '</matches>',
        ].join('\n');
        return { ok: true, commit: String(context.currentCommitId), output };
    },
};
