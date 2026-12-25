<script lang="ts" module>
  const boundary = Memorized.$('graph-boundary', BoundaryCondition, {
    delay: 500,
    fileSaved: true,
    focusedClusterChange: true,
  });
</script>

<script lang="ts">
  import { formatDateTimeList, formatFullDate } from "#lib/details/DateFormat.ts";
  import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
  import { graphLayout, type EdgeType, type GraphLayout } from "./Layout";
  import type { Commit } from "#lib/Backend.ts";
  import { Collapsible, unbindEvents } from "@the_dissidents/svelte-ui";
  import BoundarySelect from "./BoundarySelect.svelte";
  import { Memorized } from "#lib/details/Memorized.svelte.ts";
  import { BoundaryCondition } from "#lib/Boundary.ts";
  import type { Id } from "#lib/legacy/Schema.ts";
  import { Menu } from "@tauri-apps/api/menu";
  import { onDestroy, onMount } from "svelte";

  import { _ } from "svelte-i18n";

  const { context }: {
    context: UnifiedDocumentContext,
  } = $props();

  let boundaryReactive = $state(boundary.get());

  // Prevent the layout graph from being deeply reactive since it's only updated a a whole
  let layout = $state.raw<GraphLayout>({ nodes: [], edges: [] });

  const GRAPH_WINDOW = 2000;
  const RELAYOUT_DELAY = 150;

  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let disposed = false;

  // Debounced so graph updates align with the debounced backend writes
  // instead of re-querying once per keystroke.
  function scheduleRelayout() {
    if (disposed || scheduled !== undefined) return;
    scheduled = setTimeout(() => {
      scheduled = undefined;
      void relayout();
    }, RELAYOUT_DELAY);
  }

  async function relayout() {
    if (disposed) return;
    const ctx = context;
    if (!ctx?.versionControl) return;
    const current = ++generation;
    const condition = boundaryReactive;
    const extra: Id<Commit>[] = [ctx.currentCommitId];
    if (ctx.currentDiffCommit) extra.push(ctx.currentDiffCommit);
    const view = await ctx.versionControl.windowForGraph(
      condition, GRAPH_WINDOW, extra);
    if (disposed || current !== generation) return;

    layout = graphLayout({
      versionControl: view,
      currentCommitId: ctx.currentCommitId,
      currentDiffCommit: ctx.currentDiffCommit,
    });
  }

  const listener = {};
  onMount(() => {
    disposed = false;
    const ctx = context;
    if (!ctx?.versionControl) return;
    ctx.versionControl.onChanged.bind(listener, scheduleRelayout);
    ctx.onTransform.bind(listener, scheduleRelayout);
    scheduleRelayout();
    return () => {
      disposed = true;
      generation++;
      unbindEvents(listener);
      if (scheduled !== undefined) clearTimeout(scheduled);
      scheduled = undefined;
    };
  });

  const unsubscribeBoundary = boundary.subscribe((v) => {
    boundaryReactive = v;
    if (!disposed) scheduleRelayout();
  });
  onDestroy(unsubscribeBoundary);

  const X_STEP = 12; // Lane width
  const Y_STEP = 30; // Row height
  const RADIUS = 5;
  const PADDING = 25;

  const svgHeight = $derived(layout.nodes.length * Y_STEP + PADDING * 2);
  const dates = $derived(formatDateTimeList(
    layout.nodes.map((x) => new Date(x.commit.attrs.timestamp))))

  function generatePath(type: EdgeType, x1: number, y1: number, x2: number, y2: number): string {
    const startX = x1 * X_STEP + PADDING;
    const startY = y1 * Y_STEP + PADDING;
    const endX = x2 * X_STEP + PADDING;
    const endY = y2 * Y_STEP + PADDING;

    if (type == 'children') {
      if (startX === endX)
          return `M ${startX} ${startY} L ${endX} ${endY}`;

      // Add a smooth curve when jumping lanes
      const midY = Math.max((startY + endY) / 2, startY - (endX - startX) / 2);
      return `M ${startX} ${startY} C ${endX} ${startY}, ${endX} ${midY}, ${endX} ${endY}`;
    } else {
      return `M ${startX} ${startY} H ${7} V ${endY} H ${endX - RADIUS}`;
    }
  }

  async function onClickRow(id: Id<Commit>, c?: Commit) {
    const label = c ? c.attrs.label : $_('graph.initial-state');
    const m = await Menu.new({items: [
      ...(label ? [{
        text: label,
        enabled: false
      }] : []),
      ...(c ? [{
        text: $_('graph.time', { values: {t: formatFullDate(new Date(c.attrs.timestamp))} }),
        enabled: false
      }] : []),
      {
        item: 'Separator'
      },
      {
        text: $_('graph.revert-to-this'),
        enabled: id !== context.currentCommitId,
        action: () => {
          void context.revertTo(id).catch((e) => console.warn('revert failed', e));
        }
      },
      {
        text: $_('graph.compare'),
        enabled: id !== context.currentCommitId,
        checked: id == context.currentDiffCommit,
        action: () => {
          context.currentDiffCommit = (id == context.currentDiffCommit ? undefined : id);
          scheduleRelayout();
        }
      },
      {
        text: 'dump layout',
        action: () => console.log(layout)
      }
    ]});
    m.popup();
  }
