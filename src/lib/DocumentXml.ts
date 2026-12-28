import { Fragment, type Mark, type Node as PMNode } from "prosemirror-model";
import { ClusterKind, ClusterKinds, ContainerType, canContain, id, isCluster, isContainer, makeBlock, makeCluster, makeContainer, makeDoc, PaneSchema, validateDocument, type Block, type BlockNode, type Cluster, type Container, type Doc } from "./Schema.ts";

export type XmlElement = {
    tag: string;
    attrs: Record<string, string>;
    children: (XmlElement | string)[];
    line: number;
};

export class DocumentXmlError extends Error {
    constructor(message: string, readonly line?: number) {
        super(line !== undefined ? `line ${line}: ${message}` : message);
        this.name = 'DocumentXmlError';
    }
}

function decodeEntities(text: string, line: number): string {
    return text.replace(/&([^;]+);/g, (_, entity: string) => {
        switch (entity) {
            case 'amp': return '&';
            case 'lt': return '<';
            case 'gt': return '>';
            case 'quot': return '"';
            case 'apos': return "'";
            default: {
                if (entity.startsWith('#x') || entity.startsWith('#X')) {
                    const code = Number.parseInt(entity.slice(2), 16);
                    if (Number.isFinite(code)) return String.fromCodePoint(code);
                } else if (entity.startsWith('#')) {
                    const code = Number.parseInt(entity.slice(1), 10);
                    if (Number.isFinite(code)) return String.fromCodePoint(code);
                }
                throw new DocumentXmlError(`unknown entity &${entity};`, line);
            }
        }
    });
}

export function parseXml(xml: string): XmlElement[] {
    const roots: XmlElement[] = [];
    const stack: XmlElement[] = [];
    let i = 0;
    let line = 1;
    const advance = (n = 1) => {
        for (let k = 0; k < n; k++) {
            if (xml.charCodeAt(i) === 10) line++;
            i++;
        }
    };
    const peek = (s: string) => xml.startsWith(s, i);
    const skipWhitespace = () => {
        while (i < xml.length && /\s/.test(xml[i])) advance();
    };
    const readName = () => {
        const start = i;
        while (i < xml.length && /[A-Za-z0-9:_-]/.test(xml[i])) advance();
        if (i === start) throw new DocumentXmlError('expected a name', line);
        return xml.slice(start, i);
    };
    const appendText = (text: string, textLine: number) => {
        if (stack.length === 0) {
            if (text.trim() !== '') throw new DocumentXmlError('unexpected text outside the root element', textLine);
            return;
        }
        stack.at(-1)!.children.push(decodeEntities(text, textLine));
    };

    if (xml.charCodeAt(0) === 0xFEFF) advance();

    while (i < xml.length) {
        if (peek('<!--')) {
            const end = xml.indexOf('-->', i + 4);
            if (end < 0) throw new DocumentXmlError('unterminated comment', line);
            advance(end + 3 - i);
            continue;
        }
        if (peek('<![CDATA[')) {
            const startLine = line;
            const end = xml.indexOf(']]>', i + 9);
            if (end < 0) throw new DocumentXmlError('unterminated CDATA section', line);
            const text = xml.slice(i + 9, end);
            advance(end + 3 - i);
            appendText(text, startLine);
            continue;
        }
        if (peek('<?')) {
            const end = xml.indexOf('?>', i + 2);
            if (end < 0) throw new DocumentXmlError('unterminated processing instruction', line);
            advance(end + 2 - i);
            continue;
        }
        if (peek('<!DOCTYPE') || peek('<!doctype')) {
            const end = xml.indexOf('>', i);
            if (end < 0) throw new DocumentXmlError('unterminated declaration', line);
            advance(end + 1 - i);
            continue;
        }
        if (i < xml.length && xml[i] === '<') {
            const tagLine = line;
            if (peek('</')) {
                advance(2);
                const name = readName();
                skipWhitespace();
                if (xml[i] !== '>') throw new DocumentXmlError(`expected > after </${name}`, line);
                advance();
                const open = stack.pop();
                if (!open) throw new DocumentXmlError(`unexpected closing tag </${name}>`, tagLine);
                if (open.tag !== name) throw new DocumentXmlError(`expected </${open.tag}>, found </${name}>`, tagLine);
                continue;
            }
            advance();
            const tag = readName();
            const attrs: Record<string, string> = {};
            let selfClosing = false;
            while (true) {
                skipWhitespace();
                if (peek('/>')) {
                    advance(2);
                    selfClosing = true;
                    break;
                }
                if (xml[i] === '>') {
                    advance();
                    break;
                }
                if (i >= xml.length) throw new DocumentXmlError(`unterminated <${tag}>`, tagLine);
                const attrName = readName();
                skipWhitespace();
                if (xml[i] !== '=') throw new DocumentXmlError(`expected = after attribute ${attrName}`, line);
                advance();
                skipWhitespace();
                const quote = xml[i];
                if (quote !== '"' && quote !== "'") throw new DocumentXmlError(`expected quoted value for ${attrName}`, line);
                const valueLine = line;
                advance();
                const valueStart = i;
                while (i < xml.length && xml[i] !== quote) {
                    if (xml[i] === '<') throw new DocumentXmlError('attribute value cannot contain <', line);
                    advance();
                }
                if (i >= xml.length) throw new DocumentXmlError(`unterminated value for ${attrName}`, line);
                const raw = xml.slice(valueStart, i);
                advance();
                if (attrName in attrs) throw new DocumentXmlError(`duplicate attribute ${attrName}`, tagLine);
                attrs[attrName] = decodeEntities(raw, valueLine);
            }
            const element: XmlElement = { tag, attrs, children: [], line: tagLine };
            if (stack.length === 0) roots.push(element);
            else stack.at(-1)!.children.push(element);
            if (!selfClosing) stack.push(element);
            continue;
        }
        const start = i;
        const textLine = line;
        while (i < xml.length && xml[i] !== '<') {
            if (xml[i] === '&') {
                const semi = xml.indexOf(';', i + 1);
                const lt = xml.indexOf('<', i + 1);
                if (semi < 0 || (lt >= 0 && lt < semi)) throw new DocumentXmlError('unterminated entity', line);
                advance(semi + 1 - i);
            } else {
                advance();
            }
        }
        appendText(xml.slice(start, i), textLine);
    }

    if (stack.length > 0) throw new DocumentXmlError(`unclosed <${stack.at(-1)!.tag}>`, stack.at(-1)!.line);
    return roots;
}

