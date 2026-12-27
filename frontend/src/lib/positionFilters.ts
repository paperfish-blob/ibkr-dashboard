import { derived, type Readable } from "svelte/store";
import {
  journalKey,
  type CarryInMode,
  type IsoDate,
  type JournalGroup,
  type JournalResponse,
  type Position,
} from "$lib/api";
import { num } from "$lib/format";
import type { BreadthLookups } from "$lib/breadth";
import { MARKET_PHASES } from "$lib/chartBackgrounds";
import type { QqqAtEntry } from "$lib/qqqAtEntry";
import type { PositionFilterControls } from "$lib/components/AdvancedFilters.svelte";
import { changeKey, ensurePriceChanges, type PriceChanges } from "$lib/priceChange";
import {
  ANY_BREADTH,
  ANY_PNL,
  NEW_CHANGE_RULE,
  breadthMatches,
  breadthParam,
  breadthRange,
  changeMatches,
  changeParam,
  changeRules,
  describeBreadth,
  describeChange,
  describePnl,
  isAnyBreadth,
  isAnyPnl,
  isChangeRuleOn,
  parseBreadthParam,
  parseChangeParam,
  parsePnlParam,
  pnlFilter,
  pnlMatches,
  pnlParam,
  UNTAGGED,
  type BreadthRange,
  type ChangeRule,
  type PnlFilter,
  type PositionFilterStores,
  type PosGroupBy,
  type PosSide,
  type StatsPhaseView,
} from "$lib/stores";

/**
 * The Filters popover's filters -- date range, side, asset category,
 * realized P&L, journal tags, breadth at entry, price change before entry,
 * QQQ market phase at entry -- worked out once for every
 * page that has the popover (Positions, Positions Overview's Monthly P&L
 * card). Each page keeps its own stores (posFilters, overviewFilters) and
 * filters its own pool; everything here is shared.
 */

/** A page's filters as plain, safe values. */
export interface PositionFilterValues {
  dateFrom: string | null;
  dateTo: string | null;
  side: PosSide;
  assetCategories: string[];
  abv50: BreadthRange;
  abv200: BreadthRange;
  abv50Not: boolean;
  abv200Not: boolean;
  changeRules: ChangeRule[];
  pnl: PnlFilter;
  journalTags: string[];
  /** MARKET_PHASES zone keys, or NO_PHASE; empty: any phase. */
  qqqPhases: string[];
  qqqPhaseView: StatsPhaseView;
}

// ── QQQ market phase at entry ─────────────────────────────────────────────

/** The phase filter's "no phase" pick: a carry-in (no entry day), or a day
 *  before QQQ has 200 closes. Never a MARKET_PHASES key. */
export const NO_PHASE = "none";
/** Every pick, in the order the popover shows them. */
export const PHASE_KEYS: string[] = [...MARKET_PHASES.zones.map((z) => z.key), NO_PHASE];

/** A stored phase pick, made safe: known keys only, each once, in order. */
function qqqPhases(raw: unknown): string[] {
  const picked = new Set(Array.isArray(raw) ? raw : []);
  return PHASE_KEYS.filter((k) => picked.has(k));
}

/** QQQ's phase on a position's entry day, as a pick key: as it looked on
 *  the day ("then") or as drawn today. */
export function entryPhase(p: Position, view: StatsPhaseView, q: QqqAtEntry): string {
  if (!p.open_date) return NO_PHASE;
  const on = view === "then" ? q.phaseThen(p.open_date) : q.phaseDrawn(p.open_date);
  return on?.zone?.key ?? NO_PHASE;
}

export function setQqqPhases(s: PositionFilterStores, keys: string[], view: StatsPhaseView): void {
  s.qqqPhases.set(qqqPhases(keys));
  s.qqqPhaseView.set(view);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SIDES: PosSide[] = ["all", "long", "short"];

/** Filters as stored (JSON from localStorage, or anything), made safe. */
export function toFilterValues(raw: unknown): PositionFilterValues {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    dateFrom: typeof r.dateFrom === "string" && DATE.test(r.dateFrom) ? r.dateFrom : null,
    dateTo: typeof r.dateTo === "string" && DATE.test(r.dateTo) ? r.dateTo : null,
    side: SIDES.includes(r.side as PosSide) ? (r.side as PosSide) : "all",
    assetCategories: Array.isArray(r.assetCategories) ? r.assetCategories.filter((c) => typeof c === "string") : [],
    abv50: breadthRange(r.abv50),
    abv200: breadthRange(r.abv200),
    abv50Not: r.abv50Not === true,
    abv200Not: r.abv200Not === true,
    changeRules: changeRules(r.changeRules),
    pnl: pnlFilter(r.pnl),
    journalTags: journalTags(r.journalTags),
    qqqPhases: qqqPhases(r.qqqPhases),
    qqqPhaseView: r.qqqPhaseView === "drawn" ? "drawn" : "then",
  };
}

