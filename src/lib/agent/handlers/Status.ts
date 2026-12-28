import { documentNodes, isCluster } from "../../Schema.ts";
import { localeString, requireContext } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const statusHandler: AgentHandler<undefined> = {
    doc: `## \`status\`

Prints key: value lines for the open document: \`document\`, \`current-commit\`,
\`source-locale\`, \`target-locale\`, \`commit-count\`, \`clusters\`.`,
    handle(ctx) {
        const context = requireContext(ctx);
        const clusters = [...documentNodes(context.content)].filter((p) => isCluster(p.node)).length;
        const lines = [
            `document: ${context.path ?? '(unsaved)'}`,
            `current-commit: ${context.currentCommitId}`,
            `source-locale: ${localeString(context.source.language)}`,
            `target-locale: ${localeString(context.target.language)}`,
            `commit-count: ${context.commitCount}`,
            `clusters: ${clusters}`,
        ];
        if (context.currentCluster) lines.push(`current-cluster: ${context.currentCluster}`);
        return { ok: true, output: lines.join('\n') };
    },
};
