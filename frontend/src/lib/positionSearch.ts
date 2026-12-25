/**
 * The Positions table's search: one box that looks in each position's
 * symbol, its journal tags' names and its journal note. Not case-sensitive,
 * matches part of a word, and every word typed must be found somewhere in
 * those three ("short swing" and "swing short" are the same search).
 * Runs on what's already loaded: the positions and the journal.
 */
import { journalKey, type JournalResponse, type Position } from "$lib/api";
import { tagIndex } from "$lib/journal";

/** The words of a search, lower-cased; none for a blank box. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The positions every word is found in, in the order given. A blank
 *  search keeps them all, as the same array. */
export function searchPositions(
  positions: Position[],
  query: string,
  journal: JournalResponse | null,
): Position[] {
  const words = searchWords(query);
  if (words.length === 0) return positions;
  const tags = tagIndex(journal?.groups);
  return positions.filter((p) => {
    const entry = journal?.entries[journalKey(p)];
    const tagNames = (entry?.tags ?? []).map((id) => tags.get(id)?.tag.name ?? "");
    const text = [p.symbol, ...tagNames, entry?.note ?? ""].join("\n").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Whether any of the words is in the text. */
export function hasMatch(text: string, words: string[]): boolean {
  const lower = text.toLowerCase();
  return words.some((w) => lower.includes(w));
}

export interface Segment {
  text: string;
  hit: boolean;
}

/** The text cut into runs, each marked as part of a match or not, for
 *  highlighting. With no words it's one plain run. */
export function highlight(text: string, words: string[]): Segment[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const on = new Array<boolean>(text.length).fill(false);
  for (const w of words) {
    for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + 1)) on.fill(true, i, i + w.length);
  }
  const out: Segment[] = [];
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || on[i] !== on[start]) {
      out.push({ text: text.slice(start, i), hit: on[start] });
      start = i;
    }
  }
  return out;
}

/** A short piece of the note around its first match, with "…" where it was
 *  cut, so a match in the note shows in the row; null when the note has
 *  none of the words. */
export function noteExcerpt(note: string, words: string[], width = 72): string | null {
  const flat = note.trim().replace(/\s+/g, " ");
  const lower = flat.toLowerCase();
  const first = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0));
  if (!Number.isFinite(first)) return null;
  if (flat.length <= width) return flat;
  // Some words before the match, the rest after it.
  let from = Math.max(0, first - Math.round(width / 3));
  let to = Math.min(flat.length, from + width);
  from = Math.max(0, to - width);
  // Cut at spaces, not mid-word, as long as the match stays in.
  const space = flat.indexOf(" ", from);
  if (from > 0 && space >= 0 && space < first) from = space + 1;
  const lastSpace = flat.lastIndexOf(" ", to);
  if (to < flat.length && lastSpace > first) to = lastSpace;
  return `${from > 0 ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
}
