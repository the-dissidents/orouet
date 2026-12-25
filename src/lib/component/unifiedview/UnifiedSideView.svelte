<script lang="ts">
  import type { NodeViewProps } from "#lib/details/NodeView.svelte.ts";
  import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
  import NodeViewContent from "#lib/details/NodeViewContent.svelte";

  interface Props extends NodeViewProps {
    dc: UnifiedDocumentContext;
  }

  const { node, dc }: Props = $props();
  const role = $derived(node.type.name as 'source' | 'target');
  const meta = $derived(role === 'source' ? dc.source : dc.target);
  const opts = $derived(meta.options);
  const lang = $derived(meta.language.filter((x) => !!x).join('-'));
</script>

<NodeViewContent
  class="side-surface"
  contentsOnly={false}
  data-side={role}
  lang={lang}
  style="
    font-variant-numeric: {opts.numericStyle}-nums;
    font-variant-ligatures:
      {opts.ligatures.common ? '' : 'no-'}common-ligatures
      {opts.ligatures.contextual ? '' : 'no-'}contextual-ligatures
      {opts.ligatures.discretionary ? '' : 'no-'}discretionary-ligatures
      {opts.ligatures.historical ? '' : 'no-'}historical-ligatures;
    hyphens: {opts.hyphenation ? 'auto' : 'manual'};
    text-align: {opts.justify ? 'justify' : 'start'};
  "
  data-em={opts.emphasisStyle}
  data-strong={opts.keywordStyle}
/>