</script>

<div class="graph-container">
  <svg height={svgHeight}>
    <defs>
      <!-- A marker to be used as an arrowhead -->
      <marker
        id="arrow"
        class="arrow"
        viewBox="0 0 6 10"
        refX="6"
        refY="5"
        markerWidth="5"
        markerHeight="5"
        orient="auto">
        <path d="M 0 0 L 6 5 L 0 10" fill="none" />
      </marker>
    </defs>

    {#each layout.nodes as node, i (node.commit.id)}
    {@const commit = node.commit}
      <foreignObject width="100%" height={Y_STEP}
          x='0' y={(node.y-0.5) * Y_STEP + PADDING}>
        <button tabindex="0" onclick={() => onClickRow(commit.id, commit)}>
          <span class="label" style:padding-left='{(node.maxX + 1) * X_STEP + RADIUS + PADDING}px'>
            {#if commit.type == 'root'}
              {$_('graph.initial-state')}
            {:else}
              {dates[i]}
              {#if commit.attrs.label}
                <span class="label">{commit.attrs.label}</span>
              {/if}
              {#if commit.attrs.fileSaved}
                <span class="remarks">{$_('boundary.fileSaved')}</span>
              {/if}
            {/if}
          </span>
        </button>
      </foreignObject>
    {/each}

    {#each layout.edges as edge}
      <path class="edge {edge.type}"
        d={generatePath(edge.type, edge.from.x, edge.from.y, edge.to.x, edge.to.y)} />
    {/each}

    {#each layout.nodes as node (node.commit.id)}
      <circle class={{node: true, current: node.commit.id == context.currentCommitId}} r={RADIUS}
        cx={node.x * X_STEP + PADDING}
        cy={node.y * Y_STEP + PADDING} />
    {/each}
  </svg>
</div>

<Collapsible header={$_('graph.boundary-display-options')}>
  <BoundarySelect bind:c={boundaryReactive} onChange={(b) => boundary.set(b)} />
</Collapsible>

<style lang="scss">
  @use "@the_dissidents/svelte-ui/uchu.scss";
  @use '../../../util.scss' as *;

  .graph-container {
    overflow-x: auto;
    font-family: sans-serif;
    flex-grow: 1;
  }

  svg {
    width: 100%;
  }

  .edge {
    fill: none;
    stroke-linejoin: round;
  }

  .children {
    stroke-width: 2;
    @include colorvars(stroke, accent2-back);
  }

  .merging {
    stroke-width: 1.5;
    @include colors(stroke, uchu.$blue-3, uchu.$blue-4);
    marker-end: url(#arrow);
  }

  .arrow {
    stroke-width: 2;
    @include colors(stroke, uchu.$blue-3, uchu.$blue-4);
  }

  .node {
    stroke-width: 2;

    @include colorvars(fill, accent2-back);
    @include colorvars(stroke, page-background);

    &.current {
      @include colorvars(fill, page-background);
      @include colorvars(stroke, accent2-back);
    }
  }

  foreignObject > button {
    display: flex;
    flex-direction: row;
    align-items: center;

    background-color: transparent;
    box-shadow: none;
    outline: none;

    border-radius: 3px;
    width: 100%;
    height: 100%;

    &:hover {
      border: none;
      @include colors(background-color, #0001, #0003);
    }
  }

  .label {
    font-size: var(--input-font-size);
    vertical-align: baseline;
  }

  .hash {
    font-family: monospace;
    @include colorvars(color, disabled-text);
  }

  .remarks {
    @include colorvars(color, disabled-text);
  }
</style>
