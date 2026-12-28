import type { Commit } from "../../Backend.ts";
import type { DocumentContext } from "../../DocumentContext.svelte.ts";
import { escapeXmlAttr, serializeNodeXml } from "../../DocumentXml.ts";
import { findNodeByIdPrefix, type Cluster, type Doc, type NodePointer } from "../../Schema.ts";
import { LocaleId } from "../../LocaleId.ts";
import { AgentError } from "../Protocol.ts";
import { DefaultOptions, type TextOptions } from "../../TextOptions.ts";
import type { HandlerContext } from "./Types.ts";

export function requireContext(ctx: HandlerContext): DocumentContext {
    const context = ctx.getContext();
    if (!context) {
        throw new AgentError('no_document', 'no document is open');
    }
    return context;
}

export function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function localeString(locale: LocaleId): string {
    return locale.filter((x) => !!x).join('-') || 'not specified';
}

export function parseLocaleCode(code: string | undefined, fallback: string): LocaleId {
    const raw = (code ?? fallback).trim();
    const parts = raw.split('-').filter((x) => x.length > 0);
    const language = parts[0]?.toLowerCase() || fallback;
    const region = parts.slice(1).find((p) => p.length === 2)?.toUpperCase() ?? null;
    return [language as LocaleId[0], null, region];
}

export function optionsForLocale(locale: LocaleId): TextOptions {
    const lang = locale[0];
    return (lang && (DefaultOptions[lang] ?? DefaultOptions[lang.split('-')[0]])) || DefaultOptions.en;
}

export function parseNonNegative(value: number | undefined): number {
    return Math.max(0, Math.floor(value ?? 0));
}

export function validateLimit(value: number): number {
    if (!Number.isInteger(value) || value <= 0) {
        throw new AgentError('invalid_request', '--limit must be a positive integer');
    }
    return value;
}

export function serializeCommit(commit: Commit, current: boolean, extraAttrs: Record<string, string> = {}): string {
    const attrs: Record<string, string> = {
        id: commit.id,
        type: commit.type,
        timestamp: String(commit.attrs.timestamp),
        ...extraAttrs,
    };
    if (commit.type === 'delta') attrs.parent = commit.parent;
    if (commit.attrs.label) attrs.label = commit.attrs.label;
    if (current) attrs.current = 'true';
    const attrText = Object.entries(attrs)
        .map(([key, value]) => ` ${key}="${escapeXmlAttr(value)}"`)
        .join('');
    return `<commit${attrText}/>`;
}

export function resolvePointer(doc: Doc, prefix: string): NodePointer {
    const pointer = findNodeByIdPrefix(doc, prefix);
    if (pointer === 'ambiguous') {
        throw new AgentError('ambiguous_cluster', `node id prefix ${prefix} is ambiguous`);
    }
    if (!pointer) {
        throw new AgentError('unknown_cluster', `node ${prefix} was not found`);
    }
    return pointer;
}

export function renderClustersXml(clusters: readonly Cluster[], attrs: Record<string, string>): string {
    const attrText = Object.entries(attrs)
        .map(([key, value]) => ` ${key}="${escapeXmlAttr(value)}"`)
        .join('');
    const lines = clusters.map((cluster) => serializeNodeXml(cluster, 1));
    return lines.length === 0
        ? `<clusters${attrText}></clusters>`
        : `<clusters${attrText}>\n${lines.join('\n')}\n</clusters>`;
}