export function elements(children: (XmlElement | string)[]): XmlElement[] {
    return children.filter((c): c is XmlElement => typeof c !== 'string');
}

export function onlyWhitespaceOrElements(children: (XmlElement | string)[]) {
    return children.every((c) => typeof c !== 'string' || c.trim() === '');
}

function parseInline(children: (XmlElement | string)[], marks: readonly Mark[] = []): PMNode[] {
    const result: PMNode[] = [];
    for (const child of children) {
        if (typeof child === 'string') {
            if (child.length > 0) result.push(PaneSchema.text(child, marks));
            continue;
        }
        if (child.tag === 'em' || child.tag === 'i') {
            result.push(...parseInline(child.children, [...marks, PaneSchema.marks.emphasis.create()]));
        } else if (child.tag === 'strong' || child.tag === 'b') {
            result.push(...parseInline(child.children, [...marks, PaneSchema.marks.keyword.create()]));
        } else if (child.tag === 'br') {
            result.push(PaneSchema.text('\n', marks));
        } else {
            throw new DocumentXmlError(`unexpected inline element <${child.tag}>`, child.line);
        }
    }
    return result;
}

export function parseBlock(el: XmlElement): Block {
    if (el.tag !== 'p') throw new DocumentXmlError(`expected <p> block, found <${el.tag}>`, el.line);
    return makeBlock(parseInline(el.children));
}

export function parseBlocks(el: XmlElement): Block[] {
    const blocks: Block[] = [];
    for (const child of el.children) {
        if (typeof child === 'string') {
            if (child.trim() !== '') throw new DocumentXmlError(`unexpected text in <${el.tag}>`, el.line);
            continue;
        }
        if (child.tag !== 'p') throw new DocumentXmlError(`expected <p> in <${el.tag}>, found <${child.tag}>`, child.line);
        blocks.push(parseBlock(child));
    }
    // An empty side still has one empty block, matching the schema's block+ requirement.
    return blocks.length === 0 ? [makeBlock()] : blocks;
}

