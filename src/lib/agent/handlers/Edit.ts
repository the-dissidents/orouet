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
        `moves="${result.moves}"`,
        `removals="${result.removals}"`,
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
Operations run in listed order and the whole script is atomic. Anywhere an ID is expected, any
unambiguous UUID prefix is accepted; the examples below use shortened IDs.

### Cluster update

\`\`\`xml
<edits>
  <cluster id="8f3a" kind="text">
    <target>
      <p>First paragraph.</p>
      <p>Second paragraph with <em>emphasis</em>.</p>
    </target>
  </cluster>
  <cluster id="4d5e">
    <target/>
  </cluster>
</edits>
\`\`\`

- \`id\` is required; any unambiguous UUID prefix is accepted.
- Omitted \`<source>\`, \`<target>\`, or \`kind\` attributes/elements leave them unchanged.
- An empty \`<source/>\` or \`<target/>\` clears that side to a single empty \`<p>\` block.
- At least one field must change.
- Replaces the whole cluster content for the given side, preserving the cluster ID.

### Literal text replacement

\`\`\`xml
<edits>
  <replace side="target" cluster="8f3a">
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
  <insert parent="c9d0" index="0">
    <cluster kind="text">
      <source><p>New source.</p></source>
    </cluster>
  </insert>
  <append parent="1b2c">
    <container type="section">
      <cluster kind="text">
        <target><p>New target only.</p></target>
      </cluster>
    </container>
  </append>
</edits>
\`\`\`

- \`parent\` is an optional container ID/prefix; omit it (or use \`document\`) to insert into the document root.
- Position can be set with \`index="N"\`, \`before="ID"\`, \`after="ID"\`, or omitted to append at the end.
  \`doc get\` includes \`index="N"\` attributes on nodes to make indices explicit; \`before\` / \`after\`
  anchor to a sibling node by ID/prefix and are usually less error-prone.
- \`<append parent="...">\` is a convenience alias for appending at the end.
- Nodes use the normal \`<cluster>\` / \`<container>\` XML format.
- In inserted/appended clusters, \`<source>\` and/or \`<target>\` may be omitted (or left empty)
  when that side has no content; each defaults to a single empty \`<p>\` block.
- Normally omit \`id\` on inserted nodes; do not generate UUIDs yourself. The app generates them and
  returns them as \`<generated-id id="..." type="cluster|container"/>\` children of \`<edit-result>\`.
- Only provide \`id\` when importing node XML copied from an existing document and its IDs must be
  preserved.
- Container containment rules and unique IDs are validated against the whole document.
- Useful for importing a subset of another document into the current document.

### Move nodes

\`\`\`xml
<edits>
  <move id="8f3a" before="9a4b"/>
  <move id="9a4b" parent="c9d0" index="0"/>
  <move id="5e6f" parent="document"/>
</edits>
\`\`\`

- \`id\` is the cluster or container to move (ID or unique prefix).
- \`parent\` is the destination container; if omitted, the node stays in its current parent.
  Use \`parent="document"\` (or \`"root"\`) to move a node to the document root.
- Position inside the destination parent is \`index="N"\`, \`before="ID"\`, \`after="ID"\`, or omitted
  to append. \`index\` is resolved after removing the moved node from its old position.
- Moving a container carries its whole subtree; moving a node into itself or a descendant is rejected.

### Remove nodes

\`\`\`xml
<edits>
  <remove id="8f3a"/>
</edits>
\`\`\`

- \`id\` is the cluster or container to remove (ID or unique prefix).
- Removing a container removes its whole subtree.`,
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
