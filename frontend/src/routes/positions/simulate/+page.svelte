<script lang="ts">
  /**
   * Positions Simulate: what the realized P&L would have been had some
   * positions been sized differently. Each rule picks positions by the
   * Filters popover's conditions and multiplies or divides their quantity
   * by X, or excludes them (× 0: never taken, so left out of the simulated
   * counts, win rate, 1R and Avg R:R rather than counted as $0 trades); a
   * position several rules match takes their factors multiplied
   * (lib/simulate), and the page warns about it (SimOverlapWarning).
   * Closed positions unless the header's All / Open only / Closed only
   * (simFilter) says otherwise -- an open one counted, and resized, by what
   * it has realized so far -- cash left out. A rule may pick
   * by Realized P&L, but that is hindsight, and the page warns about it
   * (SimHindsightWarning).
   *
   * Its own positions feed (simPositions) and settings: Group by and
   * Carry-in only ask the API for carry-ins as Stats does
   * (lib/positionFilters carryInModeFor); Group by also picks the day each
   * position counts on -- the chart's order, a rule's date range, the QQQ
   * phase and month. The rules are kept in localStorage (simRules) and in
   * the link (lib/simRules rulesParam), with the year, the status, Group by, Carry-in
   * only and the commission setting, so a link opens the same simulation.
   * The daily limit (lib/simDaily) and the cold streak (lib/simCold) sit
   * under them and always run last, in that order, each on the trades left
   * so far: they look at every downloaded year (simHistory), whatever year
   * is picked.
   * The positions at the bottom are in the Positions table (PositionsBrowser)
   * with Size, Simulated and Difference pinned after Realized P&L, the side
   * panel opening with what the simulation did to the position.
   * The nav link carries no reset: the rules are the page's work.
   */
  import { onMount } from "svelte";
  import { get } from "svelte/store";
  import { browser } from "$app/environment";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import PeriodPicker from "$lib/components/PeriodPicker.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import SegToggle from "$lib/components/SegToggle.svelte";
  import CarryInToggle from "$lib/components/CarryInToggle.svelte";
  import ReturnHistogram, { binLabel, binOf, type ReturnItem } from "$lib/components/ReturnHistogram.svelte";
  import PhaseMonthly, { inPick, type PhasePick } from "$lib/components/PhaseMonthly.svelte";
  import { fmtMonthLong } from "$lib/monthAxis";
  import SimRuleCard from "$lib/components/SimRuleCard.svelte";
  import SimDailyCard from "$lib/components/SimDailyCard.svelte";
  import SimColdCard from "$lib/components/SimColdCard.svelte";
  import SimOverlapWarning from "$lib/components/SimOverlapWarning.svelte";
  import SimHindsightWarning from "$lib/components/SimHindsightWarning.svelte";
  import SimCumulativeChart from "$lib/components/SimCumulativeChart.svelte";
  import PositionsBrowser from "$lib/components/PositionsBrowser.svelte";
  import type { ExtraColumn } from "$lib/components/PositionsTable.svelte";
  import { journalKey, type Position } from "$lib/api";
  import { MARKET_PHASES, zoneOf } from "$lib/chartBackgrounds";
  import { qqqAtEntry } from "$lib/qqqAtEntry";
  import { fmtMoney, fmtMoneyWhole, fmtPriceLike, fmtQty, num, toneOf } from "$lib/format";
  import { ensureJournal, journal } from "$lib/journal";
  import { breadthLookups } from "$lib/breadth";
  import { changeKey, priceChanges } from "$lib/priceChange";
  import {
    period,
    setPeriod,
    simPositions,
    simPositionsLoading,
    simPositionsError,
    refreshSimPositions,
    simHistory,
    simHistoryError,
    refreshSimHistory,
    simRules,
    simCold,
    simDaily,
    simFolds,
    simCommissionsScale,
    simGroupBy,
    simCarryInOnly,
    simFilter,
    simRUnit,
    simPhaseView,
    isChangeRuleOn,
    type PosFilter,
    type PosGroupBy,
    type SimRUnit,
  } from "$lib/stores";
  import {
    applyPositionFilters,
    carryInModeFor,
    categoryCounts,
    clipToPeriod,
    filterChips,
    filterControls,
    loadPriceChanges,
    type FilterContext,
  } from "$lib/positionFilters";
  import {
    avgRR,
    combos,
    counted,
    cumulative,
    flipped,
    fmtSize,
    isExcluded,
    isExtreme,
    lateEffect,
    maxDrawdown,
    oneROf,
    peakCapital,
    resizedPnl,
    rulesLabel,
    simulateRows,
    tally,
    type SimRow,
    type SizeMode,
  } from "$lib/simulate";
  import {
    MAX_RULES,
    clampX,
    hasConditions,
    newRule,
    parseRulesParam,
    readFolds,
    readRules,
    ruleFactor,
    ruleStores,
    rulesParam,
    usesBreadth,
    usesChanges,
    usesHindsight,
    usesQqq,
    type SimFolds,
    type SimRule,
  } from "$lib/simRules";
  import { closedTrades, coldParam, coldPositions, defaultCold, formAt, parseColdParam, readCold, type ColdRule } from "$lib/simCold";
  import { byDay, dailyFactor, dailyParam, defaultDaily, parseDailyParam, pastLimit, readDaily, type DailyRule } from "$lib/simDaily";

  const POLL_MS = 30_000;
  const FILTERS = [
    { label: "All", value: "all" },
    { label: "Open only", value: "open" },
    { label: "Closed only", value: "closed" },
  ];
  const WHAT: Record<PosFilter, string> = { all: "positions", open: "open positions", closed: "closed positions" };
  const GROUP_BY = [
    { label: "Entry date", value: "entry" },
    { label: "Exit date", value: "exit" },
  ];
  const R_UNITS = [
    { label: "Same 1R", value: "actual" },
    { label: "Each its own 1R", value: "own" },
  ];
  const COMMISSIONS = [
    { label: "Scale with size", value: "scale" },
    { label: "Stay fixed", value: "fixed" },
  ];
  const COLORS = [
    { fill: "#5b6cff", ink: "#3442c9" },
    { fill: "#f97316", ink: "#c2410c" },
    { fill: "#14b8a6", ink: "#0f766e" },
    { fill: "#a855f7", ink: "#7e22ce" },
    { fill: "#ec4899", ink: "#be185d" },
  ];
  const DAILY_COLOR = "#84cc16";
  const COLD_COLOR = "#0ea5e9";
  let refreshing = $state(false);

  // ── Settings: the link first, then what this browser kept ──────────────
  function seedRules(): SimRule[] {
    if (browser) {
      const fromLink = parseRulesParam(page.url.searchParams.get("rules"));
      if (fromLink) return fromLink;
    }
    return readRules(get(simRules));
  }
  let rules = $state<SimRule[]>(seedRules());
  /** A link with rules but no cold streak was made without it, so it's off. */
  function seedCold(): ColdRule {
    if (browser) {
      const qs = page.url.searchParams;
      const fromLink = parseColdParam(qs.get("cold"));
      if (fromLink) return fromLink;
      if (qs.has("rules")) return { ...readCold(get(simCold)), on: false };
      return readCold(get(simCold));
    }
    return defaultCold();
  }
  let cold = $state<ColdRule>(seedCold());
  /** The same for the daily limit. */
  function seedDaily(): DailyRule {
    if (!browser) return defaultDaily();
    const qs = page.url.searchParams;
    const stored = readDaily(get(simDaily));
    return parseDailyParam(qs.get("daily")) ?? (qs.has("rules") ? { ...stored, on: false } : stored);
  }
  let daily = $state<DailyRule>(seedDaily());
  /** The cards as this browser left them, unless a link brought other rules. */
  function seedFolds(): SimFolds {
    const same = rulesParam(readRules(get(simRules))) === rulesParam(rules);
    return readFolds(same ? get(simFolds) : null, rules, daily.on, cold.on);
  }
  let folds = $state<SimFolds>(seedFolds());
  if (browser) {
    const qs = page.url.searchParams;
    const year = qs.get("year");
    if (year && /^(all|\d{4})$/.test(year)) setPeriod(year);
    const status = qs.get("filter");
    if (status === "all" || status === "open" || status === "closed") simFilter.set(status);
    const groupBy = qs.get("groupBy");
    if (groupBy === "entry" || groupBy === "exit") simGroupBy.set(groupBy);
    const carryIn = qs.get("carryIn");
    if (carryIn === "0" || carryIn === "1") simCarryInOnly.set(carryIn === "1");
    const comm = qs.get("comm");
    if (comm === "scale" || comm === "fixed") simCommissionsScale.set(comm === "scale");
  }
  $effect(() => simRules.set($state.snapshot(rules)));
  $effect(() => simCold.set($state.snapshot(cold)));
  $effect(() => simDaily.set($state.snapshot(daily)));
  $effect(() => simFolds.set($state.snapshot(folds)));

  // One-way, settings -> link; never reads the link back, so it can't loop.
  $effect(() => {
    const parts: string[] = [];
    if ($period !== "all") parts.push(`year=${$period}`);
    parts.push(`filter=${$simFilter}`);
    parts.push(`groupBy=${$simGroupBy}`);
    if ($simCarryInOnly) parts.push("carryIn=1");
    if (!$simCommissionsScale) parts.push("comm=fixed");
    if (rules.length) parts.push(`rules=${encodeURIComponent(rulesParam(rules))}`);
    if (daily.on) parts.push(`daily=${encodeURIComponent(dailyParam(daily))}`);
    if (cold.on) parts.push(`cold=${encodeURIComponent(coldParam(cold))}`);
    goto(`/positions/simulate?${parts.join("&")}`, { replaceState: true, noScroll: true, keepFocus: true });
  });

  // ── The positions ───────────────────────────────────────────────────────
  const carryInMode = $derived(carryInModeFor($simCarryInOnly, $simGroupBy));
  $effect(() => {
    void $period;
    void refreshSimPositions(carryInMode);
  });
  $effect(() => {
    if (lateOn) void refreshSimHistory();
  });
  const currency = $derived($simPositions?.positions[0]?.currency ?? "USD");

  /** The positions the status switch keeps, with something realized, cash
   *  left out. An open one counts by what it has sold so far. */
  const pool = $derived(
    ($simPositions?.positions ?? []).filter(
      (p) =>
        p.realized_pnl !== null &&
        p.asset_category !== "CASH" &&
        ($simFilter === "all" || p.is_open === ($simFilter === "open")),
    ),
  );
  const what = $derived(WHAT[$simFilter]);
  const dateOf = (p: Position): string | null => ($simGroupBy === "entry" ? p.open_date : p.exit_date);
  const carryIns = $derived(pool.filter((p) => p.is_carry_in).length);

  // What the rules' conditions need: the journal, and each rule's price
  // changes.
  void ensureJournal();
  const history = $derived($simHistory?.positions ?? []);
  const excludeRules = $derived(rules.filter((r) => r.on && r.mode === "e"));
  $effect(() => {
    // An off rule's too while it's open, for its popover's count.
    rules.forEach((r, i) => {
      if (r.on || !folds.rules[i]) loadPriceChanges(pool, r.filters.changeRules);
    });
    // The last two rules need the Exclude rules judged on every year too.
    if (lateOn) for (const r of excludeRules) if (usesChanges(r.filters)) loadPriceChanges(history, r.filters.changeRules);
  });

  // ── Matching ────────────────────────────────────────────────────────────
  const ctx = $derived<FilterContext>({
    dateOf,
    breadth: $breadthLookups,
    changes: $priceChanges,
    journal: $journal,
    qqq: $qqqAtEntry,
  });
  const outcomes = $derived(rules.map((r) => applyPositionFilters(pool, r.filters, ctx)));

  /** What a rule still waits for before it can be judged -- until then it
   *  matches nothing, rather than every position. */
  function waitingFor(r: SimRule, over: Position[] = pool): string {
    if (usesBreadth(r.filters) && !$breadthLookups.ok) return "Waiting for the breadth readings…";
    if (usesQqq(r.filters) && !$qqqAtEntry.ok) return "Waiting for QQQ's market phases…";
    if (usesChanges(r.filters)) {
      const tables = $priceChanges.tables;
      const pending = over.some(
        (p) =>
          p.open_date &&
          r.filters.changeRules.some((c) => isChangeRuleOn(c) && tables.get(c.days)?.get(changeKey(p.symbol, p.open_date!)) === undefined),
      );
      if (pending) return $priceChanges.error ? `Price changes couldn't load: ${$priceChanges.error}` : "Loading price changes…";
    }
    return "";
  }
  const waiting = $derived(rules.map((r) => waitingFor(r)));
  /** Each rule's factor, then the daily limit's and the cold streak's. */
  const dailyAt = $derived(rules.length);
  const coldAt = $derived(rules.length + 1);
  const factors = $derived([...rules.map(ruleFactor), dailyFactor(daily), cold.size]);
  /** The rules (from 1) that resize by realized P&L; one at × 1 changes
   *  nothing, so the total isn't hindsight. */
  const hindsightRules = $derived(
    rules.flatMap((r, i) => (r.on && usesHindsight(r.filters) && Math.abs(factors[i] - 1) > 1e-9 ? [i + 1] : [])),
  );
  const matchSets = $derived(outcomes.map((o, i) => (!rules[i].on || waiting[i] ? new Set<Position>() : new Set(o.filtered))));

  // ── The two rules that run last: the daily limit, then the cold streak ──
  const lateOn = $derived(daily.on || cold.on);
  const lateWaiting = $derived.by(() => {
    if (!lateOn) return "";
    if (!$simHistory) return $simHistoryError ? `Every year's trades couldn't load: ${$simHistoryError}` : "Loading every year's trades…";
    return excludeRules.map((r) => waitingFor(r, history)).find((w) => w) ?? "";
  });
  const lateReady = $derived(lateOn && !lateWaiting);
  /** What the Exclude rules leave out, of every year and of the page's. */
  const historyOut = $derived(
    new Set(lateReady ? excludeRules.flatMap((r) => applyPositionFilters(history, r.filters, ctx).filtered) : []),
  );
  const ruledIn = $derived(lateReady ? pool.filter((p) => !rules.some((r, i) => r.mode === "e" && matchSets[i].has(p))) : []);

  const days = $derived(lateReady && daily.on ? byDay(history, historyOut) : new Map<string, Position[]>());
  const past = $derived(dailyFactor(daily) === 1 ? new Set<string>() : pastLimit(days, daily.max));
  const dailySet = $derived(new Set(ruledIn.filter((p) => past.has(journalKey(p)))));
  /** The latest day the limit changed something on this page. */
  const dailyDay = $derived.by(() => {
    let date = "";
    for (const p of dailySet) if (p.open_date && p.open_date > date) date = p.open_date;
    return date ? { date, positions: days.get(date) ?? [] } : null;
  });

  /** The closed trades the cold streak looks back on: those taken. */
  const closed = $derived.by(() => {
    if (!lateReady || !cold.on) return null;
    const out = daily.skip && past.size ? new Set([...historyOut, ...history.filter((p) => past.has(journalKey(p)))]) : historyOut;
    return closedTrades(history, out);
  });
  /** What it resizes: not a position already left out, and nothing at 1×. */
  const coldSet = $derived.by(() => {
    if (!closed || cold.size === 1) return new Set<Position>();
    return coldPositions(daily.skip ? ruledIn.filter((p) => !dailySet.has(p)) : ruledIn, closed, cold);
  });
  const today = (): string => new Date().toLocaleDateString("en-CA");
  const coldNow = $derived(closed && formAt(closed, cold, today(), "99"));

  /** Each step's rows; the last are the page's. */
  const ownRows = $derived(simulateRows(pool, matchSets, factors, $simCommissionsScale));
  const limitedRows = $derived(daily.on ? simulateRows(pool, [...matchSets, dailySet], factors, $simCommissionsScale) : ownRows);
  const rows = $derived(cold.on ? simulateRows(pool, [...matchSets, dailySet, coldSet], factors, $simCommissionsScale) : limitedRows);
  const dailyEffect = $derived(daily.on ? lateEffect(ownRows, limitedRows, dateOf) : null);
  const coldEffect = $derived(cold.on ? lateEffect(limitedRows, rows, dateOf) : null);

  // ── Totals and risk ─────────────────────────────────────────────────────
  const grouped = $derived(combos(rows));
  const overlapCombos = $derived(grouped.list.filter((c) => c.hit.length > 1));
  const tA = $derived(tally(rows.map((r) => r.actual)));
  /** The simulated side counts what wasn't excluded. */
  const countedRows = $derived(counted(rows));
  const tS = $derived(tally(countedRows.map((r) => r.sim)));
  const excludedRows = $derived(rows.filter((r) => isExcluded(r.f)));
  const excludedActual = $derived(excludedRows.reduce((a, r) => a + r.actual, 0));
  const anyExcludeRule = $derived(rules.some((r) => r.on && r.mode === "e") || (daily.on && daily.skip));
  const resized = $derived(rows.filter((r) => Math.abs(r.f - 1) > 1e-9).length);
  const diff = $derived(tS.pnl - tA.pnl);
  const diffPct = $derived(tA.pnl ? (diff / Math.abs(tA.pnl)) * 100 : null);
  const series = $derived(cumulative(rows, dateOf));
  const capital = $derived(peakCapital(rows));
  const flips = $derived(flipped(rows));
  const whole = (v: number) => fmtMoneyWhole(v, currency);
  const plain = (v: number) => fmtMoneyWhole(Math.abs(v), currency).replace(/^[+−-]/, "");

  interface Risk {
    label: string;
    actual: string;
    sim: string;
    change: string;
    tone: "good" | "bad" | "flat";
  }
  function risk(label: string, a: number | null, s: number | null, fmt: (v: number) => string, higherIsGood: boolean): Risk {
    if (a === null || s === null) return { label, actual: a === null ? "—" : fmt(a), sim: s === null ? "—" : fmt(s), change: "", tone: "flat" };
    const same = Math.abs(s - a) <= 0.005 * Math.max(1, Math.abs(a));
    if (same) return { label, actual: fmt(a), sim: fmt(s), change: "No change", tone: "flat" };
    const up = s > a;
    const pctText = a ? `${up ? "+" : "−"}${Math.round(Math.abs(s / a - 1) * 100)}% ${up ? "higher" : "lower"}` : up ? "higher" : "lower";
    return { label, actual: fmt(a), sim: fmt(s), change: pctText, tone: up === higherIsGood ? "good" : "bad" };
  }
  const risks = $derived.by((): Risk[] => {
    const worstA = rows.length ? Math.min(0, ...rows.map((r) => r.actual)) : 0;
    const worstS = rows.length ? Math.min(0, ...rows.map((r) => r.sim)) : 0;
    const rate = (t: typeof tA) => (t.n ? t.wins / t.n : null);
    const wrA = rate(tA);
    const wrS = rate(tS);
    const wr = risk("Win rate", wrA, wrS, (v) => `${Math.round(v * 100)}%`, true);
    if (wrA !== null && wrS !== null) {
      const why = [
        ...(excludedRows.length ? [`${tA.wins} of ${tA.n} → ${tS.wins} of ${tS.n}`] : []),
        ...(flips.length ? [`${flips.length} flipped with fixed commissions`] : []),
      ];
      const pts = Math.round((wrS - wrA) * 1000) / 10;
      wr.change = !why.length
        ? "No change: no win or loss flips"
        : `${pts === 0 ? "No change" : `${pts > 0 ? "+" : "−"}${Math.abs(pts)} pts`} · ${why.join(" · ")}`;
    }
    return [
      risk("Max drawdown", maxDrawdown(series.map((p) => p.actual)), maxDrawdown(series.map((p) => p.sim)), plain, false),
      risk("Peak capital at work", capital.actual, capital.sim, plain, false),
      risk("Biggest single loss", -worstA, -worstS, plain, false),
      risk("Avg R:R", avgRR(tA), avgRR(tS), (v) => v.toFixed(2), true),
      risk("1R · average loss", oneROf(tA), oneROf(tS), plain, false),
      wr,
    ];
  });

  // ── The rule cards ──────────────────────────────────────────────────────
  const categories = $derived(categoryCounts(pool));
  const cards = $derived(
    rules.map((r, i) => {
      const stores = ruleStores(r);
      const controls = filterControls(stores, r.filters, outcomes[i], {
        breadthOk: $breadthLookups.ok,
        changeError: $priceChanges.error,
        clip: (d) => clipToPeriod(d, $period),
      });
      const g = rows.filter((row) => row.hit.includes(i));
      const t = tally(g.map((row) => row.actual));
      const alone = g.reduce((a, row) => a + resizedPnl(row.actual, num(row.p.commission), factors[i], $simCommissionsScale), 0);
      const overlaps = rules.flatMap((_, j) => {
        if (j === i) return [];
        const both = g.filter((row) => row.hit.includes(j)).length;
        const ff = factors[i] * factors[j];
        return both
          ? [
              {
                text: `${both} also match Rule ${j + 1}, so they're ${isExcluded(ff) ? "excluded" : fmtSize(ff)}`,
                extreme: isExtreme(ff),
                excluded: isExcluded(ff),
              },
            ]
          : [];
      });
      const over = g.filter((row) => row.hit.includes(dailyAt)).length;
      if (over) {
        const ff = factors[i] * factors[dailyAt];
        overlaps.push({ text: `${over} also go past the daily limit, so they're ${isExcluded(ff) ? "excluded" : fmtSize(ff)}`, extreme: isExtreme(ff), excluded: isExcluded(ff) });
      }
      const chilled = g.filter((row) => row.hit.includes(coldAt)).length;
      if (chilled) {
        const ff = factors[i] * cold.size;
        overlaps.push({ text: `${chilled} also fall in a cold streak, so they're ${fmtSize(ff)}`, extreme: isExtreme(ff), excluded: false });
      }
      const note =
        waiting[i] ||
        (Math.abs(factors[i] - 1) < 1e-9
          ? "X is 1, so this rule changes nothing."
          : !hasConditions(r.filters)
            ? rules[i].mode === "e"
              ? "No conditions: it excludes every position."
              : "No conditions: it resizes every position, on top of the other rules."
            : g.length === 0
              ? "No positions match this rule."
              : "");
      return {
        id: r.id,
        filters: {
          ...controls,
          pnl: controls.pnl && { ...controls.pnl, warning: "Uses hindsight: you only know this after the trade closes." },
          categories,
          matchCount: outcomes[i].filtered.length,
        },
        hindsight: usesHindsight(r.filters),
        chips: filterChips(stores, r.filters, $breadthLookups.ok, $journal?.groups),
        n: g.length,
        winRate: t.n ? `${Math.round((t.wins / t.n) * 100)}%` : "—",
        actual: t.pnl,
        alone,
        overlaps,
        note,
      };
    }),
  );
  function addRule() {
    if (rules.length >= MAX_RULES) return;
    folds.rules.push(false);
    rules.push(newRule(rules));
  }
  const rulesOn = $derived(rules.filter((r) => r.on).length);
  /** All on, or all off when they already are. */
  function toggleAll() {
    const on = rulesOn < rules.length;
    rules.forEach((_, i) => switchRule(i, on));
  }
  /** Turning a rule off collapses it too; turning it on leaves it as it is. */
  function switchRule(i: number, on: boolean) {
    rules[i].on = on;
    if (!on) folds.rules[i] = true;
  }
  const anyOpen = $derived(!folds.daily || !folds.cold || folds.rules.some((f) => !f));
  /** Every card collapsed, or every one open when they already are. */
  function foldAll() {
    const to = anyOpen;
    folds = { rules: rules.map(() => to), daily: to, cold: to };
  }
  function removeRule(i: number) {
    rules.splice(i, 1);
    folds.rules.splice(i, 1);
  }
  function setMode(i: number, mode: SizeMode) {
    rules[i].mode = mode;
  }
  function setX(i: number, x: number) {
    rules[i].x = clampX(x);
  }

  // ── Breakdown by combination of rules ──────────────────────────────────
  const rulesWord = (hit: number[]) => rulesLabel(hit, rules.length);
  const colorOf = (h: number) => (h === dailyAt ? DAILY_COLOR : h === coldAt ? COLD_COLOR : COLORS[h % COLORS.length].fill);
  const breakdown = $derived.by(() => {
    const line = (name: string, color: string, list: SimRow[], size: string, over: "" | "amber" | "red") => {
      const a = tally(list.map((r) => r.actual));
      const s = tally(list.map((r) => r.sim));
      return { name, color, n: list.length, winRate: a.n ? `${Math.round((a.wins / a.n) * 100)}%` : "—", actual: a.pnl, sim: s.pnl, size, over };
    };
    return [
      ...grouped.list.map((c) =>
        line(
          rulesWord(c.hit) + (c.hit.length > 1 ? "" : " only"),
          c.hit.length > 1 ? "var(--amber)" : colorOf(c.hit[0]),
          c.rows,
          fmtSize(c.f),
          c.hit.length > 1 && !isExcluded(c.f) ? (isExtreme(c.f) ? "red" : "amber") : "",
        ),
      ),
      line("Not resized", "var(--border-18)", grouped.rest, "×1", ""),
    ];
  });

  // ── R per position ──────────────────────────────────────────────────────
  // The simulated positions are copies carrying the simulated P&L, for the
  // R histogram and the phase section.
  const copies = $derived(rows.map((r) => ({ ...r.p, realized_pnl: String(r.sim) })));
  const actualOfCopy = $derived(new Map<Position, number>(copies.map((c, k) => [c, rows[k].actual])));
  const rowOfCopy = $derived(new Map<Position, SimRow>(copies.map((c, k) => [c, rows[k]])));
  const oneRActual = $derived(oneROf(tA));
  const oneRSim = $derived($simRUnit === "actual" ? oneRActual : oneROf(tS));
  const rItems = $derived<ReturnItem[]>(
    oneRSim ? copies.flatMap((c, k) => (isExcluded(rows[k].f) ? [] : [{ p: c, v: rows[k].sim / oneRSim }])) : [],
  );
  const rBase = $derived<ReturnItem[]>(oneRActual ? rows.map((r) => ({ p: r.p, v: r.actual / oneRActual })) : []);
  const oneRNote = $derived(
    oneRActual === null
      ? undefined
      : $simRUnit === "actual"
        ? `1R = ${fmtPriceLike(oneRActual, currency)}, the actual average loss, for both · simulated 1R would be ${oneROf(tS) === null ? "none" : fmtPriceLike(oneROf(tS)!, currency)}`
        : `Actual in its 1R (${fmtPriceLike(oneRActual, currency)}), simulated in its own (${oneROf(tS) === null ? "none" : fmtPriceLike(oneROf(tS)!, currency)})`,
  );

  // ── Picking a bar or a month lists its positions ───────────────────────
  let selectedBin = $state<number | null>(null);
  let phasePick = $state<PhasePick | null>(null);
  function selectBin(bin: number | null) {
    selectedBin = bin;
    if (bin !== null) phasePick = null;
  }
  function selectPhase(pick: PhasePick | null) {
    phasePick = pick;
    if (pick) selectedBin = null;
  }
  function setGroupBy(v: string) {
    if (v === $simGroupBy) return;
    simGroupBy.set(v as PosGroupBy);
    phasePick = null;
  }
  const listed = $derived.by((): { title: string; rows: SimRow[] } => {
    if (phasePick) {
      const pick = phasePick;
      const zone = zoneOf(MARKET_PHASES, pick.phase ?? undefined);
      return {
        title: `${zone?.label ?? "All phases"} · ${fmtMonthLong(pick.month)}`,
        rows: copies.filter((c) => inPick(c, pick, $simPhaseView, $simGroupBy, $qqqAtEntry)).map((c) => rowOfCopy.get(c)!),
      };
    }
    if (selectedBin !== null) {
      const bin = selectedBin;
      return {
        title: `Simulated ${binLabel(bin, "r")}`,
        rows: rItems.filter((it) => binOf(it.v, "r") === bin).map((it) => rowOfCopy.get(it.p)!),
      };
    }
    const changed = rows.filter((r) => Math.abs(r.f - 1) > 1e-9);
    return { title: "Resized positions", rows: changed };
  });
  const listedOut = $derived(listed.rows.filter((r) => isExcluded(r.f)).length);

  // ── The Positions table view ────────────────────────────────────────────
  const rowOfPosition = $derived(new Map<Position, SimRow>(rows.map((r) => [r.p, r])));
  const listedPositions = $derived(listed.rows.map((r) => r.p));
  const rulesTitle = (r: SimRow) => (r.hit.length ? `${rulesWord(r.hit)}` : "No rule");
  const sumOf = (ps: Position[], pick: (r: SimRow) => number) =>
    ps.reduce((a, p) => a + (rowOfPosition.get(p) ? pick(rowOfPosition.get(p)!) : 0), 0);
  const simColumns = $derived<ExtraColumn[]>([
    {
      key: "size",
      label: "Size",
      title: "The size the rules give it: their factors multiplied",
      width: 64,
      cell: (p) => {
        const r = rowOfPosition.get(p);
        if (!r) return { text: "" };
        if (isExcluded(r.f)) return { text: "Excluded", badge: true, title: rulesTitle(r) };
        return { text: fmtSize(r.f), strong: true, title: rulesTitle(r), tone: isExtreme(r.f) ? "neg" : undefined };
      },
    },
    {
      key: "sim",
      label: "Simulated",
      title: "Realized P&L at the simulated size",
      width: 120,
      cell: (p) => {
        const r = rowOfPosition.get(p);
        if (!r) return { text: "" };
        return isExcluded(r.f)
          ? { text: fmtMoney(0, currency), tone: "dim", title: "Excluded: never taken" }
          : { text: fmtMoney(r.sim, currency), tone: toneOf(r.sim), strong: true };
      },
      dayCell: (ps) => {
        const v = sumOf(ps, (r) => r.sim);
        return { text: fmtMoney(v, currency), tone: toneOf(v), strong: true };
      },
    },
    {
      key: "diff",
      label: "Difference",
      title: "Simulated − actual",
      width: 112,
      cell: (p) => {
        const r = rowOfPosition.get(p);
        return r ? { text: fmtMoney(r.sim - r.actual, currency), tone: toneOf(r.sim - r.actual) } : { text: "" };
      },
      dayCell: (ps) => {
        const v = sumOf(ps, (r) => r.sim - r.actual);
        return { text: fmtMoney(v, currency), tone: toneOf(v) };
      },
    },
  ]);

  async function handleRefresh() {
    refreshing = true;
    try {
      await Promise.all([refreshSimPositions(carryInMode), lateOn ? refreshSimHistory() : null]);
    } finally {
      refreshing = false;
    }
  }
  onMount(() => {
    // The first request is the $effect above's.
    const id = setInterval(() => {
      void refreshSimPositions(carryInMode);
      if (lateOn) void refreshSimHistory();
    }, POLL_MS);
    return () => clearInterval(id);
  });
