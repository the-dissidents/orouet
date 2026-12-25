import { Menu } from "@tauri-apps/api/menu";
import { NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { canContain, ClusterKind, ClusterKindCategories, ContainerTypes, type BlockNode, type Cluster, type Container, type ContainerType, type Doc } from "#lib/Schema.ts";
import { $_ } from "#lib/I18n.ts";

function selectNode(view: EditorView, pos: number) {
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    view.focus();
}

export async function openLeafMenu(view: EditorView, pos: number, node: Cluster) {
    const kind = node.attrs.kind;
    const changeKindTo = (next: ClusterKind) => {
        if (next === kind) return;
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            kind: next,
        }));
        view.focus();
    };

    const items = [
        ...ClusterKindCategories.common.map((value) => ({
            text: $_(`clusterkind.${value}`),
            checked: kind === value,
            enabled: kind !== value,
            action: () => changeKindTo(value),
        })),
        { item: 'Separator' as const },
        ...Object.entries(ClusterKindCategories)
            .filter(([category]) => category !== 'common')
            .map(([category, values]) => ({
                text: $_(`clusterkind.category.${category}`),
                items: values.map((value) => ({
                    text: $_(`clusterkind.${value}`),
                    checked: kind === value,
                    enabled: kind !== value,
                    action: () => changeKindTo(value),
                })),
            })),
        { item: 'Separator' as const },
        {
            text: $_('nodeaction.select'),
            action: () => selectNode(view, pos),
        },
    ];

    (await Menu.new({ items })).popup();
}

function canChangeContainerType(view: EditorView, pos: number, node: Container, next: ContainerType): boolean {
    if (next === node.attrs.type) return false;
    const $pos = view.state.doc.resolve(pos);
    const parent = $pos.parent;
    const candidate = node.type.create({ ...node.attrs, type: next }) as Container;
    if (parent.type.name !== 'doc' && parent.type.name !== 'container') return false;
    if (!canContain(parent as Doc | Container, candidate as BlockNode)) return false;
    for (const child of node.children) {
        if (!canContain(candidate, child as unknown as BlockNode)) return false;
    }
    return true;
}

export async function openContainerMenu(view: EditorView, pos: number, node: Container) {
    const current = node.attrs.type;
    const changeTypeTo = (next: ContainerType) => {
        if (!canChangeContainerType(view, pos, node, next)) return;
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            type: next,
        }));
        view.focus();
    };

    const types = ContainerTypes.filter((type) => type !== 'list_item' && type !== 'note_item');
    const items = [
        ...types.map((type) => ({
            text: $_(`containertype.${type}`),
            checked: current === type,
            enabled: canChangeContainerType(view, pos, node, type),
            action: () => changeTypeTo(type),
        })),
        { item: 'Separator' as const },
        {
            text: $_('nodeaction.select'),
            action: () => {
                selectNode(view, pos);
            },
        },
    ];

    (await Menu.new({ items })).popup();
}
