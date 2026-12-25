/**
 * The journal -- tags and a note on each position -- as one store shared by
 * the side panel's Journal card, the Positions table's Journal column and
 * the Filters popover's Journal tags section, and the Positions Journal
 * page's tag settings. Loaded once per page visit,
 * written back entry by entry through /api/journal (see journal.py).
 *
 * Changes land in the store first, so every view updates as you click or
 * type; the saves then go out one at a time, in order, so a slow response
 * can never let an older version of an entry overwrite a newer one.
 */

import { get, writable } from "svelte/store";
import { api, type JournalEntry, type JournalGroup, type JournalResponse, type JournalTag } from "./api";

export const journal = writable<JournalResponse | null>(null);
export const journalError = writable<string | null>(null);
/** "saving" while a save is out, "error" if the last one failed. */
export const journalSave = writable<"idle" | "saving" | "error">("idle");

let loading: Promise<void> | null = null;

/** Load the journal unless it's loaded (or loading) already. */
export function ensureJournal(): Promise<void> {
  if (!loading) {
    loading = api
      .journal()
      .then((j) => {
        journal.set(j);
        journalError.set(null);
      })
      .catch((e) => {
        loading = null; // let the next view try again
        journalError.set(e instanceof Error ? e.message : "Failed to load the journal");
      });
  }
  return loading;
}

export const EMPTY_ENTRY: JournalEntry = { tags: [], note: "", updated_at: null };

export function entryOf(j: JournalResponse | null, key: string): JournalEntry {
  return j?.entries[key] ?? EMPTY_ENTRY;
}

export interface TagInfo {
  tag: JournalTag;
  group: JournalGroup;
}

/** tag id -> the tag and its group, for showing an entry's tag ids. */
export function tagIndex(groups: JournalGroup[] | undefined): Map<string, TagInfo> {
  const out = new Map<string, TagInfo>();
  for (const group of groups ?? []) for (const tag of group.tags) out.set(tag.id, { tag, group });
  return out;
}

/** An entry's tags with `id` switched on or off. Switching on a tag of a
 *  pick-one group drops that group's other tag. */
export function toggleTag(tags: string[], id: string, groups: JournalGroup[]): string[] {
  if (tags.includes(id)) return tags.filter((t) => t !== id);
  const group = groups.find((g) => g.tags.some((t) => t.id === id));
  const drop = group?.pick === "one" ? new Set(group.tags.map((t) => t.id)) : new Set<string>();
  return [...tags.filter((t) => !drop.has(t)), id];
}

let chain: Promise<unknown> = Promise.resolve();
let pending = 0;

/** Set one position's tags and note -- in the store now, on disk shortly. */
export function setJournalEntry(key: string, tags: string[], note: string): Promise<void> {
  journal.update((j) => {
    if (!j) return j;
    const entries = { ...j.entries };
    if (tags.length === 0 && !note.trim()) delete entries[key];
    else entries[key] = { tags, note, updated_at: entries[key]?.updated_at ?? null };
    return { ...j, entries };
  });
  pending += 1;
  journalSave.set("saving");
  const run = chain.then(async () => {
    try {
      await api.saveJournalEntry(key, tags, note);
      pending -= 1;
      if (pending === 0) journalSave.set("idle");
    } catch {
      pending -= 1;
      journalSave.set("error");
    }
  });
  chain = run;
  return run;
}

/** Run one change to the tags or groups and swap in the journal it
 *  returns. Queued behind any entry save still going out, so the journal
 *  that comes back already has it. Resolves to null, or the server's
 *  reason for refusing. */
export function changeJournal(call: () => Promise<JournalResponse>): Promise<string | null> {
  const run = chain.then(async () => {
    try {
      journal.set(await call());
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Couldn't save the change";
    }
  });
  chain = run;
  return run;
}

/** Add a tag to a group (or find the one it already has by that name), so
 *  it's offered on every position. Resolves to the tag, or null on failure. */
export async function addJournalTag(groupId: string, name: string): Promise<JournalTag | null> {
  const err = await changeJournal(() => api.addJournalTag(groupId, name));
  if (err) {
    journalSave.set("error");
    return null;
  }
  const wanted = name.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  const group = get(journal)?.groups.find((g) => g.id === groupId);
  return group?.tags.find((t) => t.name.toLowerCase() === wanted) ?? null;
}
