import { AgentSpec } from "./Spec.ts";
import type { AgentFile } from "./Protocol.ts";

function skillMarkdown(): string {
    return `---
name: orouet
description: Inspect and edit the currently open Orouët literary translation document through the orouet CLI.
---

# Orouët agent workflow

Use the \`orouet\` CLI when the user asks you to translate, revise, search/replace, or navigate the
currently open Orouët document.

## Prerequisites

The Orouët desktop app must be open with a document loaded. Check availability with:

\`\`\`sh
orouet-cli status
\`\`\`

If it fails with \`no_document\` or \`app_unavailable\`, tell the user to open a document in Orouët.

## Core rules

- Always pass \`--base <commit>\` to \`orouet-cli edit\` and \`orouet-cli history goto\`.
- Reads return the current \`commit\` in the XML root. Copy that value as the next base.
- If an edit fails with \`stale_base\`, re-read the document and retry; do not force overwrite.
- One \`edit\` invocation is one atomic commit. Multiple operations in \`<edits>\` all succeed or fail together.
- Never pass translation text on the command line. Send edit XML on stdin or via \`--file\`.
- XML special characters must be escaped as \`&amp;\`, \`&lt;\`, \`&gt;\` (and \`&quot;\` in attributes).
- Cluster IDs are stable UUIDs; unique prefixes are accepted when unambiguous.
- Containers are shared by source and target; clusters pair a \`<source>\` and \`<target>\`.
- Use \`orouet-cli edit --dry-run --base COMMIT\` to validate an edit without committing.
- History navigation: \`history goto\` only moves the current graph commit; no commit is created.
  The next edit creates a normal commit on top of that commit.

## Commands

\`\`\`sh
orouet-cli status
orouet-cli doc get --limit N [--commit COMMIT] [--id CONTAINER] [--offset N]
orouet-cli doc clusters --id ID... [--commit COMMIT]
orouet-cli doc empty-target --limit N [--offset N] [--commit COMMIT]
orouet-cli find <pattern> --limit N [--context N] [--side source|target|both] [--ignore-case] [--regex]
orouet-cli edit --base COMMIT [--label LABEL] [--dry-run] < patch.xml
orouet-cli history log --limit N [--before COMMIT] [--raw]
orouet-cli history show COMMIT [--doc]
orouet-cli history diff [FROM [TO]]
orouet-cli history goto --base CURRENT COMMIT
orouet-cli import --from document.xml [--path FILE] [--source-locale LOCALE] [--target-locale LOCALE]
orouet-cli skill --print
orouet-cli skill --output-dir DIR
\`\`\`

## Available types

Leaf kinds: ${AgentSpec.leafKinds.map((k) => `\`${k}\``).join(', ')}

Container types: ${AgentSpec.containerTypes.map((k) => `\`${k}\``).join(', ')}

Insertable container types: ${AgentSpec.insertableContainerTypes.map((k) => `\`${k}\``).join(', ')}

## Typical workflow

1. Run \`orouet-cli status\` and record \`commit\`.
2. Read the clusters you need:
   \`\`\`sh
   orouet-cli doc empty-target --limit 20
   \`\`\`
3. Draft translations from the \`<source>\` blocks and update \`<target>\` blocks.
4. Validate and commit one batch:

\`\`\`sh
orouet-cli edit --base 1234 --label "agent:chapter-2" <<'XML'
<edits>
  <cluster id="8f3a1c2d">
    <target>
      <p>Translated paragraph.</p>
    </target>
  </cluster>
</edits>
XML
\`\`\`

5. The success response contains the new \`commit\`. Use it as the base for the next edit.

See \`references/Commands.md\`, \`references/DocumentFormat.md\`, \`references/EditOperations.md\`,
\`references/History.md\`, and \`references/Errors.md\` for details.

`;
}

function commandsMarkdown(): string {
    return `# Orouët CLI commands

All document payloads are XML and are read from stdin or \`--file\`, never argv.

## \`status\`

Prints key: value lines for the open document: \`document\`, \`current-commit\`,
\`source-locale\`, \`target-locale\`, \`commit-count\`, \`clusters\`.

## \`doc get\`

Reads the document root or a container's direct content, paged by offset/limit.

Options:
- \`--commit COMMIT\` read document state at that commit (does not move current commit)
- \`--id CONTAINER\` read the direct children of a container (omit for document root)
- \`--limit N\` required positive integer
- \`--offset N\` default 0

Output root is \`<document ...>\` for the root, or \`<container ...>\` for a container, with
\`total\`, \`offset\`, and \`limit\` attributes describing that container's direct children.

## \`doc clusters\`

Reads one or more clusters directly; offset/limit do not apply here.
- \`--id ID\` repeatable cluster ID/prefix selectors (required)
- \`--commit COMMIT\` optional historical document

Output root is \`<clusters commit="..." total="N">\` containing \`<cluster>\` elements in
document order.

## \`doc empty-target\`

Pages through clusters whose target side has no text (untranslated work queue).
- \`--limit N\` required positive integer
- \`--offset N\` default 0
- \`--commit COMMIT\` optional historical document

Output root is \`<clusters commit="..." total="TOTAL" offset="N" limit="N">\`.

## \`find\`

\`orouet-cli find "phrase" --limit 20 [--context 40] [--side source|target|both] [--ignore-case] [--regex]\`

\`--context N\` controls how many characters of surrounding text are shown before/after
matches (default 40). Multiple matches in the same cluster/side/block whose context windows
overlap are merged into one snippet with multiple \`<hit>\` elements.

Output:
\`\`\`xml
<matches commit="1234" query="phrase" side="both" total="2" returned="2">
  <match cluster="8f3a1c2d" side="target" block="0">Der <hit>phrase</hit> ist hier.</match>
</matches>
\`\`\`

## \`edit\`

\`orouet-cli edit --base COMMIT [--label LABEL] [--dry-run] [--file patch.xml]\`

Reads an \`<edits>\` XML document. See \`EditOperations.md\`.

## \`history\`

- \`history log --limit N [--before COMMIT] [--raw]\` lists commits (limit required). Default uses the graph's
  visible commits; \`--raw\` lists all commits.
- \`history show COMMIT [--doc]\` shows commit metadata and optionally the document at that commit.
- \`history diff [FROM [TO]]\` compares two commits (defaults to current and its parent).
- \`history goto --base CURRENT COMMIT\` moves the current commit pointer without creating a commit.

## \`import\`

Creates a new document from a \`<doc>\` XML file. Optional language codes use simple forms
like \`de\`, \`zh-CN\`.

## \`skill\`

- \`orouet-cli skill --print\` prints this skill's \`SKILL.md\`
- \`orouet-cli skill --output-dir DIR\` writes the full skill bundle (including references)
`;
}

