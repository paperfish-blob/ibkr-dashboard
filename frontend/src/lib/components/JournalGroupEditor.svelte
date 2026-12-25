<script lang="ts">
  /**
   * The Positions Journal page's drawer for one group, or a new one: its
   * name, whether a position can take one of its tags or any number, and a
   * hint. Delete is offered only while no position has any of its tags.
   */
  import { get } from "svelte/store";
  import { api, type JournalGroup, type JournalGroupPatch, type JournalResponse } from "$lib/api";
  import { changeJournal, journal } from "$lib/journal";
  import JournalDrawer from "./JournalDrawer.svelte";
  import SegToggle from "./SegToggle.svelte";

  interface Props {
    /** The group being edited, or null for a new one. */
    group: JournalGroup | null;
    /** How many positions (any year) have one of its tags. */
    uses: number;
    onClose: () => void;
    onCreated?: (id: string) => void;
  }
  let { group, uses, onClose, onCreated }: Props = $props();

  let name = $state("");
  let pick = $state<"one" | "any">("any");
  let hint = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  let openedFor = "";
  $effect(() => {
    const key = group?.id ?? "new";
    if (key === openedFor) return;
    openedFor = key;
    name = group?.name ?? "";
    pick = group?.pick ?? "any";
    hint = group?.hint ?? "";
    error = null;
  });

  const dirty = $derived(
    !group ? name.trim() !== "" : name.trim() !== group.name || pick !== group.pick || hint.trim() !== group.hint,
  );

  async function run(call: () => Promise<JournalResponse>): Promise<boolean> {
    busy = true;
    error = await changeJournal(call);
    busy = false;
    return error === null;
  }

  async function save() {
    if (!dirty || busy) return;
    if (!group) {
      if (await run(() => api.addJournalGroup(name, pick, hint))) {
        const groups = get(journal)?.groups ?? [];
        const made = groups[groups.length - 1];
        if (made) onCreated?.(made.id);
      }
      return;
    }
    const patch: JournalGroupPatch = {};
    if (name.trim() !== group.name) patch.name = name;
    if (pick !== group.pick) patch.pick = pick;
    if (hint.trim() !== group.hint) patch.hint = hint;
    await run(() => api.updateJournalGroup(group.id, patch));
  }

  async function remove() {
    if (!group || uses > 0) return;
    if (await run(() => api.deleteJournalGroup(group.id))) onClose();
  }

</script>

<JournalDrawer title={group ? "Edit group" : "New group"} {onClose} onSubmit={save}>

  <label for="jg-name">Name</label>
  <input id="jg-name" class="inp" bind:value={name} maxlength="30" placeholder="e.g. Market, Timeframe, Emotion" />

  <span class="lbl">Answers</span>
  <span class="seg">
    <SegToggle
      options={[{ label: "Pick one", value: "one" }, { label: "Pick any", value: "any" }]}
      active={pick}
      onChange={(v) => (pick = v as "one" | "any")}
    />
  </span>
  <div class="note">
    {pick === "one" ? "One tag of this group per position, like Setup." : "Any number of its tags on a position, like Mistakes."}
  </div>

  <label for="jg-hint">Hint <span class="opt">optional</span></label>
  <input id="jg-hint" class="inp" bind:value={hint} maxlength="40" placeholder="e.g. followed it?" />
  <div class="note">
    Shown beside the group in the Journal card. A pick-one group with a hint shows its tags as a row of buttons,
    like Plan's Yes / Partly / No.
  </div>

  {#if error}<div class="err">{error}</div>{/if}

  <div class="row end">
    {#if !group}<button type="button" class="btn ghost" onclick={onClose}>Cancel</button>{/if}
    <button type="button" class="btn" disabled={!dirty || busy} onclick={save}>{group ? "Save" : "Add group"}</button>
  </div>

  {#if group}
    <div class="sep"></div>
    <div class="row">
      <button type="button" class="btn danger" disabled={uses > 0 || busy} onclick={remove}>Delete group</button>
      <span class="note inline">
        {uses > 0
          ? `${uses} position${uses === 1 ? " has" : "s have"} its tags: archive them instead`
          : `Deletes it and its ${group.tags.length} tag${group.tags.length === 1 ? "" : "s"}`}
      </span>
    </div>
  {/if}
</JournalDrawer>

<style>
  .seg {
    align-self: flex-start;
  }
</style>
