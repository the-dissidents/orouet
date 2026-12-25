<script lang="ts">
  import { PaneSchema, enclosingSide, type Doc } from "#lib/Schema.ts";
  import type { NodeViewProps } from "#lib/details/NodeView.svelte.ts";
  import { Debug } from "#lib/details/Util.ts";
  import NodeViewContent from "#lib/details/NodeViewContent.svelte";
  import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";

  interface Props extends NodeViewProps {
    dc: UnifiedDocumentContext;
  }

  const { node, view, getPos, dc }: Props = $props();
  $effect(() => Debug.assert(node.type === PaneSchema.nodes.block));

  const side = $derived.by(() => {
    const pos = getPos();
    return pos === undefined ? null : enclosingSide(view.state.doc as Doc, pos);
  });
  const justify = $derived(side ? (side === 'source' ? dc.source.options.justify : dc.target.options.justify) : false);
</script>

<NodeViewContent
  contentsOnly={false}
  data-block
  style="text-align: {justify ? 'justify' : 'start'};"
/>
