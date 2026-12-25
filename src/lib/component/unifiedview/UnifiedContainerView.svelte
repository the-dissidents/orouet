<script lang="ts">
  import type { NodeViewProps } from "#lib/details/NodeView.svelte.ts";
  import { containerAncestorCount, PaneSchema, type Container, type Doc } from "#lib/Schema.ts";
  import { FileTextIcon, ListIcon, MessagesSquareIcon, NotebookPenIcon, QuoteIcon } from "@lucide/svelte";
  import NodeViewContent from "#lib/details/NodeViewContent.svelte";
  import { openContainerMenu } from "./menus";
  import { _ } from "svelte-i18n";

  interface Props extends NodeViewProps {
    node: Container;
  }

  const { node, view, getPos }: Props = $props();
  const type = $derived(node.attrs.type);
  const transparent = $derived(type === 'list_item' || type === 'note_item');
  const depth = $derived.by(() => {
    const pos = getPos();
    return pos === undefined ? 0 : containerAncestorCount(view.state.doc as Doc, pos);
  });
  const label = $derived($_(`containertype.${type}`));
</script>

<div class="container-view" data-container-type={type} style="--depth: {depth}">
  {#if !transparent}
    <div class="container-header">
      <div class="gutter" contenteditable="false">
        <button
          type="button"
          class="gutter-button"
          title={label}
          onclick={(event) => {
            event.preventDefault();
            const pos = getPos();
            if (pos !== undefined) void openContainerMenu(view, pos, node);
          }}
        >
          {#if type === 'blockquote'}
            <QuoteIcon />
          {:else if type === 'list'}
            <ListIcon />
          {:else if type === 'dialogue'}
            <MessagesSquareIcon />
          {:else if type === 'notes'}
            <NotebookPenIcon />
          {:else if type === 'section'}
            <FileTextIcon />
          {:else}
            <FileTextIcon />
          {/if}
        </button>
      </div>
      <div class="container-label" aria-hidden="true">{label}</div>
    </div>
  {/if}
  <NodeViewContent class="container-content" />
</div>

<style lang="scss">
  .container-view {
    display: contents;
  }

  .container-header {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
    align-items: start;
    min-height: 1.2em;
  }

  .gutter {
    grid-column: 1;
    display: flex;
    justify-content: flex-end;
    align-items: flex-start;
    padding: 2px 4px 0 0;
    user-select: none;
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

  .container-label {
    grid-column: 2 / -1;
    padding-left: calc(var(--depth, 0) * 1em);
    color: gray;
    font-size: 0.78em;
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms;
  }

  .container-header:hover .container-label {
    opacity: 0.55;
  }
</style>
