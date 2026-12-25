<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { EditorState, NodeSelection, Plugin } from "prosemirror-state";
  import { EditorView } from "prosemirror-view";
  import { keymap } from "prosemirror-keymap";
  import { baseKeymap } from "prosemirror-commands";
  import { search } from "prosemirror-search";
  import { unbindEvents } from "@the_dissidents/svelte-ui";
  import { _ } from "svelte-i18n";

  import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
  import { enclosingSide, isCluster, PaneSchema, type Doc } from "#lib/Schema.ts";
  import { placeholder } from "#lib/component/documentview/Placeholder.ts";
  import { createUnifiedNodeView } from "./nodeView.svelte.ts";
  import UnifiedClusterView from "./UnifiedClusterView.svelte";
  import UnifiedContainerView from "./UnifiedContainerView.svelte";
  import UnifiedSideView from "./UnifiedSideView.svelte";
  import UnifiedBlockView from "./UnifiedBlockView.svelte";
  import { DebouncedTask } from "#lib/details/DebouncedTask.ts";
  import { computeDiff, generateMarkers, linearize, type LinearizationOptions, type VisualMarker } from "#lib/details/Richdiff.ts";
  import { diffPluginKey, diffVisualization } from "#lib/component/documentview/Diffview.ts";
  import { unifiedPasteHandler } from "./PasteHandler.ts";
  import { altArrowDown, altArrowUp, altBackspaceKey, altEnterKey, backspaceKey, emphasis, enterKey, gotoNextBlockIfAtEnd, gotoPrevBlockIfAtStart, indentSelected, jumpToOtherSide, keyword, nodeNavDown, nodeNavUp, outdentSelected, redo, selectAllInSide, selectParentNode, shiftEnterKey, undo } from "./commands";

  interface Props {
    context: UnifiedDocumentContext;
  }

  const { context: dc }: Props = $props();

  const GUTTER_WIDTH = 42;
  const DIVIDER_WIDTH = 1;

  let wrapper: HTMLElement | undefined = $state();
  let editorHost: HTMLElement | undefined = $state();
  let editorView: EditorView | undefined;
  let editorReady = $state(false);
  let diffTask: DebouncedTask<[]> | undefined;
  let diffGeneration = 0;
  let containerWidth = $state(0);
  let sourceFraction = $state(0.5);
  const me = {};

  const usableWidth = $derived(Math.max(0, containerWidth - GUTTER_WIDTH - DIVIDER_WIDTH));
  const sourceWidth = $derived(Math.max(100, usableWidth * sourceFraction));
  const resizerLeft = $derived(GUTTER_WIDTH + sourceWidth + DIVIDER_WIDTH / 2);

  async function applyDiff() {
    if (!editorView) return;
    const generation = ++diffGeneration;
    const cid = dc.currentDiffCommit;
    const currentDoc = editorView.state.doc;
    let markers: VisualMarker[] = [];
    if (cid) {
      try {
        const originalDoc = await dc.getDocAtCommit(cid);
        if (generation !== diffGeneration || !editorView || editorView.state.doc !== currentDoc) return;
        const opts: LinearizationOptions = { skipRootBoundary: true };
        markers = generateMarkers(computeDiff(
          linearize(originalDoc, opts),
          linearize(currentDoc, opts),
        ));
      } catch (error) {
        console.warn('failed to compute document diff', error);
        markers = [];
      }
    }
    if (generation !== diffGeneration || !editorView) return;
    editorView.dispatch(editorView.state.tr.setMeta(diffPluginKey, markers));
  }

  $effect(() => {
    dc.currentDiffCommit;
    dc.content;
    if (!editorReady) return;
    untrack(() => diffTask?.request());
  });

  function startResize(event: PointerEvent) {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const rect = wrapper?.getBoundingClientRect();
    if (!rect) return;
    const usable = Math.max(1, containerWidth - GUTTER_WIDTH - DIVIDER_WIDTH);

    const onMove = (ev: PointerEvent) => {
      const next = (ev.clientX - rect.left - GUTTER_WIDTH) / usable;
      sourceFraction = Math.min(0.85, Math.max(0.15, next));
    };
    const onUp = (ev: PointerEvent) => {
      if (handle.hasPointerCapture(ev.pointerId)) handle.releasePointerCapture(ev.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }

  const isolation = new Plugin({
    filterTransaction(tr) {
      if (!tr.selectionSet) return true;
      if (tr.selection instanceof NodeSelection) return true;
      const fromSide = enclosingSide(tr.doc as Doc, tr.selection.from);
      const toSide = enclosingSide(tr.doc as Doc, tr.selection.to);
      if (fromSide !== null && toSide !== null) return fromSide === toSide;
      if ((fromSide === null) !== (toSide === null)) return false;
      return true;
    },
  });

  function updateCurrentCluster(state: EditorState) {
    const selection = state.selection;
    let id: string | undefined;
    if (selection instanceof NodeSelection && isCluster(selection.node)) {
      id = selection.node.attrs.id as string;
    } else {
      const pos = docResolveClusterId(selection.from);
      id = pos;
    }
    dc.currentCluster = id as typeof dc.currentCluster;
  }

  function docResolveClusterId(pos: number): string | undefined {
    const doc = editorView?.state.doc ?? dc.content;
    const resolved = doc.resolve(pos);
    for (let depth = resolved.depth; depth > 0; depth--) {
      const node = resolved.node(depth);
      if (isCluster(node)) return node.attrs.id as string;
    }
    return undefined;
  }

  function dispatchTransaction(tr: import("prosemirror-state").Transaction) {
    if (!editorView) return;
    const next = editorView.state.apply(tr);
    editorView.updateState(next);

    updateCurrentCluster(next);

    if (tr.docChanged) {
      dc.content = next.doc as Doc;
      dc.onDocumentChanged.dispatch();
      if (!tr.getMeta('is_system')) {
        dc.addTransform(tr, { internal: true });
      }
    }
  }

  onMount(() => {
    if (!editorHost) return;
    if (!dc.content) return;

    diffTask = new DebouncedTask(() => void applyDiff(), 250);

    dc.onTransform.bind(me, (_, transform) => {
      if (!editorView) return;
      const tr = editorView.state.tr.setMeta('is_system', true);
      for (const step of transform.steps) tr.step(step);
      editorView.dispatch(tr);
    });

    editorView = new EditorView(editorHost, {
      state: EditorState.create({
        schema: PaneSchema,
        doc: dc.content,
        plugins: [
          isolation,
          keymap({
            "Enter": enterKey,
            "Shift-Enter": shiftEnterKey,
            "Backspace": backspaceKey,
            "ArrowLeft": gotoPrevBlockIfAtStart,
            "ArrowRight": gotoNextBlockIfAtEnd,
            "ArrowUp": nodeNavUp,
            "ArrowDown": nodeNavDown,
            "Alt-ArrowUp": altArrowUp,
            "Alt-ArrowDown": altArrowDown,
            "Alt-Enter": altEnterKey,
            "Alt-Backspace": altBackspaceKey,
            "Escape": selectParentNode,
            "Tab": indentSelected,
            "Shift-Tab": outdentSelected,
            "Mod-Alt-ArrowLeft": jumpToOtherSide,
            "Mod-Alt-ArrowRight": jumpToOtherSide,
            "Mod-a": selectAllInSide,
            "Mod-z": undo(dc),
            "Mod-y": redo(dc),
            "Mod-i": emphasis,
            "Mod-b": keyword,
          }),
          keymap(baseKeymap),
          placeholder(PaneSchema.nodes.block, () => $_('placeholderText')),
          search(),
          unifiedPasteHandler,
          diffVisualization([]),
        ],
      }),
      nodeViews: {
        cluster: createUnifiedNodeView(UnifiedClusterView, { dc }),
        container: createUnifiedNodeView(UnifiedContainerView, { dc }),
        source: createUnifiedNodeView(UnifiedSideView, { dc }),
        target: createUnifiedNodeView(UnifiedSideView, { dc }),
        block: createUnifiedNodeView(UnifiedBlockView, { dc }),
      },
      dispatchTransaction,
      attributes: { spellcheck: 'false' },
    });
    updateCurrentCluster(editorView.state);
    editorReady = true;
    diffTask.request();

    return () => {
      editorReady = false;
      diffGeneration++;
      diffTask?.cancel();
      diffTask = undefined;
      unbindEvents(me);
      editorView?.destroy();
      editorView = undefined;
    };
  });

  export function view() {
    return editorView;
  }

  export function selection() {
    return editorView?.state.selection;
  }

  export function activeSide(): 'source' | 'target' | null {
    if (!editorView) return null;
    return enclosingSide(editorView.state.doc as Doc, editorView.state.selection.from);
  }
</script>

<div class="unified-editor" bind:this={wrapper}>
  <div class="container" bind:clientWidth={containerWidth}>
    <div
      class="editor-host"
      bind:this={editorHost}
      style="--source-width: {sourceWidth}px;"
    ></div>
  </div>
  <div
    class="resizer"
    role="separator"
    aria-orientation="vertical"
    style="left: {resizerLeft}px;"
    onpointerdown={startResize}
  ></div>
</div>

<style lang="scss">
  @use "@the_dissidents/svelte-ui/uchu.scss";
  @use "../../../util.scss" as *;

  $gutter-width: 42px;
  $divider-width: 1px;

  .unified-editor {
    position: relative;
    display: flex;
    flex: 1 1 auto;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }

  .container {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .editor-host {
    flex: 1 1 auto;
    min-height: 100%;
    outline: none;
  }

  .resizer {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 20;
    width: 9px;
    margin-left: -4px;
    cursor: col-resize;
    touch-action: none;
    user-select: none;

    &::before {
      content: "";
      position: absolute;
      top: 0;
      bottom: 0;
      left: 4px;
      width: 1px;
      background-color: rgba(128, 128, 128, 0.3);
      transition: width 120ms, background-color 120ms;
    }

    &:hover::before {
      left: 3px;
      width: 3px;
      background-color: var(--accent1-border);
    }
  }

  :global(.ProseMirror.ProseMirror.ProseMirror) {
    display: grid;
    grid-template-columns: $gutter-width var(--source-width, 1fr) $divider-width minmax(0, 1fr);
    align-items: start;
    margin: 0;
    padding: 0 0 4em;
    border: none;
    outline: none;
    border-radius: 0;
    background-color: transparent;
    box-shadow: none;
    white-space: pre-wrap;
    font-size: 20px;
    line-height: normal;

    & ::selection {
      @include colors(background-color, pink, palevioletred);
    }
  }

  :global(.unified-node-root.cluster-root),
  :global(.unified-node-root.container-root) {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
  }

  :global(.unified-node-root.ProseMirror-selectednode) {
    @include colors(background-color, uchu.$pink-2, uchu.$pink-9);
    outline: 1px solid var(--accent1-border-light);
  }

  :global(.unified-node-root.side-root) {
    min-width: 0;
  }

  :global(.unified-node-root.source-root) {
    grid-column: 2;
    padding-right: 12px;
  }

  :global(.unified-node-root.target-root) {
    grid-column: 4;
    padding-left: 12px;
  }

  :global(.side-surface) {
    padding-left: calc(var(--depth, 0) * 1em);
    font-family: 'Text', 'Times New Roman', 'Text-Chinese', serif;
    font-size: 20px;
    font-weight: 400;
    text-autospace: normal;
    line-height: normal;
  }

  :global(.container-content),
  :global(.cluster-content) {
    display: contents;
  }

  :global([data-block]) {
    display: block;
    outline: none !important;
    border: 1px solid transparent;
    border-radius: 4px;
    padding: 5px 10px;
  }

  :global(.placeholder [data-block]::before) {
    @include colorvars(color, disabled-text);
    content: var(--placeholder-text);
    font-family: var(--ui-font-family);
    pointer-events: none;
  }

  :global(.cluster-row[data-kind="h1"] [data-block]) {
    font-weight: 600;
    font-size: 160%;
    letter-spacing: -0.015em;
    text-align: center !important;
  }
  :global(.cluster-row[data-kind="h2"] [data-block]) {
    font-weight: 600;
    font-size: 145%;
  }
  :global(.cluster-row[data-kind="h3"] [data-block]) {
    font-weight: 600;
    font-size: 130%;
  }
  :global(.cluster-row[data-kind="h4"] [data-block]) {
    font-weight: 600;
    font-size: 115%;
    text-align: center !important;
  }
  :global(.cluster-row[data-kind="h5"] [data-block]) {
    font-weight: 600;
    font-size: 100%;
    letter-spacing: 0.06em;
  }
  :global(.cluster-row[data-kind="h6"] [data-block]) {
    font-size: 87.5%;
    font-family: sans-serif;
    letter-spacing: 0.06em;
    font-weight: 500;
  }
  :global(.cluster-row[data-kind="speaker"] [data-block]) {
    font-variant: small-caps;
  }
  :global(.cluster-row[data-kind="stage-direction"] [data-block]) {
    font-style: italic;
    opacity: 0.8;
  }
  :global(.cluster-row[data-kind="poetry"] [data-block]) {
    text-indent: 2em hanging each-line;
  }
  :global(.cluster-row[data-kind="blockquote"] [data-block]) {
    margin-left: 0.3em;
    padding-left: 0.8em;
    border-left: 3px solid rgba(128, 128, 128, 0.4);
  }

  :global(.ProseMirror-search-match),
  :global(.ProseMirror-active-search-match) {
    border-radius: 2px;
    @include colors(--color, uchu.$red-3, uchu.$red-3);
    box-shadow: 0 0 0 1px var(--color);
  }
  :global(.ProseMirror-active-search-match) {
    @include colors(background-color, uchu.$pink-2, uchu.$red-7);
  }

  :global([data-block] .diff.insert) {
    @include colors(color, uchu.$blue-9, uchu.$blue-2);
    @include colors(background-color, uchu.$blue-1, uchu.$blue-9);
  }
  :global([data-block] .diff.delete) {
    @include colorvars(color, disabled-text);
    text-decoration: line-through;
    @include colors(background-color, uchu.$gray-2, uchu.$gray-9);
  }
  :global([data-block] .diff.insert.replace) {
    border-left: 0.75px solid;
    padding-left: 2px;
    @include colors(border-color, gray, gray);
  }
  :global([data-block] .diff.delete.replace) {
    border-right: 0.75px solid;
    padding-right: 2px;
    @include colors(border-color, gray, gray);
  }
  :global([data-block] .diff.update-marks) {
    text-decoration: dashed underline darkgreen;
    @include colors(text-decoration-color, uchu.$green-9, uchu.$green-3);
    text-underline-offset: 0.15em;
  }
  :global(.diff.block-insert),
  :global(.diff.block-delete) {
    display: inline-block;
    width: 0;
    height: 1.1em;
    margin-inline: 0.15em;
    vertical-align: middle;
  }
  :global(.diff.block-insert) { border-left: 2px solid seagreen; }
  :global(.diff.block-delete) { border-left: 2px solid firebrick; }

  :global(.container-view[data-container-type="blockquote"] .side-surface) {
    margin-left: 0.3em;
    padding-left: calc(var(--depth, 0) * 1em + 0.8em);
    border-left: 3px solid rgba(128, 128, 128, 0.4);
  }

  :global(.container-view[data-container-type="notes"] .side-surface) {
    font-size: 0.88em;
    opacity: 0.82;
  }

  :global(.container-view[data-container-type="list"] .side-surface) {
    padding-left: calc(var(--depth, 0) * 1em + 1.2em);
  }

  :global(.container-view[data-container-type="list_item"] .cluster-root:first-child .block-root:first-child > [data-block]::before) {
    content: "•  ";
    color: gray;
    margin-left: -1.2em;
    display: inline-block;
    width: 1.2em;
  }

  @mixin emphasisStyle($attr, $tag) {
    :global(.side-surface #{$tag}) {
      font-style: normal;
      font-weight: normal;
    }
    :global(.side-surface[#{$attr}="italic"] #{$tag}) { font-style: italic; }
    :global(.side-surface[#{$attr}="bold"] #{$tag}) { font-weight: bold; }
    :global(.side-surface[#{$attr}="smallcaps"] #{$tag}) { font-variant: small-caps; }
    :global(.side-surface[#{$attr}="underline"] #{$tag}) {
      text-decoration: underline;
      text-decoration-thickness: 1.5px;
      text-underline-offset: 0.2em;
    }
    :global(.side-surface[#{$attr}="mark"] #{$tag}) {
      text-emphasis: "•";
      text-emphasis-position: under;
    }
    :global(.side-surface[#{$attr}="gesperrt"] #{$tag}) {
      letter-spacing: 0.3em;
      padding-left: 0.3em;
    }
  }

  @include emphasisStyle(data-em, em);
  @include emphasisStyle(data-strong, strong);
</style>
