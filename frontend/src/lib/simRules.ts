/**
 * Positions Simulate's rules: what each one is, how it's kept (simRules in
 * localStorage, and the page's link), and a stand-in for the Filters
 * popover's stores so the popover can edit a rule in place.
 */
import type { Writable } from "svelte/store";
import {
  applyFilterParams,
  filterParams,
  toFilterValues,
  type PositionFilterValues,
} from "$lib/positionFilters";
import { isAnyBreadth, isAnyPnl, isChangeRuleOn, type PositionFilterStores } from "$lib/stores";
import { X_MAX, X_MIN, X_STEP, factorOf, type SizeMode } from "$lib/simulate";

export interface SimRule {
  id: number;
  /** Off: kept as it is, but applied to nothing. */
  on: boolean;
  mode: SizeMode;
  x: number;
  /** Which positions it resizes: the popover's filters. One with
   *  Realized P&L set uses hindsight (usesHindsight), and the page says so. */
  filters: PositionFilterValues;
}

export const MAX_RULES = 5;

export const ruleFactor = (r: SimRule): number => factorOf(r.mode, r.x);

/** X kept between X_MIN and X_MAX, on the slider's steps. */
export function clampX(x: unknown): number {
  const v = typeof x === "number" ? x : Number(x);
  if (!Number.isFinite(v)) return 2;
  return Math.min(X_MAX, Math.max(X_MIN, Math.round(v / X_STEP) * X_STEP));
}

/** The rules a first visit starts with: ABV/50 at 50% or more, × 2. */
export function defaultRules(): SimRule[] {
  return [{ id: 1, on: true, mode: "x", x: 2, filters: toFilterValues({ abv50: [50, 100] }) }];
}

/** Stored rules (JSON from localStorage) made safe; none stored: the
 *  default. */
export function readRules(raw: unknown): SimRule[] {
  if (!Array.isArray(raw)) return defaultRules();
  const used = new Set<number>();
  const out: SimRule[] = [];
  for (const item of raw.slice(0, MAX_RULES)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    let id = typeof r.id === "number" && Number.isInteger(r.id) && r.id > 0 ? r.id : 1;
    while (used.has(id)) id++;
    used.add(id);
    const mode: SizeMode = r.mode === "d" || r.mode === "e" ? r.mode : "x";
    out.push({ id, on: r.on !== false, mode, x: clampX(r.x), filters: toFilterValues(r.filters) });
  }
  return out;
}

export const nextRuleId = (rules: SimRule[]): number => Math.max(0, ...rules.map((r) => r.id)) + 1;

/** A new rule after `rules`: no conditions yet, × 2. */
export function newRule(rules: SimRule[]): SimRule {
  return { id: nextRuleId(rules), on: true, mode: "x", x: 2, filters: toFilterValues({}) };
}

/** Which cards are collapsed: the rules by position, since a link renumbers
 *  their ids, and the two that run last. */
export interface SimFolds {
  rules: boolean[];
  daily: boolean;
  cold: boolean;
}

/** Stored folds (JSON from localStorage) made safe. One not stored: collapsed
 *  when the rule is off. */
export function readFolds(raw: unknown, rules: SimRule[], dailyOn: boolean, coldOn: boolean): SimFolds {
  const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list: unknown[] = Array.isArray(f.rules) ? f.rules : [];
  const or = (v: unknown, on: boolean) => (typeof v === "boolean" ? v : !on);
  return { rules: rules.map((r, i) => or(list[i], r.on)), daily: or(f.daily, dailyOn), cold: or(f.cold, coldOn) };
}

/** Whether a rule has any condition. One with none matches every position. */
export function hasConditions(f: PositionFilterValues): boolean {
  return (
    !!f.dateFrom ||
    !!f.dateTo ||
    f.side !== "all" ||
    f.assetCategories.length > 0 ||
    f.journalTags.length > 0 ||
    !isAnyBreadth(f.abv50) ||
    !isAnyBreadth(f.abv200) ||
    f.changeRules.some(isChangeRuleOn) ||
    f.qqqPhases.length > 0 ||
    !isAnyPnl(f.pnl)
  );
}

/** Whether a rule picks positions by how they ended, which nobody knows when
 *  sizing the trade. Only Realized P&L counts here. */
export const usesHindsight = (f: PositionFilterValues): boolean => !isAnyPnl(f.pnl);

/** What a rule needs loaded before it can be judged. */
export const usesBreadth = (f: PositionFilterValues): boolean => !isAnyBreadth(f.abv50) || !isAnyBreadth(f.abv200);
export const usesChanges = (f: PositionFilterValues): boolean => f.changeRules.some(isChangeRuleOn);
export const usesQqq = (f: PositionFilterValues): boolean => f.qqqPhases.length > 0;

/**
 * The popover's stores for one rule: each writes straight into
 * `rule.filters`, so with `rule` reactive ($state) the popover edits the
 * rule in place. Subscribing gives the value once; the page reads the rule
 * itself, never these.
 */
export function ruleStores(rule: SimRule): PositionFilterStores {
  function field<K extends keyof PositionFilterValues>(k: K): Writable<PositionFilterValues[K]> {
    return {
      subscribe(run) {
        run(rule.filters[k]);
        return () => {};
      },
      set(v) {
        rule.filters[k] = v;
      },
      update(fn) {
        rule.filters[k] = fn(rule.filters[k]);
      },
    };
  }
  return {
    dateFrom: field("dateFrom"),
    dateTo: field("dateTo"),
    side: field("side"),
    assetCategories: field("assetCategories"),
    abv50: field("abv50"),
    abv200: field("abv200"),
    abv50Not: field("abv50Not"),
    abv200Not: field("abv200Not"),
    changeRules: field("changeRules"),
    pnl: field("pnl"),
    journalTags: field("journalTags"),
    qqqPhases: field("qqqPhases"),
    qqqPhaseView: field("qqqPhaseView"),
  };
}

// ── The page's link ───────────────────────────────────────────────────────

/** The rules for the link's `rules=`: each as its size ("x=2", "d=1.5", or
 *  "e=2" for Exclude, keeping the X it goes back to), "off=1" when it's off, and its filters'
 *  own link parameters, the rules joined by ";". The caller encodes it. */
export function rulesParam(rules: SimRule[]): string {
  return rules
    .map((r) => [`${r.mode}=${r.x}`, ...(r.on ? [] : ["off=1"]), ...filterParams(r.filters)].join("&"))
    .join(";");
}

/** rulesParam read back; nothing readable: null. */
export function parseRulesParam(s: string | null): SimRule[] | null {
  if (!s) return null;
  const out: SimRule[] = [];
  for (const part of s.split(";").slice(0, MAX_RULES)) {
    const qs = new URLSearchParams(part);
    const mode: SizeMode = qs.has("e") ? "e" : qs.has("d") ? "d" : "x";
    const rule: SimRule = { id: out.length + 1, on: qs.get("off") !== "1", mode, x: clampX(qs.get(mode)), filters: toFilterValues({}) };
    applyFilterParams(qs, ruleStores(rule));
    out.push(rule);
  }
  return out.length ? out : null;
}