function parseSide(el: XmlElement): { tag: 'source' | 'target'; blocks: Block[] } {
    if (el.tag !== 'source' && el.tag !== 'target') {
        throw new DocumentXmlError(`expected <source> or <target>, found <${el.tag}>`, el.line);
    }
    return { tag: el.tag, blocks: parseBlocks(el) };
}

export type ParseNodeOptions = {
    generateMissingIds?: boolean;
    onIdGenerated?: (id: string, type: 'cluster' | 'container') => void;
};

function parseNodeId(
    el: XmlElement,
    type: 'cluster' | 'container',
    opts?: ParseNodeOptions,
): string {
    const value = el.attrs.id;
    if (value) return value;
    if (!opts?.generateMissingIds) {
        throw new DocumentXmlError(`<${el.tag}> is missing attribute id`, el.line);
    }
    const generated = type === 'cluster' ? id<Cluster>() : id<Container>();
    opts.onIdGenerated?.(generated, type);
    return generated;
}

function parseCluster(el: XmlElement, opts?: ParseNodeOptions): Cluster {
    const clusterId = parseNodeId(el, 'cluster', opts);
    const kind = (el.attrs.kind ?? 'text') as ClusterKind;
    if (!(ClusterKinds as readonly string[]).includes(kind)) {
        throw new DocumentXmlError(`invalid cluster kind ${String(kind)}`, el.line);
    }
    if (!onlyWhitespaceOrElements(el.children)) throw new DocumentXmlError('unexpected text in <cluster>', el.line);
    const children = elements(el.children);
    let sourceEl: XmlElement | undefined;
    let targetEl: XmlElement | undefined;
    for (const child of children) {
        if (child.tag === 'source') {
            if (sourceEl) throw new DocumentXmlError('duplicate <source> in <cluster>', child.line);
            sourceEl = child;
        } else if (child.tag === 'target') {
            if (targetEl) throw new DocumentXmlError('duplicate <target> in <cluster>', child.line);
            targetEl = child;
        } else {
            throw new DocumentXmlError(`unexpected <${child.tag}> in <cluster>`, child.line);
        }
    }
    const sourceBlocks = sourceEl ? parseBlocks(sourceEl) : [makeBlock()];
    const targetBlocks = targetEl ? parseBlocks(targetEl) : [makeBlock()];
    return makeCluster(sourceBlocks, targetBlocks, kind, clusterId as Cluster['attrs']['id']);
}

function parseContainer(el: XmlElement, opts?: ParseNodeOptions): Container {
    const containerId = parseNodeId(el, 'container', opts);
    const type = el.attrs.type;
    if (!ContainerType.is(type)) {
        throw new DocumentXmlError(`invalid container type ${String(type)}`, el.line);
    }
    if (!onlyWhitespaceOrElements(el.children)) throw new DocumentXmlError('unexpected text in <container>', el.line);
    const children = elements(el.children).map((child) => parseBlockNode(child, opts));
    return makeContainer(type, children, containerId as Container['attrs']['id']);
}

export function parseBlockNode(el: XmlElement, opts?: ParseNodeOptions): BlockNode {
    if (el.tag === 'cluster') return parseCluster(el, opts);
    if (el.tag === 'container') return parseContainer(el, opts);
    throw new DocumentXmlError(`expected <container> or <cluster>, found <${el.tag}>`, el.line);
}

