<script lang="ts">
  /**
   * The Positions Journal page's drawer for one tag, or a new one: its
   * name, group, colour and meaning, saved together; and archive / restore,
   * merge into another tag of its group, move up / down, and delete (only
   * offered for a tag no position has) -- each applied straight away.
   */
  import { get } from "svelte/store";
  import { api, type JournalGroup, type JournalResponse, type JournalTag, type JournalTagPatch } from "$lib/api";
  import { changeJournal, journal } from "$lib/journal";
  import JournalDrawer from "./JournalDrawer.svelte";

  interface Props {
    groups: JournalGroup[];
    palette: string[];
    /** The tag being edited, or null for a new one. */
    tag: JournalTag | null;
    /** Its group -- for a new tag, the one to start in. */
    groupId: string;
    /** How many positions (any year) have it -- delete waits for 0. */
    uses: number;
    /** A line of how it did, e.g. "12 positions · 33% win · +$410.20". */
    stats?: string;
    onClose: () => void;
    /** After a new tag is made, to switch the drawer to it. */
    onCreated?: (id: string) => void;
  }
  let { groups, palette, tag, groupId, uses, stats = "", onClose, onCreated }: Props = $props();

  const group = $derived(groups.find((g) => g.id === groupId));

  function unusedColor(gid: string): string {
    const used = new Set(groups.find((g) => g.id === gid)?.tags.map((t) => t.color));
    return palette.find((c) => !used.has(c)) ?? palette[0] ?? "";
  }

  // The form, reset whenever a different tag (or "new") is opened.
  let name = $state("");
  let gid = $state("");
  let color = $state("");
  let meaning = $state("");
  let mergeInto = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  let openedFor = "";
  $effect(() => {
    const key = tag ? tag.id : `new:${groupId}`;
    if (key === openedFor) return;
    openedFor = key;
    name = tag?.name ?? "";
    gid = groupId;
    color = tag?.color || unusedColor(groupId);
    meaning = tag?.meaning ?? "";
    mergeInto = "";
    error = null;
  });

  const dirty = $derived(
    !tag ? name.trim() !== "" : name.trim() !== tag.name || gid !== groupId || color !== tag.color || meaning.trim() !== tag.meaning,
  );
  const mergeTargets = $derived(group?.tags.filter((t) => t.id !== tag?.id) ?? []);
  const index = $derived(group && tag ? group.tags.findIndex((t) => t.id === tag.id) : -1);

  async function run(call: () => Promise<JournalResponse>): Promise<boolean> {
    busy = true;
    error = await changeJournal(call);
    busy = false;
    return error === null;
  }

  async function save() {
    if (!dirty || busy) return;
    if (!tag) {
      const wanted = name.trim().replace(/\s+/g, " ").toLowerCase();
      if (await run(() => api.addJournalTag(gid, name, color, meaning))) {
        // The new tag is the group's one by that name.
        const made = get(journal)?.groups.find((g) => g.id === gid)?.tags.find((t) => t.name.toLowerCase() === wanted);
        if (made) onCreated?.(made.id);
      }
      return;
    }
    const patch: JournalTagPatch = {};
    if (name.trim() !== tag.name) patch.name = name;
    if (gid !== groupId) patch.group = gid;
    if (color !== tag.color) patch.color = color;
    if (meaning.trim() !== tag.meaning) patch.meaning = meaning;
    await run(() => api.updateJournalTag(tag.id, patch));
  }

  async function move(delta: -1 | 1) {
    if (!group || !tag || index < 0) return;
    const ids = group.tags.map((t) => t.id);
    const j = index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    await run(() => api.reorderJournalTags(group.id, ids));
  }

  async function merge() {
    if (!tag || !mergeInto) return;
    const target = mergeTargets.find((t) => t.id === mergeInto);
    if (await run(() => api.mergeJournalTag(tag.id, mergeInto))) {
      if (target) onCreated?.(target.id);
    }
  }

  async function remove() {
    if (!tag || uses > 0) return;
    if (await run(() => api.deleteJournalTag(tag.id))) onClose();
  }

