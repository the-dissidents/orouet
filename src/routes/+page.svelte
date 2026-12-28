<script lang="ts">
  import { TextInitialIcon, GitGraphIcon, FlaskConicalIcon, SearchIcon } from '@lucide/svelte';
  import { ButtonStrip, Resizer, StripItem, StripRadioItem, Tooltip } from '@the_dissidents/svelte-ui';

  import { DocumentContext } from '#lib/DocumentContext.svelte.ts';
  import { documentNodes, enclosingCluster, enclosingSide, isCluster, PaneSchema } from '#lib/Schema.ts';
  import { Backend } from '#lib/Backend.ts';
  import { AgentService } from '#lib/agent/Service.ts';
  import { startAgentBridge } from '#lib/agent/Bridge.ts';
  import { NodeSelection, type Selection } from 'prosemirror-state';

  import { Memorized } from '#lib/details/Memorized.svelte.ts';

  import Editor from '#lib/component/documentview/Editor.svelte';
  import DisplayOptions from '#lib/component/DisplayOptions.svelte';
  import CommitGraph from '#lib/component/graph/CommitGraph.svelte';
  import LocaleSelect from '#lib/component/LocaleSelect.svelte';

  import { _, locales } from 'svelte-i18n';
  import { locale, getTextDirection } from '#lib/I18n.ts';

  import { basename } from '@tauri-apps/api/path';
  import * as dialog from '@tauri-apps/plugin-dialog';
  import { fly } from 'svelte/transition';
  import * as z from "zod/v4-mini";

  locale.set('zh');

  $effect(() => {
    const lang = $locale ?? 'en';
    document.documentElement.lang = lang;
    document.documentElement.dir = getTextDirection(lang);
  });

  import { onDestroy, onMount } from 'svelte';
  import { wait } from '#lib/details/Util.ts';

  import text from '../data/kafka.txt?raw';
  import Search from '#lib/component/Search.svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { getVersion } from '@tauri-apps/api/app';

  let ctx = $state<DocumentContext>();

  let rightPane: HTMLElement | undefined = $state();
  let page: 'format' | 'graph' | 'test' | 'search' = $state('graph');

  let chosen: 'source' | 'target' = $state('source');
  let editor = $state<Editor>();

  const rightSize = Memorized.$('right-size', z.string(), '33vw');
  const selection = $derived(editor?.selection());

  type SelectionInfo = {
    pos: number;
    side: 'source' | 'target' | null;
    clusterIndex: number;
    clusterCount: number;
    blockIndex: number | null;
    blockCount: number | null;
    column: number | null;
    selectionLength: number | null;
  };
  const EMPTY_SELECTION_INFO: SelectionInfo = {
    pos: 0,
    side: null,
    clusterIndex: -1,
    clusterCount: 0,
    blockIndex: null,
    blockCount: null,
    column: null,
    selectionLength: null,
  };

  const selectionInfo = $derived.by<SelectionInfo>(() => {
    if (!ctx || !selection) return EMPTY_SELECTION_INFO;
    try {
      if (selection.$from.doc !== ctx.content) return EMPTY_SELECTION_INFO;
      return describeSelection(ctx, selection);
    } catch {
      return EMPTY_SELECTION_INFO;
    }
  });

  function describeSelection(dc: DocumentContext, sel: Selection): SelectionInfo {
    const doc = dc.content;
    const head = sel.$head;
    const focusPos = sel instanceof NodeSelection ? sel.from : sel.head;
    const cluster = enclosingCluster(doc, focusPos);
    const clusters = [...documentNodes(doc)].filter((p) => isCluster(p.node));
    const clusterIndex = cluster
      ? clusters.findIndex((p) => p.node.attrs.id === cluster.attrs.id)
      : -1;

    let sideNode = null;
    let sideDepth = 0;
    for (let depth = head.depth; depth > 0; depth--) {
      const node = head.node(depth);
      if (node.type === PaneSchema.nodes.source || node.type === PaneSchema.nodes.target) {
        sideNode = node;
        sideDepth = depth;
        break;
      }
    }
    const blockIndex = sideNode && head.parent.type === PaneSchema.nodes.block
      ? head.index(sideDepth)
      : null;
    const column = head.parent.type === PaneSchema.nodes.block ? head.parentOffset : null;
    const selectionLength = sel.empty
      ? null
      : sel.ranges.reduce((length, range) => length + doc.textBetween(range.$from.pos, range.$to.pos).length, 0);

    return {
      pos: head.pos,
      side: enclosingSide(doc, focusPos),
      clusterIndex,
      clusterCount: clusters.length,
      blockIndex,
      blockCount: sideNode?.childCount ?? null,
      column,
      selectionLength,
    };
  }

  let status = $state('ok');
  let path = $state('');

  let stopAgentBridge: (() => Promise<void>) | undefined;
  onMount(() => {
    let disposed = false;
    const service = new AgentService({
      getContext: () => ctx,
      setContext: (next, nextPath) => {
        ctx = next;
        path = nextPath ?? next.path ?? '';
      },
    });
    void startAgentBridge(service)
      .then((stop) => {
        if (disposed) void stop();
        else stopAgentBridge = stop;
      })
      .catch((error) => console.warn('failed to start agent bridge', error));
    return () => {
      disposed = true;
      const stop = stopAgentBridge;
      stopAgentBridge = undefined;
      void stop?.();
    };
  });

  async function init() {
    const version = await getVersion();
    await getCurrentWindow().setTitle(`orouët ${version}`);

    await Promise.all([
      wait(500),
      Memorized.init(),
    ]);
    ctx = await DocumentContext.createDemo(text.trim().split('\n\n'));
    ctx.source.language = ['de', null, null];
  }

  onDestroy(() => {
    Memorized.save();
    void ctx?.save().catch((e) => console.warn('failed to save on close', e));
  });

  async function load() {
    const filename = await dialog.open(
      { filters: [{ name: $_('msg.compressed-orouet-document'), extensions: ['orouet', 'orz', 'oro'] }] });
    if (!filename) return;

    try {
      await readFrom(filename);
      // Legacy .orz files are imported into memory; the next Save should
      // prompt for a new .orouet path rather than overwrite the archive.
      path = filename.endsWith('.orouet') ? filename : '';
    } catch (e) {
      status = $_('msg.error-reading-archive');
      console.warn(e);
    }
  }

  async function save() {
    if (!ctx) return;
    if (!path) {
      await saveAs();
      return;
    }
    try {
      await ctx.save();
      status = $_('msg.saved', { values: { file: path } });
    } catch (e) {
      status = `${$_('msg.error')}: ${e}`;
      console.warn(e);
    }
  }

  async function saveAs() {
    if (!ctx) return;
    const filename = await dialog.save(
      { filters: [{ name: $_('msg.compressed-orouet-document'), extensions: ['orouet'] }] });
    if (!filename) return;
    try {
      await ctx.saveAs(filename);
      path = filename;
      status = $_('msg.saved', { values: { file: filename } });
    } catch (e) {
      status = `${$_('msg.error')}: ${e}`;
      console.warn(e);
    }
  }

  async function readFrom(file: string) {
    // Keep any queued writes from the previous document out of the new
    // document's state before replacing the open connection.
    await ctx?.flush();
    if (file.endsWith('.orouet')) {
      ctx = await DocumentContext.open(file);
    } else {
      // Legacy .orz archives are imported into an in-memory SQLite document;
      // saving with a .orouet path persists them in the new format.
      const data = await Backend.readCompressed(file);
      ctx = await DocumentContext.importLegacy(JSON.parse(data));
    }
    status = $_('msg.opened', { values: { file } });
  }

