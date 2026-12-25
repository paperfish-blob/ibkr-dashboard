<script lang="ts">
  /**
   * A position's journal: one-click tags per group (Setup, Mistakes, Plan)
   * and a free-text note, saved as you click and type. Sits under the
   * Transactions table in PositionDetailView, so the side panel and the
   * full page both have it.
   *
   * A tag added here with "+ tag" joins its group for good, so it's offered
   * on every position after. The tags themselves are set up on the
   * Positions Journal page ("Edit tags"). A group with a hint (Plan: "followed it?") is
   * a fixed set of answers, drawn as a segmented control with no "+ tag".
   */
  import { onDestroy, untrack } from "svelte";
  import { journalKey, type JournalGroup, type Position } from "$lib/api";
  import {
    addJournalTag,
    ensureJournal,
    entryOf,
    journal,
    journalError,
    journalSave,
    setJournalEntry,
    toggleTag,
  } from "$lib/journal";

  interface Props {
    position: Position;
  }
  let { position }: Props = $props();

  void ensureJournal();

  // An archived tag isn't offered, unless this position already has it --
  // then it shows (on), so it can still be taken off.
  const shown = (g: JournalGroup) => g.tags.filter((t) => !t.archived || entry.tags.includes(t.id));

  const key = $derived(journalKey(position));
  const entry = $derived(entryOf($journal, key));
  const groups = $derived($journal?.groups ?? []);

  // The note is edited locally and saved a moment after typing stops (or on
  // leaving the box, or on moving to another position), not per keystroke.
  const NOTE_DELAY_MS = 600;
  let note = $state("");
  let noteKey = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let typing = $state(false);

  function flushNote() {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    typing = false;
    const k = noteKey;
    const current = entryOf($journal, k);
    if (current.note !== note) void setJournalEntry(k, current.tags, note);
  }

  // A new position (stepping through the side panel), or the journal
  // arriving: save what was typed for the old one, then show this one's.
  const loaded = $derived($journal !== null);
  $effect(() => {
    const k = key;
    const ready = loaded;
    untrack(() => {
      if (k === noteKey && timer !== null) return;
      flushNote();
      noteKey = k;
      if (ready) note = entryOf($journal, k).note;
    });
  });

  function onNoteInput() {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flushNote, NOTE_DELAY_MS);
    typing = true;
  }

  function onNoteKeydown(e: KeyboardEvent) {
    // Escape leaves the box rather than closing the panel or page.
    if (e.key === "Escape") {
      e.preventDefault();
      (e.currentTarget as HTMLTextAreaElement).blur();
    }
  }

  onDestroy(flushNote);

  function pick(id: string) {
    flushNote();
    void setJournalEntry(key, toggleTag(entry.tags, id, groups), note);
  }

  // "+ tag": which group's box is open, and what's typed in it.
  let adding = $state<string | null>(null);
  let newName = $state("");

  function openAdd(g: JournalGroup) {
    adding = g.id;
    newName = "";
  }

  async function commitAdd(g: JournalGroup) {
    const name = newName.trim();
    adding = null;
    if (!name) return;
    const tag = await addJournalTag(g.id, name);
    if (tag && !entry.tags.includes(tag.id)) pick(tag.id);
  }

  function onAddKeydown(e: KeyboardEvent, g: JournalGroup) {
    if (e.key === "Enter") {
      e.preventDefault();
      void commitAdd(g);
    } else if (e.key === "Escape") {
      e.preventDefault();
      adding = null;
    }
  }

  function focusOnMount(el: HTMLInputElement) {
    el.focus();
  }

  const status = $derived(
    $journalSave === "error" ? "error" : $journalSave === "saving" || typing ? "saving" : "saved",
  );
</script>