/** No filter set. */
export const NO_FILTERS: PositionFilterValues = toFilterValues({});

/** The stores' values, made safe -- they're JSON from localStorage. */
export function filterValues(s: PositionFilterStores): Readable<PositionFilterValues> {
  return derived(
    [s.dateFrom, s.dateTo, s.side, s.assetCategories, s.abv50, s.abv200, s.abv50Not, s.abv200Not, s.changeRules, s.pnl, s.journalTags, s.qqqPhases, s.qqqPhaseView],
    ([dateFrom, dateTo, side, assetCategories, abv50, abv200, abv50Not, abv200Not, changeRules, pnl, journalTags, qqqPhases, qqqPhaseView]) =>
      toFilterValues({ dateFrom, dateTo, side, assetCategories, abv50, abv200, abv50Not, abv200Not, changeRules, pnl, journalTags, qqqPhases, qqqPhaseView }),
  );
}

/** The picked tags the journal still has (or [UNTAGGED]) -- a pick kept in
 *  the browser or a link can name a tag that's gone, or an id from before
 *  tags were numbered, and that shouldn't hide every position. */
function knownTags(ids: string[], groups: JournalGroup[] | undefined): string[] {
  if (ids.includes(UNTAGGED)) return [UNTAGGED];
  const known = new Set((groups ?? []).flatMap((g) => g.tags.map((t) => t.id)));
  return ids.filter((id) => known.has(id));
}

/** A stored tag pick, made safe: tag ids, or just [UNTAGGED]. */
function journalTags(raw: unknown): string[] {
  const ids = Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string" && t.length > 0) : [];
  return ids.includes(UNTAGGED) ? [UNTAGGED] : [...new Set(ids)];
}

export function setBreadth(s: PositionFilterStores, ma: 50 | 200, r: BreadthRange, not: boolean): void {
  (ma === 50 ? s.abv50 : s.abv200).set(breadthRange(r));
  (ma === 50 ? s.abv50Not : s.abv200Not).set(not);
}

export function clearFilters(s: PositionFilterStores): void {
  s.dateFrom.set(null);
  s.dateTo.set(null);
  s.side.set("all");
  s.assetCategories.set([]);
  setBreadth(s, 50, ANY_BREADTH, false);
  setBreadth(s, 200, ANY_BREADTH, false);
  s.changeRules.set([]);
  s.pnl.set(ANY_PNL);
  s.journalTags.set([]);
  setQqqPhases(s, [], "then");
}

// ── Page links ────────────────────────────────────────────────────────────

/** The set filters as link parameters ("side=long", "abv50=!20-40",
 *  "chg=63:gte:30,5:lt:5" ...), read back by applyFilterParams. */
export function filterParams(v: PositionFilterValues): string[] {
  const parts: string[] = [];
  if (v.dateFrom) parts.push(`dateFrom=${v.dateFrom}`);
  if (v.dateTo) parts.push(`dateTo=${v.dateTo}`);
  if (v.side !== "all") parts.push(`side=${v.side}`);
  if (v.assetCategories.length) parts.push(`assetCat=${v.assetCategories.join(",")}`);
  if (!isAnyPnl(v.pnl)) parts.push(`pnl=${pnlParam(v.pnl)}`);
  if (v.journalTags.length) parts.push(`tags=${v.journalTags.join(",")}`);
  if (!isAnyBreadth(v.abv50)) parts.push(`abv50=${breadthParam(v.abv50, v.abv50Not)}`);
  if (!isAnyBreadth(v.abv200)) parts.push(`abv200=${breadthParam(v.abv200, v.abv200Not)}`);
  const chg = changeParam(v.changeRules);
  if (chg) parts.push(`chg=${chg}`);
  if (v.qqqPhases.length) parts.push(`qqqPhase=${v.qqqPhaseView === "drawn" ? "drawn:" : ""}${v.qqqPhases.join(",")}`);
  return parts;
}