</script>

<div class="container">
{#await init()}
  <div class="loading" out:fly>
    <div class="text">
      <div class="logo">orouët</div>
      <div>{$_('msg.loading-user-settings')}</div>
    </div>
  </div>
{/await}
  {#if ctx}
  <header id="titlebar">
    <div class="spacer" data-tauri-drag-region></div>
    <ButtonStrip>
      <StripItem onclick={load}>{$_('action.load')}</StripItem>
      <StripItem onclick={save}>{$_('action.save')}</StripItem>
      <StripItem onclick={saveAs}>{$_('action.save-as')}</StripItem>
      <StripItem onclick={() => console.log('# commits:', ctx!.commitCount)}>test</StripItem>
    </ButtonStrip>

    <span class="path" data-tauri-drag-region>
      {path !== '' ? await basename(path) : '未命名文档'}
    </span>
    <div class="grow" data-tauri-drag-region>
    </div>
  </header>
  <main class="page">
    {#key ctx}
      <Editor context={ctx} bind:this={editor} />
    {/key}
    <Resizer first={rightPane!} bind:value={$rightSize} reverse vertical useViewportFraction/>
    <div class="pane" bind:this={rightPane}>
      <ButtonStrip bind:selectValue={page} id='pageselector'>
        <Tooltip text='编辑历史' position='bottom'>
          <StripRadioItem value='graph'><GitGraphIcon /></StripRadioItem>
        </Tooltip>
        <Tooltip text='文本设置' position='bottom'>
          <StripRadioItem value='format'><TextInitialIcon /></StripRadioItem>
        </Tooltip>
        <Tooltip text='查找与替换' position='bottom'>
          <StripRadioItem value='search'><SearchIcon /></StripRadioItem>
        </Tooltip>
        <Tooltip text='测试' position='bottom'>
          <StripRadioItem value='test'><FlaskConicalIcon /></StripRadioItem>
        </Tooltip>
      </ButtonStrip>

      {#key ctx}
      <div class="tool" class:show={page == 'graph'}>
        <CommitGraph context={ctx} />
      </div>
      <div class="tool" class:show={page == 'search'}>
        <Search context={ctx} {editor} />
      </div>
      <div class="tool" class:show={page == 'format'}>
        <ButtonStrip bind:selectValue={chosen}>
          <StripRadioItem value='source'>{$_('source')}</StripRadioItem>
          <StripRadioItem value='target'>{$_('target')}</StripRadioItem>
        </ButtonStrip>

        <h5>语言</h5>
        <LocaleSelect bind:locale={ctx[chosen].language} />

        <DisplayOptions bind:value={ctx[chosen].options} />
        <textarea class="code"
          >{JSON.stringify(ctx.content.toJSON(), undefined, 2)}</textarea>
      </div>
      <div class="tool" class:show={page == 'test'}>
        <button onclick={() => {
          console.log('# commits:', ctx!.commitCount)
        }}>info</button>

        <select bind:value={$locale}>
          {#each $locales as l}
            <option value={l}>{l}</option>
          {/each}
        </select>
      </div>
      {/key}
    </div>
  </main>
  <footer>
    <div class="grow">{status}</div>
    {#if selection}
    <div class="border">
      <span class="label">IDX:</span> {selectionInfo.pos}
    </div>
    {#if selectionInfo.side}
      <div class="border">
        <span class="label">{$_(selectionInfo.side)}</span>
      </div>
    {/if}
    {#if selectionInfo.clusterIndex >= 0}
      <div class="border">
        <span class="label">{$_('status.cluster')}</span>{selectionInfo.clusterIndex + 1} / {selectionInfo.clusterCount}
      </div>
    {/if}
    {#if selectionInfo.blockIndex !== null}
      <div class="border">
        <span class="label">{$_('status.block')}</span>{selectionInfo.blockIndex + 1} / {selectionInfo.blockCount}
      </div>
    {/if}
      <div class={{border: selectionInfo.selectionLength !== null}}>
        <span class="label">{$_('status.column')}</span>{selectionInfo.column}
      </div>
      {#if selectionInfo.selectionLength !== null}
        <div>
          <span class="label">{$_('status.selection-length')}</span>{selectionInfo.selectionLength}
        </div>
      {/if}
    {/if}
  </footer>
  {/if}
</div>

<style lang="scss">
@use "@the_dissidents/svelte-ui/uchu.scss";
@use "../util.scss" as *;

.tool {
  display: none;

  &.show {
    display: contents;
  }
}

.loading {
  position: absolute;
  top: 0; left: 0; right: 0; bottom: 0;
  display: flex;
  align-items: center;
  z-index: 999;

  @include colors(background-color, white, black);

  font-family: 'Mluvka';
  text-align: center;

  .text {
    flex-grow: 1;

    .logo {
      font-size: 10em;
      padding-bottom: 0.5em;
    }
  }
}

#titlebar {
  height: 1lh;
  padding: 5px;
  display: flex;
  flex-direction: row;
  align-items: stretch;

  // border-bottom: 1px solid gray;

  .spacer {
    width: 200px;
  }
  .path {
    margin-left: 10px;
    font-weight: bold;
    font-size: 90%;
  }
}

header, footer {
  padding: 0;
  flex: 0 0 auto;
}

.pane {
  display: flex;
  flex-direction: column;
}

footer {
  display: flex;
  flex-direction: row;
  @include colors(background-color, uchu.$pink-2, uchu.$pink-9);

  div {
    padding: 0 10px;
    margin: 5px 0;
    line-height: 1.5;
    font-family: monospace;

    &.border {
      border-right: 1px solid palevioletred;
    }
  }

  span.label {
    opacity: 0.7;
  }
}

main {
  display: flex;
  flex-direction: row;
  padding: 0 10px 5px 10px;
  flex: 1;
  min-height: 0;

  & > div {
    min-height: 0;
  }
}

.container {
  display: flex;
  flex-direction: column;

  margin: 0;
  padding: 0;
  height: 100vh;
  max-height: 100vh;
  box-sizing: border-box;
}

:global #pageselector {
  margin: 0 0 0.5em 0;

  label .lucide {
    width: 1.75em;
    height: 1.75em;
    padding: 0.25em;
  }
}

textarea.code {
  flex-grow: 1;
  font-family: var(--mono-font-family);
  font-size: 90%;
}
</style>

