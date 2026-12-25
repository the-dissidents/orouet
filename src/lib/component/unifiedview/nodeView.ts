import type { Node } from "prosemirror-model";
import type { EditorView, NodeView, NodeViewConstructor } from "prosemirror-view";
import { mount, unmount } from "svelte";
import type { NodeViewProps } from "#lib/details/NodeView.svelte.ts";

type NodeViewExports = Record<string, any>;

export function createUnifiedNodeView<
    Props extends Record<string, any>,
    Exports extends NodeViewExports = NodeViewExports,
>(
    component: Parameters<typeof mount<Props, Exports>>[0],
    props: Omit<Props, keyof NodeViewProps>,
): NodeViewConstructor {
    class UnifiedNodeView implements NodeView {
        readonly dom = document.createElement('div');
        readonly component: Exports;
        readonly $props: Props & NodeViewProps;

        constructor(node: Node, view: EditorView, getPos: () => number | undefined) {
            this.dom.className = `unified-node-root ${node.type.name}-root`;
            const state = $state({ ...props, node, view, getPos } as Props & NodeViewProps);
            this.$props = state;
            this.component = mount(component, { target: this.dom, props: state }) as Exports;
        }

        get contentDOM() {
            const element = this.dom.querySelector('[data-node-view-content]');
            return (element as HTMLElement | null) ?? undefined;
        }

        update(node: Node) {
            this.$props.node = node;
            return true;
        }

        destroy() {
            void unmount(this.component);
        }
    }

    return (node, view, getPos) => new UnifiedNodeView(node, view, getPos);
}