</script>

<svelte:head><title>Positions Simulate · IBKR Realized P&L</title></svelte:head>

{#snippet simPanel(p: Position)}
  {@const r = rowOfPosition.get(p)}
  <div class="sim-box">
    <div class="sim-head">Simulation</div>
    {#if !r}
      <div class="sim-none">Not in this simulation: the page's year, status or carry-ins leave it out.</div>
    {:else}
      <div class="sim-rules">
        {#if r.hit.length}
          {#each r.hit as h (h)}
            {@const chips = cards[h]?.chips ?? []}
            {@const form = h === coldAt && closed && p.open_date ? formAt(closed, cold, p.open_date, p.open_time) : null}
            <span class="sim-rule">
              <span class="dot" style:background={colorOf(h)}></span>
              {rulesWord([h])}
              <span class="sim-rule-what">{form ? `${form.wins} of ${form.seen.length} won before it` : h === dailyAt ? `past the first ${daily.max} that day` : chips.length ? chips.map((c) => c.label).join(" · ") : "every position"}</span>
              <b>{fmtSize(factors[h])}</b>
            </span>
          {/each}
        {:else}
          <span class="sim-none">No rule matches it, so it keeps its size.</span>
        {/if}
      </div>
      <dl class="sim-grid">
        <dt>Size</dt>
        <dd class:x={isExtreme(r.f)}><b>{fmtSize(r.f)}</b></dd>
        <dt>Quantity</dt>
        <dd>{fmtQty(num(p.quantity))} → {isExcluded(r.f) ? "0, never taken" : fmtQty(num(p.quantity) * r.f)}</dd>
        <dt>Actual P&amp;L</dt>
        <dd class={toneOf(r.actual)}>{fmtMoney(r.actual, currency)}</dd>
        <dt>Simulated P&amp;L</dt>
        <dd class={toneOf(r.sim)}><b>{fmtMoney(r.sim, currency)}</b></dd>
        <dt>Difference</dt>
        <dd class={toneOf(r.sim - r.actual)}>{fmtMoney(r.sim - r.actual, currency)}</dd>
      </dl>
    {/if}
  </div>
{/snippet}

<div class="page">
  <PageHeader eyebrow="Round-trip P&amp;L · {what}" title="Positions Simulate" sticky onRefresh={handleRefresh} {refreshing}>
    {#snippet right()}
      <PeriodPicker />
      <SegToggle options={FILTERS} active={$simFilter} onChange={(v) => simFilter.set(v as PosFilter)} />
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$simPositionsError, $simPositions?.flex_error]} />

  {#if $simPositionsLoading && !$simPositions}
    <SkeletonCard height={420} rows={6} />
  {:else if $simPositions}
    <div class="toolbar">
      <p class="lede">
        What if you had sized differently? Each rule resizes the positions it matches; where rules overlap, their sizes
        multiply. The daily limit and the cold streak always run last.
      </p>
      <div class="toolbar-right">
        <CarryInToggle
          active={$simCarryInOnly}
          count={$simPositions.carry_in_count}
          groupBy={$simGroupBy}
          onToggle={() => simCarryInOnly.update((v) => !v)}
        />
        <span class="group-label">Group by</span>
        <SegToggle options={GROUP_BY} active={$simGroupBy} onChange={setGroupBy} />
      </div>
    </div>

    <div class="top">
      <div class="rules">
        <div class="rules-head">
          <span class="h">Rules {#if rules.length}<span class="hint">{rulesOn} of {rules.length} on</span>{/if}</span>
          <span class="alls">
            <button class="all" onclick={foldAll}>{anyOpen ? "Collapse" : "Expand"} all</button>
            {#if rules.length}
              <button class="all" onclick={toggleAll}>Turn all {rulesOn < rules.length ? "on" : "off"}</button>
            {/if}
          </span>
        </div>
        {#each rules as r, i (r.id)}
          {@const c = cards[i]}
          {#if c}
            <SimRuleCard
              no={i + 1}
              color={COLORS[i % COLORS.length]}
              on={r.on}
              onToggle={() => switchRule(i, !r.on)}
              folded={folds.rules[i]}
              onFold={() => (folds.rules[i] = !folds.rules[i])}
              mode={r.mode}
              x={r.x}
              onMode={(m) => setMode(i, m)}
              onX={(x) => setX(i, x)}
              onRemove={() => removeRule(i)}
              filters={c.filters}
              chips={c.chips}
              hindsight={c.hindsight}
              n={c.n}
              winRate={c.winRate}
              actual={c.actual}
              alone={c.alone}
              overlaps={c.overlaps}
              note={c.note}
              {currency}
            />
          {/if}
        {/each}
        {#if rules.length < MAX_RULES}
          <button class="add" onclick={addRule}>+ Add a rule</button>
        {/if}
        <SimDailyCard
          rule={daily}
          color={DAILY_COLOR}
          onChange={(c) => {
            Object.assign(daily, c);
            if (c.on === false) folds.daily = true;
          }}
          folded={folds.daily}
          onFold={() => (folds.daily = !folds.daily)}
          day={dailyDay}
          n={dailySet.size}
          effect={dailyEffect}
          coldNext={cold.on}
          note={daily.on ? lateWaiting : ""}
          {currency}
        />
        <SimColdCard
          rule={cold}
          color={COLD_COLOR}
          onChange={(c) => {
            Object.assign(cold, c);
            if (c.on === false) folds.cold = true;
          }}
          folded={folds.cold}
          onFold={() => (folds.cold = !folds.cold)}
          now={coldNow}
          n={coldSet.size}
          effect={coldEffect}
          note={cold.on ? lateWaiting : ""}
          {currency}
        />
        <div class="opt">
          <div class="label">Commissions</div>
          <SegToggle
            options={COMMISSIONS}
            active={$simCommissionsScale ? "scale" : "fixed"}
            onChange={(v) => simCommissionsScale.set(v === "scale")}
          />
          <div class="opt-hint">
            Scale: a bigger order pays more per-share commission. Fixed: each position keeps the commission it paid.
          </div>
        </div>
      </div>

      <div class="results">
        <SimHindsightWarning rules={hindsightRules} />
        <SimOverlapWarning combos={overlapCombos} {currency} {factors} ruleCount={rules.length} dayOf={(r) => dateOf(r.p)} />

        <div class="kpis">
          <div class="kpi">
            <div class="k-label">Actual realized</div>
            <div class="k-val {toneOf(tA.pnl)}">{fmtMoney(tA.pnl, currency)}</div>
            <div class="k-sub">{tA.n} {what}, {$simGroupBy === "entry" ? "by entry date" : "by exit date"}</div>
          </div>
          <div class="kpi sim">
            <div class="k-label">Simulated realized</div>
            <div class="k-val {toneOf(tS.pnl)}">{fmtMoney(tS.pnl, currency)}</div>
            <div class="k-sub">
              {excludedRows.length ? `${tS.n} counted, ` : ""}{#if hindsightRules.length}<span class="hindsight">with hindsight</span
                >{:else}with the rules on the left{/if}
            </div>
          </div>
          <div class="kpi">
            <div class="k-label">Difference</div>
            <div class="k-val {toneOf(diff)}">{fmtMoney(diff, currency)}</div>
            <div class="k-sub">
              {diffPct === null ? "—" : `${diffPct >= 0 ? "+" : "−"}${Math.abs(Math.round(diffPct * 10) / 10)}%`} on actual
            </div>
          </div>
          {#if anyExcludeRule}
            <div class="kpi">
              <div class="k-label">Excluded</div>
              <div class="k-val">{excludedRows.length} <small>of {rows.length}</small></div>
              <div class="k-sub">
                {#if excludedRows.length}
                  <span class={toneOf(excludedActual)}>{fmtMoney(excludedActual, currency)}</span> actual left out
                {:else}
                  no position left out
                {/if}
              </div>
            </div>
          {:else}
            <div class="kpi">
              <div class="k-label">Resized</div>
              <div class="k-val">{resized} <small>of {rows.length}</small></div>
              <div class="k-sub">positions a rule changed</div>
            </div>
          {/if}
        </div>
        <div class="carry">
          {#if $simCarryInOnly}
            Carry-ins only. They have no entry date, so a rule with breadth or price change conditions never matches them.
          {:else if $simGroupBy === "entry"}
            {$simPositions.carry_in_count} carry-in{$simPositions.carry_in_count === 1 ? "" : "s"} left out: they have no entry
            date.
          {:else if carryIns > 0}
            Includes {carryIns} carry-in{carryIns === 1 ? "" : "s"}. With no entry date, a rule with breadth or price change
            conditions never matches them.
          {/if}
        </div>

        <div class="risks">
          {#each risks as k (k.label)}
            <div class="risk">
              <div class="k-label">{k.label}</div>
              <div class="r-val"><span class="r-a">{k.actual}</span> → {k.sim}</div>
              <div class="r-change {k.tone}">{k.change}</div>
            </div>
          {/each}
        </div>

        <SimCumulativeChart {series} {currency} by={$simGroupBy === "entry" ? "by entry date" : "by exit date"} />

        <div class="panel">
          <div class="p-head">
            <div class="p-title">Where the difference comes from</div>
            <div class="p-cap">
              One row per combination of rules, so every position sits in one row and the rows add up to the total.
            </div>
          </div>
          <div class="table-box">
            <table class="breakdown">
              <thead>
                <tr>
                  <th>Rules</th><th class="r">Positions</th><th class="r">Win rate</th><th class="r">Actual</th><th class="r">Size</th
                  ><th class="r">Simulated</th><th class="r">Difference</th>
                </tr>
              </thead>
              <tbody>
                {#each breakdown as b (b.name)}
                  <tr class={b.over}>
                    <td><span class="sw" style:background={b.color}></span>{b.name}</td>
                    <td class="r">{b.n}</td>
                    <td class="r">{b.winRate}</td>
                    <td class="r {toneOf(b.actual)}">{whole(b.actual)}</td>
                    <td class="r">{b.size}</td>
                    <td class="r {toneOf(b.sim)}">{whole(b.sim)}</td>
                    <td class="r {toneOf(b.sim - b.actual)}">{whole(b.sim - b.actual)}</td>
                  </tr>
                {/each}
                <tr class="total">
                  <td>Total</td>
                  <td class="r">{rows.length}</td>
                  <td class="r">{tA.n ? `${Math.round((tA.wins / tA.n) * 100)}%` : "—"}</td>
                  <td class="r {toneOf(tA.pnl)}">{whole(tA.pnl)}</td>
                  <td class="r"></td>
                  <td class="r {toneOf(tS.pnl)}">{whole(tS.pnl)}</td>
                  <td class="r {toneOf(diff)}">{whole(diff)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="p-foot">
            1R is the average loss, so resizing some positions moves Avg R:R and every position's R, including those no
            rule touched. Win rate holds while commissions scale; with fixed commissions a small win or loss can flip.
            Realized P&amp;L can't be a condition, since a size can't depend on how the trade ended.
          </div>
        </div>
      </div>
    </div>

    <div class="gap"></div>
    <ReturnHistogram
      items={rItems}
      base={rBase}
      unit="r"
      showUnits={false}
      oneR={oneRSim}
      {oneRNote}
      outline={{ caption: "Filled bars are simulated; the dashed outline is the bar for the actual positions.", row: "Actual" }}
      {currency}
      selected={selectedBin}
      onSelect={selectBin}
    >
      {#snippet banner()}
        <div class="r-banner">
          <SegToggle options={R_UNITS} active={$simRUnit} onChange={(v) => simRUnit.set(v as SimRUnit)} />
          <span>
            {$simRUnit === "actual"
              ? "Both in the actual 1R: a position resized ×2 shows twice its R."
              : "Simulated in its own 1R, as Stats would show it had this been the real sizing."}
          </span>
        </div>
      {/snippet}
    </ReturnHistogram>

    <div class="gap"></div>
    <PhaseMonthly
      positions={copies}
      actualOf={(p) => actualOfCopy.get(p) ?? 0}
      excludedOf={(p) => isExcluded(rowOfCopy.get(p)?.f ?? 1)}
      view={$simPhaseView}
      onView={(v) => simPhaseView.set(v)}
      groupBy={$simGroupBy}
      {currency}
      selected={phasePick}
      onSelect={selectPhase}
    />

    <div class="gap"></div>
    <div class="panel" class:head-only={listed.rows.length > 0}>
      <div class="p-head row">
        <div>
          <div class="p-title">
            {listed.title} · {listed.rows.length} position{listed.rows.length === 1 ? "" : "s"}{listedOut ? `, ${listedOut} excluded` : ""}
          </div>
          <div class="p-cap">
            {phasePick || selectedBin !== null
              ? "Picked in a chart above."
              : anyExcludeRule
                ? "Every position a rule resized or excluded, by day. Excluded ones stay listed, so you can see what was cut."
                : "Every position a rule resized, by day. Click a bar or a month above to list those instead."}
          </div>
        </div>
        <div class="p-ctrls">
          {#if phasePick || selectedBin !== null}
            <button class="let-go" onclick={() => ((phasePick = null), (selectedBin = null))}>Show resized positions</button>
          {/if}
        </div>
      </div>
      {#if listed.rows.length}
        <div class="view-note">
          <b>Size</b>, <b>Simulated</b> and <b>Difference</b> are pinned after Realized P&amp;L. Click a ticker for its side
          panel.
        </div>
      {:else}
        <div class="empty">No positions here.</div>
      {/if}
    </div>
    {#if listed.rows.length}
      <div class="table-gap"></div>
      <PositionsBrowser
        positions={listedPositions}
        all={$simPositions.positions}
        {currency}
        groupBy={$simGroupBy}
        showReturn
        oneR={oneRActual}
        extraColumns={simColumns}
        panelTop={simPanel}
      />
    {/if}
  {:else}
    <div class="panel-empty">Could not load positions. Check that the backend is running on port 9001.</div>
  {/if}
</div>

<style>
  .page {
    padding: var(--page-py) var(--page-px);
    width: 100%;
  }
  .gap {
    height: 24px;
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .lede {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--dim-70);
  }
  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .group-label,
  .label,
  .k-label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .top {
    display: grid;
    grid-template-columns: minmax(320px, 380px) minmax(0, 1fr);
    gap: 20px;
    align-items: start;
  }
  @media (max-width: 1000px) {
    .top {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .rules,
  .results {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .rules-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .rules-head .h {
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
  }
  .hint,
  .opt-hint {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--dim-55);
  }
  .add {
    padding: 12px;
    border: 1px dashed var(--border-18);
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--accent);
    font-family: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .add:hover {
    background: var(--accent-bg);
  }
  .opt {
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-lg);
    padding: 14px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .alls {
    display: flex;
    gap: 14px;
  }
  .all {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
  }
  .risks {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  @media (max-width: 1200px) {
    .kpis {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .risks {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .kpi,
  .risk {
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-lg);
    padding: 12px 16px;
    min-width: 0;
  }
  .kpi.sim {
    border-color: rgba(91, 108, 255, 0.35);
  }
  .kpi.sim .k-label {
    color: var(--accent);
  }
  .k-val {
    margin-top: 6px;
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
  }
  .k-val small {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--dim-55);
  }
  .k-sub {
    margin-top: 2px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .hindsight {
    color: var(--amber);
  }
  .carry {
    font-size: var(--text-xs);
    color: var(--dim-70);
  }
  .carry:empty {
    display: none;
  }
  .r-val {
    margin-top: 4px;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  .r-a {
    color: var(--dim-55);
    font-weight: var(--weight-medium);
  }
  .r-change {
    margin-top: 2px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .r-change.good {
    color: var(--up);
  }
  .r-change.bad {
    color: var(--dn);
  }
  .pos {
    color: var(--up);
  }
  .neg {
    color: var(--dn);
  }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
  }
  .p-head {
    padding: 14px 22px;
    border-bottom: 1px solid var(--border-05);
  }
  .panel.head-only .p-head {
    border-bottom: 0;
  }
  .p-head.row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }
  .p-title {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
  }
  .p-cap {
    margin-top: 2px;
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  .p-foot {
    padding: 10px 22px 14px;
    font-size: var(--text-xs);
    color: var(--dim-55);
    line-height: 1.5;
  }
  .table-box {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }
  table.breakdown {
    min-width: 620px;
  }
  th {
    text-align: left;
    padding: 8px 12px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  td {
    padding: 8px 12px;
    border-top: 1px solid var(--border-05);
  }
  th:first-child,
  td:first-child {
    padding-left: 22px;
  }
  .r {
    text-align: right;
  }
  .sw {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 8px;
  }
  tr.amber {
    background: var(--amber-bg);
  }
  tr.red {
    background: var(--dn-bg);
  }
  tr.total td {
    font-weight: var(--weight-bold);
  }
  .x {
    color: var(--dn);
    font-weight: var(--weight-bold);
  }
  .r-banner {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 22px 0;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .p-ctrls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .view-note {
    padding: 10px 22px 12px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .view-note b {
    color: var(--accent);
    font-weight: var(--weight-semibold);
  }
  .table-gap {
    height: 10px;
  }
  .sim-box {
    margin-bottom: 14px;
    padding: 12px 14px;
    border: 1px solid rgba(91, 108, 255, 0.22);
    border-radius: var(--radius-lg);
    background: rgba(91, 108, 255, 0.06);
    font-size: var(--text-sm);
  }
  .sim-head {
    margin-bottom: 8px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--accent);
  }
  .sim-rules {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .sim-rule {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border: 1px solid rgba(91, 108, 255, 0.22);
    border-radius: var(--radius-pill);
    background: var(--surface);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }
  .sim-rule-what {
    font-weight: var(--weight-medium);
    color: var(--dim-55);
  }
  .sim-rule .dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }
  .sim-none {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .sim-grid {
    display: grid;
    grid-template-columns: max-content auto;
    gap: 4px 24px;
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .sim-grid dt {
    color: var(--dim-55);
  }
  .sim-grid dd {
    margin: 0;
  }
  .let-go {
    padding: 5px 10px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--dim-70);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .empty {
    padding: 10px 22px 14px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .panel-empty {
    padding: 40px;
    text-align: center;
    color: var(--dim-55);
  }
</style>