/** Sets whichever filters a link names, leaving the rest as they are. */
export function applyFilterParams(qs: URLSearchParams, s: PositionFilterStores): void {
  const dateFrom = qs.get("dateFrom");
  if (dateFrom && DATE.test(dateFrom)) s.dateFrom.set(dateFrom);
  const dateTo = qs.get("dateTo");
  if (dateTo && DATE.test(dateTo)) s.dateTo.set(dateTo);
  const side = qs.get("side") as PosSide | null;
  if (side && SIDES.includes(side)) s.side.set(side);
  const cats = qs.get("assetCat");
  if (cats) s.assetCategories.set(cats.split(",").filter(Boolean));
  const pnl = parsePnlParam(qs.get("pnl"));
  if (pnl) s.pnl.set(pnl);
  const tags = qs.get("tags");
  if (tags) s.journalTags.set(journalTags(tags.split(",")));
  for (const ma of [50, 200] as const) {
    const f = parseBreadthParam(qs.get(`abv${ma}`));
    if (f) setBreadth(s, ma, f.range, f.not);
  }
  const chg = parseChangeParam(qs.get("chg"));
  if (chg.length) s.changeRules.set(chg);
  // "qqqPhase=strongUp,up", or "qqqPhase=drawn:strongUp,up" as drawn today.
  const phase = qs.get("qqqPhase");
  if (phase) {
    const drawn = phase.startsWith("drawn:");
    const keys = qqqPhases((drawn ? phase.slice(6) : phase).split(","));
    if (keys.length) setQqqPhases(s, keys, drawn ? "drawn" : "then");
  }
}

// ── Dates and the selected year ───────────────────────────────────────────

/** Keeps a picked date inside the selected year ("all": as it is). */
export function clipToPeriod(d: string | null, period: string): string | null {
  if (!d || period === "all") return d;
  const start = `${period}-01-01`;
  const end = `${period}-12-31`;
  return d < start ? start : d > end ? end : d;
}

/** A date range outside the selected year can never match a position:
 *  clip it into the year, or clear it when it lies wholly outside. Call
 *  from an effect on the year; it settles after its own writes. */
export function keepDatesInPeriod(s: PositionFilterStores, v: PositionFilterValues, period: string): void {
  if (period === "all") return;
  const start = `${period}-01-01`;
  const end = `${period}-12-31`;
  if ((v.dateTo && v.dateTo < start) || (v.dateFrom && v.dateFrom > end)) {
    if (v.dateFrom !== null) s.dateFrom.set(null);
    if (v.dateTo !== null) s.dateTo.set(null);
  } else {
    if (v.dateFrom && v.dateFrom < start) s.dateFrom.set(start);
    if (v.dateTo && v.dateTo > end) s.dateTo.set(end);
  }
}

// ── Filtering ─────────────────────────────────────────────────────────────

/** Asset category -> how many positions, for the popover's chips. */
export function categoryCounts(positions: Position[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of positions) m.set(p.asset_category, (m.get(p.asset_category) ?? 0) + 1);
  return m;
}

/** The rules the popover shows -- an empty list shows one blank rule. */
export function shownChangeRules(rules: ChangeRule[]): ChangeRule[] {
  return rules.length ? rules : [NEW_CHANGE_RULE];
}

/** Fetches the price changes the shown rules need for these positions
 *  (only what isn't loaded yet; see lib/priceChange). */
export function loadPriceChanges(positions: Position[], rules: ChangeRule[]): void {
  const items = positions.flatMap((p): { symbol: string; date: IsoDate }[] =>
    p.open_date ? [{ symbol: p.symbol, date: p.open_date }] : [],
  );
  if (items.length) ensurePriceChanges(shownChangeRules(rules).map((r) => r.days), items);
}

export interface FilterContext {
  /** The date the page buckets by -- what the date range applies to. */
  dateOf: (p: Position) => string | null;
  breadth: BreadthLookups;
  changes: PriceChanges;
  /** Null until it loads -- the tag filter waits for it, like breadth. */
  journal: JournalResponse | null;
  /** QQQ on the entry day -- the phase filter waits for it (ok), like
   *  breadth. */
  qqq: QqqAtEntry;
}

