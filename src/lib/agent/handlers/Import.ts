import { DocumentContext } from "../../DocumentContext.svelte.ts";
import type { DocumentData } from "../../DocumentData.ts";
import { DocumentXmlError, escapeXmlAttr, parseDocumentXml } from "../../DocumentXml.ts";
import type { Doc } from "../../Schema.ts";
import { AgentError, type AgentRequest, type AgentResponse } from "../Protocol.ts";
import { optionsForLocale, parseLocaleCode } from "./Common.ts";
import type { AgentHandler } from "./Types.ts";

export const importHandler: AgentHandler<Extract<AgentRequest, { method: 'import' }>['params']> = {
    doc: `## \`import\`

\`orouet-cli import --from document.xml [--path FILE] [--source-locale LOCALE] [--target-locale LOCALE]\`

Creates a new document from a \`<doc>\` XML file. Optional language codes use simple forms
like \`de\`, \`zh-CN\`.`,
    serialize: true,
    async handle(ctx, params): Promise<AgentResponse> {
        let content: Doc;
        try {
            content = parseDocumentXml(params.xml);
        } catch (error) {
            if (error instanceof DocumentXmlError) {
                throw new AgentError('invalid_edit', error.message);
            }
            throw error;
        }
        const sourceLanguage = parseLocaleCode(params.sourceLanguage, 'en');
        const targetLanguage = parseLocaleCode(params.targetLanguage, 'zh');
        const data: DocumentData = {
            content,
            source: { language: sourceLanguage, options: optionsForLocale(sourceLanguage) },
            target: { language: targetLanguage, options: optionsForLocale(targetLanguage) },
        };
        let next: DocumentContext;
        try {
            next = await DocumentContext.createFromData(data, params.path);
        } catch (error) {
            throw new AgentError('invalid_request',
                `failed to create document: ${error instanceof Error ? error.message : String(error)}`);
        }
        ctx.setContext?.(next, params.path);
        return {
            ok: true,
            commit: String(next.currentCommitId),
            output: `<imported commit="${escapeXmlAttr(String(next.currentCommitId))}"/>`,
        };
    },
};
