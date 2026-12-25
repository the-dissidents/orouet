<script lang="ts">
  import { Debug } from "#lib/details/Util.ts";
  import type { NodeViewProps } from "#lib/details/NodeView.svelte.ts";
  import { containerAncestorCount, PaneSchema, type Cluster, type Doc } from "#lib/Schema.ts";
  import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
  import { FeatherIcon, Heading1Icon, Heading2Icon, Heading3Icon, Heading4Icon, Heading5Icon, Heading6Icon, MegaphoneIcon, QuoteIcon, SpotlightIcon, TextAlignStartIcon } from "@lucide/svelte";
  import NodeViewContent from "#lib/details/NodeViewContent.svelte";
  import { openLeafMenu } from "./menus";
  import { _ } from "svelte-i18n";

  interface Props extends NodeViewProps {
    node: Cluster;
    dc: UnifiedDocumentContext;
  }

  const { node, view, getPos, dc }: Props = $props();
  $effect(() => Debug.assert(node.type === PaneSchema.nodes.cluster));

  const kind = $derived(node.attrs.kind);
  const active = $derived(dc.currentCluster === node.attrs.id);
  const depth = $derived.by(() => {
    const pos = getPos();
    return pos === undefined ? 0 : containerAncestorCount(view.state.doc as Doc, pos);
  });
</script>

<div class="cluster-row" data-kind={kind} style="--depth: {depth}">
  <div class="gutter" class:current={active} contenteditable="false">
    <div class="gutter-inner">
      <button
        type="button"
        class="gutter-button"
        title={$_(`clusterkind.${kind}`)}
        onclick={(event) => {
          event.preventDefault();
          const pos = getPos();
          if (pos !== undefined) void openLeafMenu(view, pos, node);
        }}
      >
        {#if kind === 'h1'}
          <Heading1Icon />
        {:else if kind === 'h2'}
          <Heading2Icon />
        {:else if kind === 'h3'}
          <Heading3Icon />
        {:else if kind === 'h4'}
          <Heading4Icon />
        {:else if kind === 'h5'}
          <Heading5Icon />
        {:else if kind === 'h6'}
          <Heading6Icon />
        {:else if kind === 'blockquote'}
          <QuoteIcon />
        {:else if kind === 'text'}
          <TextAlignStartIcon />
        {:else if kind === 'speaker'}
          <MegaphoneIcon />
        {:else if kind === 'stage-direction'}
          <SpotlightIcon />
        {:else if kind === 'poetry'}
          <FeatherIcon />
        {:else}
          {kind satisfies never}
        {/if}
      </button>
    </div>
  </div>
  <NodeViewContent class="cluster-content" />
</div>

<style lang="scss">
  .cluster-row {
    display: contents;
  }

  .gutter {
    grid-column: 1;
    display: flex;
    justify-content: flex-end;
    align-self: stretch;
    margin: 3px 0;
    border-right: 2px solid transparent;
    user-select: none;

    &.current {
      border-right-color: var(--accent1-border-light);
    }
  }

  .gutter-inner {
    align-self: flex-start;
    position: sticky;
    top: 0;
    display: flex;
    justify-content: flex-end;
    padding: 4px 4px 0 0;
  }

  .gutter-button {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 2px;
    background: transparent;
    box-shadow: none;
    color: gray;

    :global(.lucide) {
      width: 16px;
      height: 16px;
    }

    &:hover {
      color: var(--accent1-border);
    }
  }
</style>