</script>

<JournalDrawer title={tag ? "Edit tag" : "New tag"} {onClose} onSubmit={save}>

  <label for="jt-name">Name</label>
  <input id="jt-name" class="inp" bind:value={name} maxlength="40" placeholder="e.g. VCP base" />

  <label for="jt-group">Group</label>
  <select id="jt-group" class="inp" bind:value={gid}>
    {#each groups as g (g.id)}<option value={g.id}>{g.name}</option>{/each}
  </select>

  <span class="lbl">Colour</span>
  <span class="sws" role="radiogroup" aria-label="Colour">
    {#each palette as c (c)}
      <button
        type="button"
        class="sw"
        class:on={c === color}
        style:background={c}
        role="radio"
        aria-checked={c === color}
        aria-label="Colour {c}"
        onclick={() => (color = c)}
      ></button>
    {/each}
  </span>

  <label for="jt-meaning">Meaning <span class="opt">optional, shown on hover</span></label>
  <input id="jt-meaning" class="inp" bind:value={meaning} maxlength="120" placeholder="e.g. Bought well above the trigger" />

  {#if error}<div class="err">{error}</div>{/if}

  <div class="row end">
    {#if !tag}<button type="button" class="btn ghost" onclick={onClose}>Cancel</button>{/if}
    <button type="button" class="btn" disabled={!dirty || busy} onclick={save}>{tag ? "Save" : "Add tag"}</button>
  </div>

  {#if tag}
    {#if stats}<div class="stat">{stats}</div>{/if}

    <div class="sep"></div>
    <div class="row">
      <button type="button" class="btn ghost" disabled={busy} onclick={() => run(() => api.updateJournalTag(tag.id, { archived: !tag.archived }))}>
        {tag.archived ? "Restore" : "Archive"}
      </button>
      <span class="sp"></span>
      <button type="button" class="btn ghost sq" disabled={busy || index <= 0} onclick={() => move(-1)} aria-label="Move up" title="Move up">↑</button>
      <button
        type="button"
        class="btn ghost sq"
        disabled={busy || !group || index < 0 || index >= group.tags.length - 1}
        onclick={() => move(1)}
        aria-label="Move down"
        title="Move down">↓</button
      >
    </div>
    <div class="note">
      {tag.archived
        ? "Archived: not offered on new positions; kept on the ones that have it."
        : "Archive hides it from the Journal card, and keeps it on old trades."}
    </div>

    {#if mergeTargets.length}
      <span class="lbl">Merge into</span>
      <div class="row">
        <select class="inp grow" bind:value={mergeInto} aria-label="Merge into">
          <option value="">Pick a {group?.name} tag…</option>
          {#each mergeTargets as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </select>
        <button type="button" class="btn ghost" disabled={!mergeInto || busy} onclick={merge}>Merge</button>
      </div>
      <div class="note">Every position with {tag.name} gets the other tag instead, and {tag.name} is removed.</div>
    {/if}

    <div class="sep"></div>
    <div class="row">
      <button type="button" class="btn danger" disabled={uses > 0 || busy} onclick={remove}>Delete</button>
      <span class="note inline">
        {uses > 0 ? `${uses} position${uses === 1 ? " has" : "s have"} it: archive or merge it instead` : "No position has it"}
      </span>
    </div>
  {/if}
</JournalDrawer>

<style>
  .sws {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 2px 0;
  }
  .sw {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: none;
    cursor: pointer;
    padding: 0;
  }
  .sw.on {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 3.5px var(--ink);
  }
  .stat {
    margin-top: 8px;
    padding: 8px 10px;
    border-radius: 7px;
    background: var(--surface-04);
    font-size: var(--text-xs);
    line-height: 1.5;
  }
</style>