export interface FilterOutcome {
  /** The positions every filter keeps. */
  filtered: Position[];
  /** Whether any of these filters is set. */
  active: boolean;
  /** [ABV/50, ABV/200] at entry for each position the other filters keep
   *  -- the breadth section's histograms (empty while breadth can't load). */
  breadthValues: [number | null, number | null][];
  /** Those positions' realized P&L, alongside breadthValues. */
  breadthPnl: number[];
  /** Per shown rule, its reading for each position the other filters and
   *  rules keep (undefined: still loading). */
  changeValues: (number | null | undefined)[][];
  /** Those positions' realized P&L, alongside changeValues. */
  changePnl: number[][];
  /** The realized P&L (null: nothing realized) of each position the other
   *  filters keep -- the P&L section's histogram. */
  pnlValues: (number | null)[];
  /** For the journal section, over the positions the other filters keep:
   *  how many carry each tag, and how many carry none. Null until the
   *  journal loads. */
  journal: { groups: JournalGroup[]; counts: Map<string, number>; untagged: number } | null;
  /** For the phase section, over the positions the other filters keep:
   *  how many were entered in each phase (pick key -> count), in the
   *  picked view. Null until QQQ loads. */
  phaseCounts: Map<string, number> | null;
}

export type { CarryInMode };

/**
 * Which carry-ins a page asks the API for (carry_in), by its Carry-in only
 * and Group by -- the Positions page's and Positions Stats':
 *
 * | Carry-in only | Group by   | carry_in |
 * |---------------|------------|----------|
 * | on            | either     | only     |
 * | off           | Entry date | exclude  |
 * | off           | Exit date  | include  |
 *
 * Under Entry date a carry-in has no entry day to group under, so it's left
 * out, as Positions Overview's Monthly P&L leaves it out.
 */
export function carryInModeFor(carryInOnly: boolean, groupBy: PosGroupBy): CarryInMode {
  return carryInOnly ? "only" : groupBy === "entry" ? "exclude" : "include";
}

/** Whether `mode` (the API's carry_in, lib/api CarryInMode) keeps the
 *  position: for a page that reads the shared carry_in=include response
 *  and hides carry-ins itself, like Open Positions. Positions and Positions
 *  Stats ask the API instead (carryInModeFor). */
export function carryInMatches(p: Position, mode: CarryInMode): boolean {
  return mode === "include" || p.is_carry_in === (mode === "only");
}

/**
 * The popover's filters over a page's pool. Breadth and the QQQ phase only
 * filter once their series have loaded -- until then they can't be judged, and hiding every
 * position would be worse. A price-change reading that hasn't arrived yet
 * isn't judged either (it passes), while null -- no close history -- fails
 * any rule that's set.
 */