function documentFormatMarkdown(): string {
    return `# Document XML format

The document is one recursive tree shared by source and target.

\`\`\`xml
<doc>
  <container id="c1" type="section">
    <cluster id="u1" kind="h1">
      <source><p>Chapter One</p></source>
      <target><p>第一章</p></target>
    </cluster>
    <container id="c2" type="blockquote">
      <cluster id="u2" kind="text">
        <source><p>Quoted text.</p></source>
        <target><p>引文。</p></target>
      </cluster>
    </container>
  </container>
</doc>
\`\`\`

- \`container\` has \`id\` and \`type\`. Containers can nest.
- \`cluster\` has \`id\` and \`kind\`, and always exactly one \`<source>\` and one \`<target>\`.
- \`source\` and \`target\` contain one or more \`<p>\` blocks. Paragraph counts may differ between sides.
- Inline formatting: \`<em>...</em>\` is emphasis, \`<strong>...</strong>\` is keyword.
- Empty blocks are written \`<p></p>\`.
- Text preserves newlines and whitespace; escape \`&\`, \`<\`, and \`>\`.

Leaf kinds: ${AgentSpec.leafKinds.map((k) => `\`${k}\``).join(', ')}

Container types: ${AgentSpec.containerTypes.map((k) => `\`${k}\``).join(', ')}

Containment rules:
- \`list\` contains only \`list_item\` containers.
- \`notes\` contains only \`note_item\` containers.
- \`list_item\` and \`note_item\` are only valid under their respective parents.
- Other containers allow nested containers and clusters.
`;
}

function editOperationsMarkdown(): string {
    return `# Edit operations

An edit script is a single \`<edits>\` root containing one or more operations.
Operations run in listed order and the whole script is atomic.

## Cluster update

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

## Literal text replacement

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
`;
}

function historyMarkdown(): string {
    return `# History

Orouët history is a commit graph. Navigating to a commit moves the current working commit
pointer; it does not create a commit.

## Log

\`\`\`xml
orouet-cli history log --limit 20
<history commit="42" current="42" has-older="false" raw="false">
  <commit id="42" type="delta" parent="41" timestamp="1767225600000" label="agent:chapter-2"/>
</history>
\`\`\`

Use \`--raw\` to include all editor commits instead of graph-visible summaries.
Use \`--before COMMIT\` to page older commits.

## Show and historical reads

\`orouet-cli history show 40 --doc\` shows commit metadata and its document tree.
\`orouet-cli doc get --commit 40\` reads a historical document without moving current commit.

## Diff

\`orouet-cli history diff 40 42\` prints a \`<diff from="40" to="42">\` with added, removed, and
modified clusters (old and new XML fragments).

## Goto

\`orouet-cli history goto --base 42 40\` moves the current commit pointer to 40.
The live editor updates and no new commit is created. The next edit creates a commit whose
parent is 40. Requires \`--base\` and rejects with \`stale_base\` if the document changed.
`;
}

function errorsMarkdown(): string {
    return `# Error codes

Errors are printed to stderr with a stable code and message; commands exit non-zero.

${AgentSpec.errorCodes.map((code) => `- \`${code}\``).join('\n')}

Common recovery:
- \`stale_base\`: re-run \`orouet-cli status\` or the read command, then retry with the new commit.
- \`unknown_cluster\` / \`ambiguous_cluster\`: read the document again and use a longer/full ID.
- \`invalid_edit\`: fix XML syntax, containment, or operation arguments; use \`--dry-run\`.
- \`no_matches\`: verify the target side/cluster/block with \`orouet-cli find\` or \`doc clusters\`.
- \`no_document\` / \`app_unavailable\`: open Orouët with a document and retry.
`;
}

export function buildSkillFiles(): AgentFile[] {
    return [
        { path: 'SKILL.md', content: skillMarkdown() },
        { path: 'references/Commands.md', content: commandsMarkdown() },
        { path: 'references/DocumentFormat.md', content: documentFormatMarkdown() },
        { path: 'references/EditOperations.md', content: editOperationsMarkdown() },
        { path: 'references/History.md', content: historyMarkdown() },
        { path: 'references/Errors.md', content: errorsMarkdown() },
    ];
}
