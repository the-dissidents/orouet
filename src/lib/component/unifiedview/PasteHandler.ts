import { Fragment, Slice, type Node as PMNode } from "prosemirror-model";
import { Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { isBlock, makeBlock, PaneSchema, type Block } from "#lib/Schema.ts";

const BLOCK_TAGS = new Set([
    'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote',
    'pre', 'section', 'article', 'header', 'footer', 'tr', 'td', 'th',
]);

function parseInlineDOM(nodes: Iterable<globalThis.Node>, marks: PMNode['marks'] = []): PMNode[] {
    const result: PMNode[] = [];
    for (const node of nodes) {
        if (node instanceof Text) {
            if (node.nodeValue) result.push(PaneSchema.text(node.nodeValue, marks));
        } else if (node instanceof Element) {
            const tag = node.tagName.toLowerCase();
            if (tag === 'br') {
                result.push(PaneSchema.text('\n', marks));
            } else if (tag === 'em' || tag === 'i') {
                result.push(...parseInlineDOM(node.childNodes, [...marks, PaneSchema.marks.emphasis.create()]));
            } else if (tag === 'strong' || tag === 'b') {
                result.push(...parseInlineDOM(node.childNodes, [...marks, PaneSchema.marks.keyword.create()]));
            } else if (tag === 'script' || tag === 'style') {
                continue;
            } else {
                result.push(...parseInlineDOMParagraph(node, marks));
            }
        }
    }
    return result;
}

function parseInlineDOMParagraph(node: Element, marks: PMNode['marks']): PMNode[] {
    return parseInlineDOM(node.childNodes, marks);
}

function hasBlockChildren(el: Element): boolean {
    for (const child of el.children) {
        if (BLOCK_TAGS.has(child.tagName.toLowerCase())) return true;
    }
    return false;
}

export function parseHTMLToBlocks(root: Element | DocumentFragment): Block[] {
    const blocks: Block[] = [];
    let inlineNodes: globalThis.Node[] = [];

    const flush = () => {
        if (inlineNodes.some((n) => n instanceof Element || (n instanceof Text && n.nodeValue?.trim()))) {
            blocks.push(makeBlock(parseInlineDOM(inlineNodes)));
        }
        inlineNodes = [];
    };

    const visit = (parent: globalThis.Node) => {
        for (const child of parent.childNodes) {
            if (child instanceof Text) {
                if (child.nodeValue?.trim() || inlineNodes.length > 0) inlineNodes.push(child);
                continue;
            }
            if (!(child instanceof Element)) continue;
            const tag = child.tagName.toLowerCase();
            if (tag === 'br') {
                inlineNodes.push(child);
                continue;
            }
            if (BLOCK_TAGS.has(tag)) {
                flush();
                if (hasBlockChildren(child)) {
                    visit(child);
                } else {
                    const content = parseInlineDOM(child.childNodes);
                    if (content.length > 0 || tag === 'p' || tag === 'li') blocks.push(makeBlock(content));
                }
            } else if (tag === 'ul' || tag === 'ol') {
                flush();
                visit(child);
            } else {
                inlineNodes.push(child);
            }
        }
    };

    visit(root);
    flush();
    return blocks;
}

export function parsePlainTextBlocks(text: string): Block[] {
    const trimmed = text.trim();
    if (trimmed.length === 0) return [];
    if (!trimmed.includes('\n')) return [makeBlock([PaneSchema.text(trimmed)])];
    const paragraphs = /\n\s*\n/.test(trimmed)
        ? trimmed.split(/\n\s*\n+/)
        : trimmed.split(/\n/);
    return paragraphs
        .map((p) => p.trim())
        .filter((p) => p.length > 0)
        .map((p) => makeBlock([PaneSchema.text(p)]));
}

function blocksFromClipboard(data: DataTransfer): Block[] {
    const html = data.getData('text/html');
    if (html) {
        const template = document.createElement('template');
        template.innerHTML = html;
        const blocks = parseHTMLToBlocks(template.content);
        if (blocks.length > 0) return blocks;
    }
    return parsePlainTextBlocks(data.getData('text/plain'));
}

function pasteBlocks(view: EditorView, blocks: Block[]): boolean {
    const state = view.state;
    const { $from, $to } = state.selection;
    if (!$from.sameParent($to)) return false;
    if (!isBlock($from.parent)) return false;
    if (blocks.length === 0) return true;

    if (blocks.length === 1) {
        const tr = state.tr.replaceSelection(new Slice(blocks[0].content, 0, 0));
        view.dispatch(tr.scrollIntoView());
        return true;
    }

    const blockNode = $from.parent as Block;
    const blockPos = $from.before($from.depth);
    const before = blockNode.content.cut(0, $from.parentOffset);
    const after = blockNode.content.cut($to.parentOffset);
    const replacement: Block[] = [];
    if (before.size > 0) replacement.push(makeBlock(before));
    replacement.push(...blocks);
    if (after.size > 0) replacement.push(makeBlock(after));

    const tr = state.tr.replaceWith(blockPos, blockPos + blockNode.nodeSize, Fragment.fromArray(replacement));
    const lastPastedIndex = (before.size > 0 ? 1 : 0) + blocks.length - 1;
    let pos = blockPos;
    for (let i = 0; i < lastPastedIndex; i++) {
        pos += replacement[i].nodeSize;
    }
    const selection = TextSelection.near(tr.doc.resolve(pos + replacement[lastPastedIndex].nodeSize - 1), -1);
    if (selection) tr.setSelection(selection);
    view.dispatch(tr.scrollIntoView());
    return true;
}

export const unifiedPasteHandler = new Plugin({
    props: {
        handlePaste(view, event) {
            if (!event.clipboardData) return false;
            const blocks = blocksFromClipboard(event.clipboardData);
            if (blocks.length === 0) return true;
            event.preventDefault();
            return pasteBlocks(view, blocks);
        },
    },
});
