/**
 * Where each position came in its day: the 1st, 2nd, 3rd... new position
 * opened that day, and how many there were. Counted as Positions Simulate's
 * daily limit counts (lib/simDaily byDay): in the order they were opened,
 * adding to a position not being a new one, and every position opened that
 * day taking its place, one still open too. Worked out before the page's
 * filters, so a 3rd trade stays the 3rd with the first two filtered out.
 */
import type { Position } from "$lib/api";
import { byDay } from "$lib/simDaily";
import { fmtMonthLong } from "$lib/monthAxis";
import type { StatsDayView } from "$lib/stores";

export interface DayPlace {
  /** 1 for the day's first new position. */
  no: number;
  /** How many were opened that day. */
  size: number;
}

/** A carry-in or a cash conversion has no place, so it isn't in the map. */
export function dayPlaces(positions: Position[]): Map<Position, DayPlace> {
  const out = new Map<Position, DayPlace>();
  for (const day of byDay(positions, new Set()).values()) day.forEach((p, i) => out.set(p, { no: i + 1, size: day.length }));
  return out;
}

/** The bars: 1 to 4, and the last for everything past that. */
export const LAST = 5;
export const BUCKETS = [1, 2, 3, 4, LAST];
/** Month by month, positions up to this one of the day against the rest. */
export const EARLY = 2;

export const bucketOf = (place: DayPlace, view: StatsDayView): number =>
  Math.min(view === "order" ? place.no : place.size, LAST);

/** A picked bar: one of the day's order or the day's size, or a month's
 *  first positions of the day (`late` false) or the rest. */
export type DayPick = { by: StatsDayView; bucket: number } | { by: "month"; month: string; late: boolean };

export function inDayPick(p: Position, pick: DayPick, places: Map<Position, DayPlace>): boolean {
  const place = places.get(p);
  if (!place) return false;
  if (pick.by !== "month") return bucketOf(place, pick.by) === pick.bucket;
  return p.open_date?.slice(0, 7) === pick.month && place.no > EARLY === pick.late;
}

const TH = ["", "1st", "2nd", "3rd", "4th"];
/** "1st of the day", "2nd"... or "1 that day", "2"... under the bars. */
export const bucketName = (view: StatsDayView, b: number): string =>
  view === "order"
    ? b === 1 ? "1st of the day" : b === LAST ? "5th or later" : TH[b]
    : b === 1 ? "1 that day" : b === LAST ? "5 or more" : String(b);
export const halfName = (late: boolean): string => (late ? "3rd and later" : "1st and 2nd");

/** The pick in words, for its chip. */
export function dayPickLabel(pick: DayPick): string {
  if (pick.by === "month") return `${halfName(pick.late)} of the day · ${fmtMonthLong(pick.month)}`;
  if (pick.by === "order") return pick.bucket === LAST ? "5th or later of the day" : `${TH[pick.bucket]} of the day`;
  return pick.bucket === 1 ? "Days with 1 new position" : `Days with ${pick.bucket === LAST ? "5 or more" : pick.bucket} new positions`;
}
