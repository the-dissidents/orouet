import { AgentSpec } from "./Spec.ts";
import type { AgentFile } from "./Protocol.ts";
import { statusHandler } from "./handlers/Status.ts";
import { docGetHandler } from "./handlers/DocGet.ts";
import { docClustersHandler } from "./handlers/DocClusters.ts";
import { docEmptyTargetHandler } from "./handlers/DocEmptyTarget.ts";
import { findHandler } from "./handlers/Find.ts";
import { editHandler } from "./handlers/Edit.ts";
import { historyLogHandler } from "./handlers/HistoryLog.ts";
import { historyShowHandler } from "./handlers/HistoryShow.ts";
import { historyDiffHandler } from "./handlers/HistoryDiff.ts";
import { historyGotoHandler } from "./handlers/HistoryGoto.ts";
import { importHandler } from "./handlers/Import.ts";

export const skillCommandDoc = `## \`skill\`

- \`orouet-cli skill --print\` prints this skill's \`SKILL.md\`
- \`orouet-cli skill --output-dir DIR\` writes \`SKILL.md\` to the given directory`;

function commandsReferenceMarkdown(): string {
    return [
        '# Command reference',
        statusHandler.doc,
        docGetHandler.doc,
        docClustersHandler.doc,
        docEmptyTargetHandler.doc,
        findHandler.doc,
        editHandler.doc,
        importHandler.doc,
        skillCommandDoc,
    ].join('\n\n');
}

function historyMarkdown(): string {
    return [
        `# History

Orouët history is a commit graph. Navigating to a commit moves the current working commit
pointer; it does not create a commit.`,
        historyLogHandler.doc,
        historyShowHandler.doc,
        historyDiffHandler.doc,
        historyGotoHandler.doc,
    ].join('\n\n');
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
- Other containers allow nested containers and clusters.`;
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
- \`no_document\` / \`app_unavailable\`: open Orouët with a document and retry.`;
}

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
- Do not invent new node IDs. When inserting new nodes, omit \`id\` and use the \`<generated-id>\` values returned by the edit result.
- Containers are shared by source and target; clusters pair a \`<source>\` and a \`<target>\`.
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

${commandsReferenceMarkdown()}

${historyMarkdown()}

${documentFormatMarkdown()}

${errorsMarkdown()}
`;
}

export function buildSkillFiles(): AgentFile[] {
    return [
        { path: 'SKILL.md', content: skillMarkdown() },
    ];
}