export function escapeXmlText(text: string): string {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function escapeXmlAttr(text: string): string {
    return escapeXmlText(text).replaceAll('"', '&quot;');
}

function serializeInline(children: readonly PMNode[]): string {
    let out = '';
    for (const child of children) {
        if (child.isText) {
            let text = escapeXmlText(child.text ?? '');
            const emphasis = child.marks.some((m) => m.type === PaneSchema.marks.emphasis);
            const keyword = child.marks.some((m) => m.type === PaneSchema.marks.keyword);
            if (keyword) text = `<strong>${text}</strong>`;
            if (emphasis) text = `<em>${text}</em>`;
            out += text;
        } else if (child.type === PaneSchema.nodes.block) {
            out += serializeInline(child.children);
        } else {
            throw new Error(`cannot serialize inline node ${child.type.name}`);
        }
    }
    return out;
}

function indent(level: number): string {
    return '  '.repeat(level);
}

export type SerializeNodeOptions = {
    index?: number;
    includeIndices?: boolean;
    childIndexOffset?: number;
};

function indexAttribute(index: number | undefined): string {
    return index === undefined ? '' : ` index="${index}"`;
}

export function serializeNodeXml(node: BlockNode, level = 0, opts?: SerializeNodeOptions): string {
    const indexAttr = indexAttribute(opts?.index);
    if (isCluster(node)) {
        const source = node.child(0);
        const target = node.child(1);
        const sourceBlocks = source.children.map((b) => `<p>${serializeInline(b.children)}</p>`).join('');
        const targetBlocks = target.children.map((b) => `<p>${serializeInline(b.children)}</p>`).join('');
        return `${indent(level)}<cluster id="${escapeXmlAttr(node.attrs.id)}" kind="${escapeXmlAttr(node.attrs.kind)}"${indexAttr}>
${indent(level + 1)}<source>${sourceBlocks}</source>
${indent(level + 1)}<target>${targetBlocks}</target>
${indent(level)}</cluster>`;
    }
    if (isContainer(node)) {
        const childIndexOffset = opts?.childIndexOffset ?? 0;
        const inner = node.children.map((child, i) => serializeNodeXml(child as BlockNode, level + 1, {
            index: opts?.includeIndices ? childIndexOffset + i : undefined,
            includeIndices: opts?.includeIndices,
            childIndexOffset: 0,
        })).join('\n');
        if (node.childCount === 0) {
            return `${indent(level)}<container id="${escapeXmlAttr(node.attrs.id)}" type="${escapeXmlAttr(node.attrs.type)}"${indexAttr}></container>`;
        }
        return `${indent(level)}<container id="${escapeXmlAttr(node.attrs.id)}" type="${escapeXmlAttr(node.attrs.type)}"${indexAttr}>
${inner}
${indent(level)}</container>`;
    }
    throw new Error('unexpected node');
}

export function serializeDocumentXml(
    doc: Doc,
    opts?: { tag?: string, attrs?: Record<string, string>, includeIndices?: boolean, indexOffset?: number },
): string {
    const tag = opts?.tag ?? 'doc';
    const attrs = Object.entries(opts?.attrs ?? {})
        .map(([key, value]) => ` ${key}="${escapeXmlAttr(value)}"`)
        .join('');
    const indexOffset = opts?.indexOffset ?? 0;
    const inner = doc.children.map((child, i) => serializeNodeXml(child as BlockNode, 1, {
        index: opts?.includeIndices ? indexOffset + i : undefined,
        includeIndices: opts?.includeIndices,
        childIndexOffset: 0,
    })).join('\n');
    return inner === '' ? `<${tag}${attrs}></${tag}>` : `<${tag}${attrs}>\n${inner}\n</${tag}>`;
}

export function parseDocumentXml(xml: string): Doc {
    const roots = parseXml(xml);
    let nodes: BlockNode[];
    if (roots.length === 1 && (roots[0].tag === 'doc' || roots[0].tag === 'document')) {
        const root = roots[0];
        if (!onlyWhitespaceOrElements(root.children)) {
            throw new DocumentXmlError('unexpected text in document root', root.line);
        }
        nodes = elements(root.children).map((el) => parseBlockNode(el));
    } else {
        nodes = roots.map((el) => parseBlockNode(el));
    }
    const doc = makeDoc(nodes);
    const errors = validateDocument(doc);
    if (errors.length > 0) {
        throw new DocumentXmlError(errors.map((e) => `${e.code}: ${e.message}`).join('; '));
    }
    return doc;
}

export function makeDocumentDataFromXml(xml: string, source: import("./DocumentData.ts").SideMeta, target: import("./DocumentData.ts").SideMeta) {
    return {
        content: parseDocumentXml(xml),
        source,
        target,
    };
}
