import { Fragment } from "prosemirror-model";
import type { Commit } from "../../Backend.ts";
import { escapeXmlAttr, serializeDocumentXml, serializeNodeXml } from "../../DocumentXml.ts";
import { isCluster, isContainer, type BlockNode, type Container, type Doc, type Id } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { parseNonNegative, requireContext, resolvePointer, validateLimit } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

function addRootAttrs(xml: string, attrs: Record<string, string>): string {
    const openEnd = xml.indexOf('>');
    if (openEnd < 0) return xml;
    const extra = Object.entries(attrs)
        .map(([key, value]) => ` ${key}="${escapeXmlAttr(value)}"`)
        .join('');
    return xml.slice(0, openEnd) + extra + xml.slice(openEnd);
}

export const docGetHandler: AgentHandler<Extract<AgentRequest, { method: 'docGet' }>['params']> = {
    doc: `## \`doc get\`

Reads the document root or a container's direct content, paged by offset/limit.

Options:
- \`--commit COMMIT\` read document state at that commit (does not move current commit)
- \`--id CONTAINER\` read the direct children of a container (omit for document root)
- \`--limit N\` required positive integer
- \`--offset N\` default 0

Output root is \`<document ...>\` for the root, or \`<container ...>\` for a container, with
\`total\`, \`offset\`, and \`limit\` attributes describing that container's direct children.
Each returned cluster/container also includes an \`index="N"\` attribute with its child index
inside its parent; these indices can be used by insert/move edit operations.`,
    async handle(ctx, params): Promise<AgentResponse> {
        const context = requireContext(ctx);
        let doc: Doc = context.content;
        const commit = String(context.currentCommitId);
        if (params.commit) {
            try {
                doc = await context.getDocAtCommit(params.commit as Id<Commit>);
            } catch (error) {
                throw new AgentError('unknown_commit',
                    `could not read commit ${params.commit}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }

        let container: Container | null = null;
        if (params.id) {
            const pointer = resolvePointer(doc, params.id);
            if (isCluster(pointer.node)) {
                throw new AgentError('invalid_request',
                    `id ${params.id} is a cluster; use \`doc clusters --id ${params.id}\``);
            }
            if (!isContainer(pointer.node)) {
                throw new AgentError('invalid_request', `id ${params.id} is not a container`);
            }
            container = pointer.node;
        }

        const children: readonly BlockNode[] = container
            ? container.children as readonly BlockNode[]
            : doc.children as readonly BlockNode[];
        const total = children.length;
        const offset = parseNonNegative(params.offset);
        const limit = validateLimit(params.limit);
        const selected = children.slice(offset, offset + limit);

        const attrs: Record<string, string> = {
            commit,
            total: String(total),
            offset: String(offset),
            limit: String(limit),
        };
        if (params.commit) attrs['view-commit'] = params.commit;

        if (container) {
            const filtered = container.copy(Fragment.from(selected as never)) as Container;
            return {
                ok: true,
                commit,
                output: addRootAttrs(serializeNodeXml(filtered, 0, {
                    includeIndices: true,
                    childIndexOffset: offset,
                }), attrs),
            };
        }

        const filtered = doc.copy(Fragment.from(selected as never)) as Doc;
        return {
            ok: true,
            commit,
            output: serializeDocumentXml(filtered, {
                tag: 'document',
                attrs,
                includeIndices: true,
                indexOffset: offset,
            }),
        };
    },
};
