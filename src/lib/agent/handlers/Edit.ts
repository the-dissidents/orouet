import { escapeXmlAttr } from "../../DocumentXml.ts";
import { buildEditTransform, parseEditXml, type EditResult } from "../Edits.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { requireContext } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

function editResultOutput(commit: string, result: EditResult, dryRun = false): string {
    const attrs = [
        `commit="${escapeXmlAttr(commit)}"`,
        dryRun ? 'dry-run="true"' : undefined,
        `cluster-edits="${result.clusterEdits}"`,
        `replacements="${result.replacements}"`,
        `insertions="${result.insertions}"`,
    ].filter(Boolean).join(' ');
    if (result.generatedIds.length === 0) return `<edit-result ${attrs}/>`;
    const lines = result.generatedIds.map((generated) =>
        `  <generated-id id="${escapeXmlAttr(generated.id)}" type="${generated.type}"/>`);
    return `<edit-result ${attrs}>\n${lines.join('\n')}\n</edit-result>`;
}

export const editHandler: AgentHandler<Extract<AgentRequest, { method: 'edit' }>['params']> = {
    doc: `## \`edit\`

\`orouet-cli edit --base COMMIT [--label LABEL] [--dry-run] [--file patch.xml]\`

Reads an \`<edits>\` XML document. An edit script is a single \`<edits>\` root containing one or more operations.
Operations run in listed order and the whole script is atomic.

### Cluster update

\`\`\`xml
<edits>
  <cluster id="8f3a1c2d" kind="text">
    <target>
      <p>First paragraph.</p>
      <p>Second paragraph with <em>emphasis</em>.</p>
    </target>
  </cluster>
</edits>
\`\`\`

- \`id\` is required; unique prefixes are accepted.
- Omitted \`<source>\`, \`<target>\`, or \`kind\` attributes/elements leave them unchanged.
- At least one field must change.
- Replaces the whole cluster content for the given side, preserving the cluster ID.

### Literal text replacement

\`\`\`xml
<edits>
  <replace side="target" cluster="8f3a1c2d">
    <old>foresêt</old>
    <new>forêt</new>
  </replace>

  <replace side="target" scope="document" expect="3">
    <old>old term</old>
    <new>new term</new>
  </replace>
</edits>
\`\`\`

- \`side="source"|"target"\` is required.
- Scope is either \`cluster="ID"\` or \`scope="document"\`, not both.
- Optional \`block="N"\` limits to a zero-based block inside the cluster.
- Optional \`occurrence="N"\` limits to a zero-based match within that block (requires \`block\`).
- Matching is literal text within each block, never across paragraphs.
- Replacement inherits marks present on all matched characters; use a cluster update to change
  markup or paragraph structure.
- \`ignore-case="true"\` enables case-insensitive literal matching.
- \`expect="N"\` requires exactly N matches. Without \`expect\`, zero matches is an error.
- \`<old>\` and \`<new>\` contain plain text only; escape XML entities.

### Insert / append nodes

\`\`\`xml
<edits>
  <insert parent="c1" index="0">
    <cluster kind="text">
      <source><p>New source.</p></source>
      <target><p>New target.</p></target>
    </cluster>
  </insert>
  <append parent="c1">
    <container type="section">
      <cluster kind="text">
        <source><p>More source.</p></source>
        <target><p>More target.</p></target>
      </cluster>
    </container>
  </append>
</edits>
\`\`\`

- \`parent\` is an optional container ID/prefix; omit it to insert into the document root.
- \`index\` is an optional zero-based child index; omit it to append at the end.
- \`<append parent="...">\` is a convenience alias for appending at the end.
- Nodes use the normal \`<cluster>\` / \`<container>\` XML format.
- Normally omit \`id\` on inserted nodes; do not generate UUIDs yourself. The app generates them and
  returns them as \`<generated-id id="..." type="cluster|container"/>\` children of \`<edit-result>\`.
- Only provide \`id\` when importing node XML copied from an existing document and its IDs must be
  preserved.
- Container containment rules and unique IDs are validated against the whole document.
- Useful for importing a subset of another document into the current document.`,
    serialize: true,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        if (context.currentCommitId !== params.base) {
            throw new AgentError('stale_base',
                `base ${params.base} is not current commit ${context.currentCommitId}`);
        }
        const plan = parseEditXml(params.xml);
        const result = buildEditTransform(context.content, plan);
        if (params.dryRun) {
            const commit = String(context.currentCommitId);
            return { ok: true, commit, output: editResultOutput(commit, result, true) };
        }
        if (context.currentCommitId !== params.base) {
            throw new AgentError('stale_base',
                `base ${params.base} is not current commit ${context.currentCommitId}`);
        }
        context.addTransform(result.transform, { label: params.label ?? 'agent' });
        const commit = String(context.currentCommitId);
        return { ok: true, commit, output: editResultOutput(commit, result) };
    },
};
