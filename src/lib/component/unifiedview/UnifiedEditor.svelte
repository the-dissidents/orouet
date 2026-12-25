<script lang="ts">
  import { onMount } from "svelte";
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
  import { unifiedPasteHandler } from "./PasteHandler.ts";
  import { altArrowDown, altArrowUp, altBackspaceKey, altEnterKey, backspaceKey, emphasis, enterKey, gotoNextBlockIfAtEnd, gotoPrevBlockIfAtStart, indentSelected, jumpToOtherSide, keyword, nodeNavDown, nodeNavUp, outdentSelected, redo, selectAllInSide, selectParentNode, shiftEnterKey, undo } from "./commands";

  interface Props {
    context: UnifiedDocumentContext;
  }

  const { context: dc }: Props = $props();

  let editorHost: HTMLElement | undefined = $state();
  let editorView: EditorView | undefined;
  const me = {};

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

    return () => {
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

<div class="container">
  <div
    class="editor-host"
    bind:this={editorHost}
    style="--gutter-width: 42px; --divider-width: 1px; --source-fr: 1fr; --target-fr: 1fr;"
  ></div>
</div>

<style lang="scss">
  @use "@the_dissidents/svelte-ui/uchu.scss";
  @use "../../../util.scss" as *;

  $gutter-width: 42px;
  $divider-width: 1px;

  .container {
    width: 100%;
    height: 100%;
    min-width: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .editor-host {
    outline: none;
  }

  :global(.ProseMirror) {
    display: grid;
    grid-template-columns: $gutter-width minmax(0, var(--source-fr)) $divider-width minmax(0, var(--target-fr));
    align-items: start;
    white-space: pre-wrap;
    font-size: 20px;
    padding-bottom: 4em;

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
    border-left: 1px solid rgba(128, 128, 128, 0.25);
  }

  :global(.side-surface) {
    padding-left: calc(var(--depth, 0) * 1em);
    font-family: 'Text', 'Times New Roman', 'Text-Chinese', serif;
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

  :global(.side-surface) {
    @include emphasisStyle(data-em, em);
    @include emphasisStyle(data-strong, strong);
  }
</style>
