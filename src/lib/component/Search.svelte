<script lang="ts">
  import { Memorized } from "#lib/details/Memorized.svelte.ts";
  import type { UnifiedDocumentContext } from "#lib/UnifiedDocumentContext.svelte.ts";
  import { ButtonStrip, ConfigRow, ConfigTable, StripItem, StripRadioItem } from "@the_dissidents/svelte-ui";
  import { findNext, findPrev, replaceAll, replaceCurrent, replaceNext, SearchQuery, setSearchState } from "prosemirror-search";
  import * as z from 'zod/v4-mini';
  import type UnifiedEditor from "./unifiedview/UnifiedEditor.svelte";
  import { _ } from "svelte-i18n";
  import type { Transaction } from "prosemirror-state";

  interface Props {
    context: UnifiedDocumentContext,
    editor?: UnifiedEditor
  }

  const { context = $bindable(), editor }: Props = $props();

  let searchPattern = $state('');
  let replacement = $state('');

  let regexp = Memorized.$('search-use-regexp', z.boolean(), false);
  let caseSensitive = Memorized.$('search-cases', z.boolean(), false);

  let view = $derived(editor?.view());
  let query = $derived(new SearchQuery({
    search: searchPattern,
    replace: replacement || undefined,
    caseSensitive: $caseSensitive,
    regexp: $regexp,
    literal: true,
  }));

  function setQuery() {
    if (!view) return;
    view.dispatch(setSearchState(view.state.tr, query));
  }

  function customDispatch(tr: Transaction) {
    if (!view) return;
    view.dispatch(tr);
    context.versionControl.addAttr({ label: $_('search.find-and-replace') });
  }
</script>

<h5>{$_('search.heading')}</h5>

<input type="text" placeholder={$_('search.term-placeholder')} bind:value={searchPattern} onchange={setQuery} />
<input type="text" placeholder={$_('search.replacement-placeholder')} bind:value={replacement} onchange={setQuery} />

<ConfigTable>
  <ConfigRow name={$_('search.find')}>
    <ButtonStrip>
      <StripItem disabled={!view || !query.valid}
        onclick={() => view ? findNext(view.state, customDispatch, view) : 0}
      >{$_('search.next')}</StripItem>
      <StripItem disabled={!view || !query.valid}
        onclick={() => view ? findPrev(view.state, customDispatch, view) : 0}
      >{$_('search.previous')}</StripItem>
    </ButtonStrip>
  </ConfigRow>
  <ConfigRow name={$_('search.replace')}>
    <ButtonStrip>
      <StripItem disabled={!view || !query.valid}
        onclick={() => view ? replaceCurrent(view.state, customDispatch, view) : 0}
      >{$_('search.current')}</StripItem>
      <StripItem disabled={!view || !query.valid}
        onclick={() => view ? replaceNext(view.state, customDispatch, view) : 0}
      >{$_('search.next')}</StripItem>
      <StripItem disabled={!view || !query.valid}
        onclick={() => view ? replaceAll(view.state, customDispatch, view) : 0}
      >{$_('search.all')}</StripItem>
    </ButtonStrip>
  </ConfigRow>
</ConfigTable>

<h5>{$_('search.settings')}</h5>
<label>
  <input type='checkbox' bind:checked={$regexp} onchange={setQuery}>
  {$_('search.use-regexp')}
</label>

<label>
  <input type='checkbox' bind:checked={$caseSensitive} onchange={setQuery}>
  {$_('search.case-sensitive')}
</label>