<div class="jhead">
  <span class="jtitle">Journal</span>
  {#if $journal}
    <span class="jright">
      <span class="status {status}" aria-live="polite">
        <span class="sdot"></span>{status === "error" ? "Couldn't save" : status === "saving" ? "Saving…" : "Saved"}
      </span>
      <a class="edit" href="/positions/journal" title="Set up the tags on the Positions Journal page">Edit tags</a>
    </span>
  {/if}
</div>

{#if $journalError && !$journal}
  <div class="jbody err">Couldn't load the journal: {$journalError}</div>
{:else if !$journal}
  <div class="jbody dim">Loading…</div>
{:else}
  <div class="jbody">
    {#each groups as g (g.id)}
      <div class="jrow">
        <span class="jl">{g.name}</span>
        <span class="jc">
          {#if g.hint}
            <span class="seg" role="group" aria-label={g.name}>
              {#each shown(g) as t (t.id)}
                <button
                  type="button"
                  style:--c={t.color || null}
                  class:on={entry.tags.includes(t.id)}
                  aria-pressed={entry.tags.includes(t.id)}
                  title={t.meaning || undefined}
                  onclick={() => pick(t.id)}
                >
                  {t.name}
                </button>
              {/each}
            </span>
            <span class="jhint">{g.hint}</span>
          {:else}
            {#each shown(g) as t (t.id)}
              <button
                type="button"
                class="tchip"
                style:--c={t.color || null}
                title={t.meaning || undefined}
                class:on={entry.tags.includes(t.id)}
                aria-pressed={entry.tags.includes(t.id)}
                onclick={() => pick(t.id)}>{t.name}</button
              >
            {/each}
            {#if adding === g.id}
              <input
                class="addin"
                bind:value={newName}
                placeholder="New {g.name.toLowerCase()} tag"
                aria-label="New {g.name} tag"
                maxlength="40"
                use:focusOnMount
                onkeydown={(e) => onAddKeydown(e, g)}
                onblur={() => void commitAdd(g)}
              />
            {:else}
              <button type="button" class="tchip add" onclick={() => openAdd(g)} title="Add a {g.name} tag, offered on every position">+ tag</button>
            {/if}
          {/if}
        </span>
      </div>
    {/each}
    <textarea
      class="ta"
      rows="5"
      bind:value={note}
      oninput={onNoteInput}
      onblur={flushNote}
      onkeydown={onNoteKeydown}
      aria-label="Note on this position"
      placeholder="Why you took it, how you managed it, what you'd do differently…"
    ></textarea>
  </div>
{/if}

<style>
  .jhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    border-bottom: 1px solid var(--border-05);
  }
  .jtitle {
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .jright {
    display: inline-flex;
    align-items: center;
    gap: 12px;
  }
  .edit {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .sdot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--up);
  }
  .status.saving .sdot {
    background: var(--dim-35);
  }
  .status.error {
    color: var(--dn);
  }
  .status.error .sdot {
    background: var(--dn);
  }
  .jbody {
    padding: 10px 12px 12px;
  }
  .jbody.dim {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .jbody.err {
    font-size: var(--text-xs);
    color: var(--dn);
  }
  .jrow {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 8px;
  }
  .jl {
    width: 62px;
    flex: none;
    padding-top: 4px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .jc {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .tchip {
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    padding: 3px 9px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-12);
    background: var(--surface);
    color: var(--dim-70);
    cursor: pointer;
    white-space: nowrap;
  }
  .tchip:hover {
    border-color: var(--accent);
  }
  /* A tag's own colour (from the Positions Journal page) when picked. */
  .tchip.on {
    background: var(--c, var(--accent));
    border-color: var(--c, var(--accent));
    color: var(--on-ink);
  }
  .tchip.add {
    border-style: dashed;
    color: var(--dim-55);
  }
  .addin {
    font: inherit;
    font-size: var(--text-xs);
    width: 130px;
    padding: 3px 9px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--accent);
    outline: none;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--border-12);
    border-radius: 6px;
    overflow: hidden;
  }
  .seg button {
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    padding: 3px 10px;
    border: none;
    border-left: 1px solid var(--border-08);
    background: var(--surface);
    color: var(--dim-60);
    cursor: pointer;
  }
  .seg button:first-child {
    border-left: none;
  }
  .seg button.on {
    background: var(--c, var(--ink));
    color: var(--on-ink);
  }
  .jhint {
    font-size: var(--text-xs);
    color: var(--dim-55);
    margin-left: 4px;
  }
  .ta {
    display: block;
    width: 100%;
    margin-top: 4px;
    resize: vertical;
    font: inherit;
    font-size: var(--text-sm);
    line-height: 1.55;
    color: var(--ink);
    border: 1px solid var(--border-12);
    border-radius: 7px;
    padding: 8px 10px;
    background: var(--surface-02);
    outline: none;
  }
  .ta:focus {
    border-color: var(--accent);
    background: var(--surface);
  }
</style>