export function applyPositionFilters(pool: Position[], v: PositionFilterValues, ctx: FilterContext): FilterOutcome {
  const { dateOf, breadth, changes, journal, qqq } = ctx;
  const dated = v.dateFrom || v.dateTo;
  const basic = pool.filter((p) => {
    if (dated) {
      const d = dateOf(p);
      if (d === null || (v.dateFrom && d < v.dateFrom) || (v.dateTo && d > v.dateTo)) return false;
    }
    if (v.side !== "all" && p.direction !== v.side) return false;
    return !v.assetCategories.length || v.assetCategories.includes(p.asset_category);
  });

  // Realized P&L: null while an open position has realized nothing yet.
  const realized = basic.map((p) => (p.realized_pnl === null ? null : num(p.realized_pnl)));
  const pnlPass = realized.map((r) => pnlMatches(r, v.pnl));

  // Journal tags: any of the picked tags, or (UNTAGGED) none at all.
  const entryTags = basic.map((p) => journal?.entries[journalKey(p)]?.tags ?? []);
  const picked = journal ? knownTags(v.journalTags, journal.groups) : [];
  const tagsOn = picked.length > 0;
  const untaggedOnly = picked.includes(UNTAGGED);
  const tagPass = entryTags.map(
    (tags) => !tagsOn || (untaggedOnly ? tags.length === 0 : tags.some((t) => picked.includes(t))),
  );

  const breadthOn = breadth.ok && !(isAnyBreadth(v.abv50) && isAnyBreadth(v.abv200));
  const breadthAll = breadth.ok
    ? basic.map((p): [number | null, number | null] =>
        p.open_date ? [breadth.at50(p.open_date), breadth.at200(p.open_date)] : [null, null],
      )
    : [];
  const breadthPass = basic.map(
    (_, i) =>
      !breadthOn ||
      (breadthMatches(breadthAll[i][0], v.abv50, v.abv50Not) && breadthMatches(breadthAll[i][1], v.abv200, v.abv200Not)),
  );

  // QQQ's phase on the entry day: any of the picked phases.
  const phaseOn = qqq.ok && v.qqqPhases.length > 0;
  const phaseAll = qqq.ok ? basic.map((p) => entryPhase(p, v.qqqPhaseView, qqq)) : [];
  const phasePass = basic.map((_, i) => !phaseOn || v.qqqPhases.includes(phaseAll[i]));

  const rules = shownChangeRules(v.changeRules);
  const changeAll = basic.map((p) =>
    rules.map((r) => (p.open_date ? changes.tables.get(r.days)?.get(changeKey(p.symbol, p.open_date)) : null)),
  );
  const changePass = changeAll.map((vs) =>
    rules.map((r, k) => !isChangeRuleOn(r) || vs[k] === undefined || changeMatches(vs[k], r)),
  );
  /** Every rule but `skip` holds (-1: every rule). */
  const rulesHold = (i: number, skip = -1) => changePass[i].every((ok, k) => k === skip || ok);
  const pnl = realized.map((r) => r ?? 0);
  // Each section's bars show what the others keep: P&L's skip the P&L
  // filter, breadth's the breadth filter, each rule's that rule, the tag
  // counts the tag filter and the phase counts the phase filter.
  const forBreadth = (_: unknown, i: number) => pnlPass[i] && tagPass[i] && rulesHold(i) && phasePass[i];
  const forRule = (k: number) => (_: unknown, i: number) =>
    pnlPass[i] && tagPass[i] && breadthPass[i] && rulesHold(i, k) && phasePass[i];
  const forTags = (i: number) => pnlPass[i] && breadthPass[i] && rulesHold(i) && phasePass[i];
  const forPhase = (i: number) => pnlPass[i] && tagPass[i] && breadthPass[i] && rulesHold(i);
  let phaseCounts: Map<string, number> | null = null;
  if (qqq.ok) {
    const m = new Map(PHASE_KEYS.map((k) => [k, 0]));
    phaseAll.forEach((k, i) => {
      if (forPhase(i)) m.set(k, (m.get(k) ?? 0) + 1);
    });
    phaseCounts = m;
  }
  const counts = new Map<string, number>();
  let untagged = 0;
  entryTags.forEach((tags, i) => {
    if (!forTags(i)) return;
    if (!tags.length) untagged += 1;
    for (const t of tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  });

  return {
    filtered: basic.filter((_, i) => pnlPass[i] && tagPass[i] && breadthPass[i] && rulesHold(i) && phasePass[i]),
    active:
      !!dated ||
      v.side !== "all" ||
      v.assetCategories.length > 0 ||
      !isAnyPnl(v.pnl) ||
      tagsOn ||
      breadthOn ||
      phaseOn ||
      rules.some(isChangeRuleOn),
    breadthValues: breadthAll.filter(forBreadth),
    breadthPnl: breadth.ok ? pnl.filter(forBreadth) : [],
    changeValues: rules.map((_, k) => changeAll.filter(forRule(k)).map((vs) => vs[k])),
    changePnl: rules.map((_, k) => pnl.filter(forRule(k))),
    pnlValues: realized.filter((_, i) => tagPass[i] && breadthPass[i] && rulesHold(i) && phasePass[i]),
    journal: journal ? { groups: journal.groups, counts, untagged } : null,
    phaseCounts,
  };
}

// ── The popover and the chips ─────────────────────────────────────────────

/** AdvancedFilters' filter props for a page's stores. `clip` keeps a picked
 *  date inside the selected year. */
export function filterControls(
  s: PositionFilterStores,
  v: PositionFilterValues,
  out: FilterOutcome,
  opts: { breadthOk: boolean; changeError: string; clip: (d: string | null) => string | null },
): PositionFilterControls {
  return {
    dateFrom: v.dateFrom,
    dateTo: v.dateTo,
    onDateChange: (from, to) => {
      s.dateFrom.set(opts.clip(from));
      s.dateTo.set(opts.clip(to));
    },
    side: v.side,
    onSideChange: (side) => s.side.set(side),
    activeCategories: v.assetCategories,
    onCategoriesChange: (next) => s.assetCategories.set(next),
    pnl: { value: v.pnl, values: out.pnlValues, onChange: (next) => s.pnl.set(next) },
    journal: out.journal
      ? {
          ...out.journal,
          value: knownTags(v.journalTags, out.journal.groups),
          onChange: (next) => s.journalTags.set(journalTags(next)),
        }
      : undefined,
    breadth: opts.breadthOk
      ? {
          values: out.breadthValues,
          pnl: out.breadthPnl,
          abv50: v.abv50,
          abv200: v.abv200,
          not50: v.abv50Not,
          not200: v.abv200Not,
          onChange: (ma, r, not) => setBreadth(s, ma, r, not),
        }
      : undefined,
    phase: out.phaseCounts
      ? {
          value: v.qqqPhases,
          view: v.qqqPhaseView,
          counts: out.phaseCounts,
          onChange: (keys, view) => setQqqPhases(s, keys, view),
        }
      : undefined,
    priceChange: {
      rules: v.changeRules,
      values: out.changeValues,
      pnl: out.changePnl,
      onChange: (next) => s.changeRules.set(next),
      error: opts.changeError,
    },
  };
}

export interface FilterChip {
  key: string;
  label: string;
  remove: () => void;
}

const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const shortDate = (d: string) => SHORT_DATE.format(new Date(`${d}T00:00:00`));

/** The chip for a tag pick: "Untagged", or the tags' names. */
export function describeJournalTags(ids: string[], groups: JournalGroup[] | undefined): string {
  if (ids.includes(UNTAGGED)) return "Untagged";
  const names = new Map((groups ?? []).flatMap((g) => g.tags.map((t) => [t.id, t.name] as const)));
  return ids.map((id) => names.get(id) ?? id).join(" or ");
}

/** The chip for a phase pick: "QQQ phase: Strong uptrend or Uptrend",
 *  with "(as drawn)" for the hindsight view. */
export function describeQqqPhases(keys: string[], view: StatsPhaseView): string {
  const names = keys.map((k) => MARKET_PHASES.zones.find((z) => z.key === k)?.label ?? MARKET_PHASES.noZone.label);
  return `QQQ phase${view === "drawn" ? " (as drawn)" : ""}: ${names.join(" or ")}`;
}

/** One removable chip per set filter, each price-change rule its own.
 *  `groups` names the journal tags (ids until the journal loads). */
export function filterChips(
  s: PositionFilterStores,
  v: PositionFilterValues,
  breadthOk: boolean,
  groups?: JournalGroup[],
): FilterChip[] {
  const chips: FilterChip[] = [];
  if (v.dateFrom || v.dateTo) {
    const label =
      v.dateFrom && v.dateTo
        ? `${shortDate(v.dateFrom)} – ${shortDate(v.dateTo)}`
        : v.dateFrom
          ? `From ${shortDate(v.dateFrom)}`
          : `Until ${shortDate(v.dateTo!)}`;
    chips.push({ key: "dates", label, remove: () => (s.dateFrom.set(null), s.dateTo.set(null)) });
  }
  if (v.side !== "all") chips.push({ key: "side", label: v.side === "long" ? "Long only" : "Short only", remove: () => s.side.set("all") });
  if (v.assetCategories.length)
    chips.push({ key: "cat", label: v.assetCategories.join(", "), remove: () => s.assetCategories.set([]) });
  if (!isAnyPnl(v.pnl)) chips.push({ key: "pnl", label: describePnl(v.pnl), remove: () => s.pnl.set(ANY_PNL) });
  // Only once the journal has loaded, and only for tags it still has --
  // the same picks the filter itself applies.
  const picked = groups ? knownTags(v.journalTags, groups) : [];
  if (picked.length)
    chips.push({ key: "tags", label: describeJournalTags(picked, groups), remove: () => s.journalTags.set([]) });
  if (breadthOk)
    for (const ma of [50, 200] as const) {
      const r = ma === 50 ? v.abv50 : v.abv200;
      if (isAnyBreadth(r)) continue;
      chips.push({
        key: `abv${ma}`,
        label: describeBreadth(ma, r, ma === 50 ? v.abv50Not : v.abv200Not),
        remove: () => setBreadth(s, ma, ANY_BREADTH, false),
      });
    }
  if (v.qqqPhases.length)
    chips.push({
      key: "qqqPhase",
      label: describeQqqPhases(v.qqqPhases, v.qqqPhaseView),
      remove: () => setQqqPhases(s, [], "then"),
    });
  v.changeRules.forEach((r, i) => {
    if (!isChangeRuleOn(r)) return;
    chips.push({
      key: `chg${i}`,
      label: describeChange(r),
      remove: () => s.changeRules.set(v.changeRules.filter((_, j) => j !== i)),
    });
  });
  return chips;
}
