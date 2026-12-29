<script lang="ts" module>
  import type { Position as ModPosition } from "$lib/api";
  import type { QqqAtEntry } from "$lib/qqqAtEntry";
  import type { PosGroupBy, StatsPhaseView } from "$lib/stores";

  /** A month of one phase picked in the chart: `phase` null for all
   *  phases; `month` as "2026-06". */
  export interface PhasePick {
    phase: string | null;
    month: string;
  }

  /** The day a position counts on, by the page's Group by: the day it was
   *  bought, or the day it was sold. */
  export const dayOf = (p: ModPosition, groupBy: PosGroupBy): string | null =>
    groupBy === "entry" ? p.open_date : p.exit_date;

  /** The QQQ market phase on a position's day (dayOf), as `view` sees it:
   *  the phase's key, null on a day before MA 200 exists, undefined when the
   *  day isn't known (a carry-in has no entry day) or QQQ has no close for
   *  it. */
  export function phaseKeyOf(
    p: ModPosition,
    view: StatsPhaseView,
    groupBy: PosGroupBy,
    q: QqqAtEntry,
  ): string | null | undefined {
    const day = dayOf(p, groupBy);
    if (!day) return undefined;
    const on = view === "then" ? q.phaseThen(day) : q.phaseDrawn(day);
    return on === undefined ? undefined : (on.zone?.key ?? null);
  }

  /** The month a position counts in, by the page's Group by: the month it
   *  was bought, or the month it was sold, as on Monthly P&L. */
  export const monthOf = (p: ModPosition, groupBy: PosGroupBy): string | undefined =>
    dayOf(p, groupBy)?.slice(0, 7);

  /** Whether a position is in a pick. */
  export function inPick(p: ModPosition, pick: PhasePick, view: StatsPhaseView, groupBy: PosGroupBy, q: QqqAtEntry): boolean {
    if (monthOf(p, groupBy) !== pick.month) return false;
    const key = phaseKeyOf(p, view, groupBy, q);
    return key !== undefined && key !== null && (pick.phase === null || key === pick.phase);
  }

  /** "June 2026". */
  export function fmtMonthLong(month: string): string {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  }
</script>

<script lang="ts">
  /**
   * Win rate, Realized P&L and positions for each QQQ market phase, month by
   * month: a card per phase (plus All phases)
   * with its totals, and under them the picked phase's months as P&L bars,
   * with positions and win rate under each month.
   *
   * The day is the one each position was bought or sold on, by the page's
   * Group by (`groupBy`): the phase is QQQ's that day (lib/qqqAtEntry),
   * either as it looked then or as today's chart draws it (`view`), and the
   * month is that day's. Positions with no phase -- a carry-in under Entry
   * date, or a day before QQQ's MA 200 -- are left out and counted.
   * Clicking a month picks it (onSelect); clicking it again lets go.
   *
   * Comparing with the actual P&L (`actualOf`), each bar is the simulated
   * month, a dashed outline the actual one, and the stretch between them is
   * striped green where the simulation did better and red where it did
   * worse. The amount is in the tooltip, and the table under the bars.
   */
  import SegToggle from "./SegToggle.svelte";
  import ZonePill from "./ZonePill.svelte";
  import { MARKET_PHASES, zoneOf } from "$lib/chartBackgrounds";
  import { fmtMoney, fmtMoneyWhole, num, toneOf } from "$lib/format";
  import { qqqAtEntry } from "$lib/qqqAtEntry";

  interface Props {
    /** The positions to count, after the page's filters. */
    positions: ModPosition[];
    /** What they are, by the page's status switch: "closed positions",
     *  "open positions" or "positions". */
    what?: string;
    view: StatsPhaseView;
    onView?: (view: StatsPhaseView) => void;
    /** Which month each position counts in: bought (entry) or sold (exit). */
    groupBy: PosGroupBy;
    currency?: string;
    selected?: PhasePick | null;
    onSelect?: (pick: PhasePick | null) => void;
    /** Positions Simulate: `positions` carry the simulated P&L, and this
     *  gives each one's actual P&L. The cards and months then show actual
     *  and the difference beside it, and Avg R:R as actual → simulated. */
    actualOf?: (p: ModPosition) => number;
    /** Positions Simulate: whether a position is excluded -- counted in
     *  the actual figures, left out of the simulated ones (positions, win
     *  rate, Avg R:R), not counted as a $0 trade. */
    excludedOf?: (p: ModPosition) => boolean;
  }
  let {
    positions,
    what = "closed positions",
    view,
    onView,
    groupBy,
    currency = "USD",
    selected = null,
    onSelect,
    actualOf,
    excludedOf,
  }: Props = $props();
  const compare = $derived(!!actualOf);
  const monthWord = $derived(groupBy === "entry" ? "bought" : "sold");

  const VIEWS = [
    { value: "then", label: "On the day" },
    { value: "drawn", label: "As drawn today" },
  ];
  const viewWords = $derived<Record<StatsPhaseView, string>>({ then: `on the day you ${monthWord}`, drawn: "as drawn today" });

  interface Row {
    p: ModPosition;
    key: string;
    month: string;
    pnl: number;
    /** The actual P&L, when comparing (else the same as pnl). */
    apnl: number;
    /** Excluded from the simulation: in the actual figures only. */
    out: boolean;
  }
  const rows = $derived.by((): Row[] => {
    const q = $qqqAtEntry;
    if (!q.ok) return [];
    const out: Row[] = [];
    for (const p of positions) {
      const key = phaseKeyOf(p, view, groupBy, q);
      const month = monthOf(p, groupBy);
      if (key && month) {
        const pnl = num(p.realized_pnl);
        out.push({ p, key, month, pnl, apnl: actualOf ? actualOf(p) : pnl, out: excludedOf?.(p) ?? false });
      }
    }
    return out;
  });
  const leftOut = $derived($qqqAtEntry.ok ? positions.length - rows.length : 0);
  /** How many change phase between the two views, for the "i". */
  const changed = $derived.by(() => {
    const q = $qqqAtEntry;
    if (!q.ok) return 0;
    let n = 0;
    for (const p of positions) {
      const a = phaseKeyOf(p, "then", groupBy, q);
      const b = phaseKeyOf(p, "drawn", groupBy, q);
      if (a && b && a !== b) n++;
    }
    return n;
  });

  // Every month from the first to the last, empty ones too -- but a run of
  // GAP_MIN or more months with nothing bought (or sold) folds away, marked on
  // the month after it (gapBefore), so years without trading don't fill
  // the chart.
  const GAP_MIN = 3;
  const allMonths = $derived.by(() => {
    if (!rows.length) return [];
    let lo = rows[0].month;
    let hi = lo;
    for (const r of rows) {
      if (r.month < lo) lo = r.month;
      if (r.month > hi) hi = r.month;
    }
    const out: string[] = [];
    let [y, m] = lo.split("-").map(Number);
    for (let s = lo; s <= hi; s = `${y}-${String(m).padStart(2, "0")}`) {
      out.push(s);
      if (++m > 12) {
        m = 1;
        y++;
      }
    }
    return out;
  });
  const months = $derived.by(() => {
    const used = new Set(rows.map((r) => r.month));
    const out: string[] = [];
    const gaps = new Map<string, number>();
    let run: string[] = [];
    for (const month of allMonths) {
      if (!used.has(month)) {
        run.push(month);
        continue;
      }
      if (run.length >= GAP_MIN) gaps.set(month, run.length);
      else out.push(...run);
      run = [];
      out.push(month);
    }
    return { list: out, gapBefore: gaps };
  });

  // The phases the positions were bought (or sold) in, in the background's order.
  const phases = $derived(MARKET_PHASES.zones.filter((z) => rows.some((r) => r.key === z.key)));

  interface Tally {
    /** Positions counted: the simulated side's, when comparing. */
    n: number;
    /** Every position, excluded ones too (the actual side's). */
    an: number;
    wins: number;
    pnl: number;
    /** Dollars won by the winners, and lost by the losers (positive). */
    winSum: number;
    losses: number;
    lossSum: number;
    /** The same, from the actual P&L (Positions Simulate). */
    apnl: number;
    aWins: number;
    aWinSum: number;
    aLosses: number;
    aLossSum: number;
  }
  function tally(list: Row[]): Tally {
    const t: Tally = { n: 0, an: list.length, wins: 0, pnl: 0, winSum: 0, losses: 0, lossSum: 0, apnl: 0, aWins: 0, aWinSum: 0, aLosses: 0, aLossSum: 0 };
    for (const r of list) {
      t.apnl += r.apnl;
      if (r.apnl > 0) {
        t.aWins++;
        t.aWinSum += r.apnl;
      } else if (r.apnl < 0) {
        t.aLosses++;
        t.aLossSum -= r.apnl;
      }
      if (r.out) continue;
      t.n++;
      t.pnl += r.pnl;
      if (r.pnl > 0) {
        t.wins++;
        t.winSum += r.pnl;
      } else if (r.pnl < 0) {
        t.losses++;
        t.lossSum -= r.pnl;
      }
    }
    return t;
  }
  const ofPhase = (key: string | null) => (key === null ? rows : rows.filter((r) => r.key === key));
  const cards = $derived([null, ...phases.map((z) => z.key)].map((key) => ({ key, ...tally(ofPhase(key)) })));
  const rate = (t: Tally) => (t.n ? (t.wins / t.n) * 100 : 0);
  /** Avg R:R: the average win $ ÷ the average loss $, as on Positions
   *  Overview's Monthly card; null without a win and a loss to divide. */
  const avgRR = (t: Tally) => (t.wins && t.losses ? t.winSum / t.wins / (t.lossSum / t.losses) : null);
  const fmtRR = (t: Tally) => avgRR(t)?.toFixed(1) ?? "—";
  const actualRR = (t: Tally) => (t.aWins && t.aLosses ? t.aWinSum / t.aWins / (t.aLossSum / t.aLosses) : null);
  /** "4.8 → 6.1" when comparing, else as fmtRR. */
  const fmtRRBoth = (t: Tally) => (compare ? `${actualRR(t)?.toFixed(1) ?? "—"} → ${fmtRR(t)}` : fmtRR(t));

  // The picked card; one that's gone after a filter or a switch falls back
  // to All phases.
  let picked = $state<string | null>(null);
  const phase = $derived(picked !== null && phases.some((z) => z.key === picked) ? picked : null);
  function pickCard(key: string | null) {
    picked = key;
    if (selected) onSelect?.(null);
  }
  const zone = $derived(zoneOf(MARKET_PHASES, phase ?? undefined));
  const phaseName = $derived(zone?.label ?? "All phases");

  const perMonth = $derived.by(() => {
    const list = ofPhase(phase);
    return months.list.map((month) => ({ month, ...tally(list.filter((r) => r.month === month)) }));
  });

  // One scale for every phase and All phases, so picking a card shows its
  // months against the same dollars. Bars grow up from the zero line for
  // a gain and down for a loss; the plot gives each side the room its
  // biggest needs.
  const PLOT = 180;
  const extent = $derived.by(() => {
    let up = 0;
    let dn = 0;
    for (const key of [null, ...phases.map((z) => z.key)]) {
      const list = ofPhase(key);
      for (const month of months.list) {
        const t = tally(list.filter((r) => r.month === month));
        // The outlines have to fit too, when comparing.
        for (const v of compare ? [t.pnl, t.apnl] : [t.pnl]) {
          if (v > up) up = v;
          if (-v > dn) dn = -v;
        }
      }
    }
    return { up, dn, per: up + dn > 0 ? PLOT / (up + dn) : 0 };
  });

  /** One month's drawing on one side of the zero line (1: above, -1:
   *  below), in px from it: the bar, the actual's outline, and the stretch
   *  between them. A month that flips from a loss to a gain has some on
   *  both sides. */
  function side(m: Tally, dir: 1 | -1) {
    const px = (v: number) => Math.max(0, v * dir) * extent.per;
    const mine = m.n > 0 && (dir === 1 ? m.pnl >= 0 : m.pnl < 0);
    const bar = mine ? Math.max(px(m.pnl), 2) : 0;
    const changed = compare && Math.abs(m.pnl - m.apnl) > 0.005;
    const actual = changed ? px(m.apnl) : 0;
    const from = changed ? Math.min(bar, actual) : 0;
    const gap = changed ? Math.max(bar, actual) - from : 0;
    return { mine, bar, actual, from, gap, height: Math.max(bar, actual), better: m.pnl > m.apnl };
  }
  /** "$774 better", "$364 worse", "No change". */
  const verdict = (d: number): string =>
    Math.abs(d) <= 0.005 ? "No change" : `${fmtMoney(Math.abs(d), currency).replace(/^\+/, "")} ${d > 0 ? "better" : "worse"}`;

  const shortMonth = (month: string) =>
    new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" });

  // The month's detail floats over the page, so the chart's sideways
  // scroll doesn't clip it.
  const TIP_W = 230;
  let tip = $state<{ i: number; left: number; bottom: number } | null>(null);
  function show(e: Event, i: number) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left + r.width / 2 - TIP_W / 2, window.innerWidth - TIP_W - 8));
    tip = { i, left, bottom: window.innerHeight - r.top + 6 };
  }
  const hide = () => (tip = null);
  const tipMonth = $derived(tip ? perMonth[tip.i] : null);

  // The newest months are the ones to see first: start scrolled to them.
  let scroller = $state<HTMLElement | null>(null);
  $effect(() => {
    void months.list.length;
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  });
  const isSel = (month: string) => !!selected && selected.phase === phase && selected.month === month;
  const whole = (v: number) => fmtMoneyWhole(v, currency);
</script>

{#snippet drawing(d: ReturnType<typeof side>, tone: "pos" | "neg")}
  {#if d.height > 0}
    <span class="stack {tone}" style:height="{d.height}px">
      {#if d.bar}<i class="bar {tone}" style:height="{d.bar}px"></i>{/if}
      {#if d.gap}
        <i class="diff {d.better ? 'better' : 'worse'}" class:over={d.bar > d.actual} style:--from="{d.from}px" style:height="{d.gap}px"></i>
      {/if}
      {#if d.actual > d.bar}
        <i class="ghost" style:height="{d.actual}px"></i>
      {:else if d.actual > 3 && d.gap > 0}
        <i class="was" style:--from="{d.actual}px"></i>
      {/if}
    </span>
  {/if}
{/snippet}

<div class="panel">
  <div class="hd">
    <div class="hd-left">
      <div class="eyebrow">By QQQ market phase · per month</div>
      <div class="title">
        {compare ? "Simulated Realized P&L in each market phase, against actual" : "Win rate, Realized P&L and positions in each market phase"}
      </div>
      <div class="caption">
        The QQQ market phase on the day you {monthWord}, by the month you {monthWord}. Pick a card to see that phase month by
        month.
      </div>
    </div>
    <div class="hd-right">
      <div class="switch">
        <SegToggle label="QQQ phase" options={VIEWS} active={view} onChange={(v) => onView?.(v as StatsPhaseView)} />
        <span class="info" tabindex="0" role="button" aria-label="About the two views">
          ⓘ
          <span class="info-box" role="tooltip">
            <b>On the day</b>: the phase worked out only from QQQ's closes up to the day you {monthWord}, what you could have
            seen then.<br /><br />
            <b>As drawn today</b>: the phase today's chart shows for that day, with hindsight. A sideways stretch is
            only known after 30 days and an uptrend only becomes a pullback once QQQ is 8% off its top, so the two
            often differ{#if changed}: {changed} of these {positions.length} positions change phase{/if}.
          </span>
        </span>
      </div>
      {#if rows.length}
        <div class="counts"><b>{rows.length}</b> {what} · the month you {monthWord}</div>
        <div class="hint">Hover a month for its numbers, click it to list its positions</div>
      {/if}
    </div>
  </div>

  <div class="body">
    {#if !$qqqAtEntry.ok}
      <div class="empty">Loading QQQ's daily prices…</div>
    {:else if !rows.length}
      <div class="empty">No {what} with a QQQ phase match these filters.</div>
    {:else}
      <div class="cards">
        {#each cards as c (c.key ?? "all")}
          <button class="card" class:sel={c.key === phase} aria-pressed={c.key === phase} onclick={() => pickCard(c.key)}>
            {#if c.key === null}
              <span class="all-pill">All phases</span>
            {:else}
              <ZonePill zone={zoneOf(MARKET_PHASES, c.key)} />
            {/if}
            <b class="c-pnl {toneOf(c.pnl)}">{whole(c.pnl)}</b>
            {#if compare}
              <span class="c-sub">actual <em>{whole(c.apnl)}</em> · <em class={toneOf(c.pnl - c.apnl)}>{whole(c.pnl - c.apnl)}</em></span>
            {/if}
            <span class="c-sub">Won <em class="pos">{whole(c.winSum)}</em> · Lost <em class="neg">{whole(-c.lossSum)}</em></span>
            <span class="c-sub"><em>{c.n}</em> position{c.n === 1 ? "" : "s"} · <em>{rate(c).toFixed(0)}%</em> win rate</span>
            <span class="c-sub" title={compare ? "Average win $ ÷ average loss $, actual → simulated" : "Average win $ ÷ average loss $"}
              ><em>{fmtRRBoth(c)}</em> avg R:R</span
            >
            <span class="c-bar"><i style:width="{rate(c)}%"></i></span>
          </button>
        {/each}
      </div>

      <div class="chart-head">
        <div class="chart-title">{phaseName} · Realized P&amp;L per month</div>
        {#if compare}
          <div class="legend">
            <span><i class="k-sim"></i>Simulated</span>
            <span><i class="k-act"></i>Actual</span>
            <span><i class="diff better"></i>Better</span>
            <span><i class="diff worse"></i>Worse</span>
          </div>
        {/if}
      </div>
      <div class="scroll" bind:this={scroller}>
        <div class="grid" style:--cols={months.list.length} onmouseleave={hide} role="group" aria-label="{phaseName} by month">
          <span class="row-k bars-k"></span>
          {#each perMonth as m, i (m.month)}
            {@const up = side(m, 1)}
            {@const dn = side(m, -1)}
            <button
              class="col"
              class:gap={months.gapBefore.has(m.month)}
              class:sel={isSel(m.month)}
              class:dim={!!selected && selected.phase === phase && !isSel(m.month)}
              disabled={!m.an}
              aria-label="{fmtMonthLong(m.month)}: {m.n} positions, {whole(m.pnl)}{compare ? `, actual ${whole(m.apnl)}, ${verdict(m.pnl - m.apnl)}` : ''}"
              aria-pressed={isSel(m.month)}
              onpointerenter={(e) => m.an && show(e, i)}
              onfocus={(e) => m.an && show(e, i)}
              onblur={hide}
              onclick={() => onSelect?.(isSel(m.month) ? null : { phase, month: m.month })}
            >
              <span class="up" style:height="{extent.up * extent.per + 18}px">
                {#if up.mine}<em class="pos">{whole(m.pnl)}</em>{/if}
                {@render drawing(up, "pos")}
              </span>
              <span class="dn" style:height="{extent.dn * extent.per + 18}px">
                {@render drawing(dn, "neg")}
                {#if dn.mine}
                  <em class="neg">{whole(m.pnl)}</em>
                {:else if !m.n}
                  <span class="none">{m.an ? "excluded" : "none"}</span>
                {/if}
              </span>
            </button>
          {/each}

          <span class="row-k"></span>
          {#each perMonth as m, i (m.month)}
            {@const skipped = months.gapBefore.get(m.month)}
            <span class="month" class:gap={!!skipped} title={skipped ? `${skipped} months with nothing ${monthWord} before it` : undefined}>
              {shortMonth(m.month)}
              {#if i === 0 || skipped || m.month.endsWith("-01")}<small>{m.month.slice(0, 4)}</small>{/if}
              {#if skipped}<small class="skip">{skipped} mo. none before</small>{/if}
            </span>
          {/each}

          <span class="row-k line">Positions</span>
          {#each perMonth as m (m.month)}
            <span class="cell line" class:gap={months.gapBefore.has(m.month)} class:nil={!m.n}>{m.n || "—"}</span>
          {/each}

          {#if compare}
            <span class="row-k line" title="The month's realized P&amp;L as it was">Actual</span>
            {#each perMonth as m (m.month)}
              <span class="cell line money" class:gap={months.gapBefore.has(m.month)} class:nil={!m.an} class:pos={m.apnl > 0} class:neg={m.apnl < 0}
                >{m.an ? whole(m.apnl) : "—"}</span
              >
            {/each}
            <span class="row-k line" title="Simulated − actual">Difference</span>
            {#each perMonth as m (m.month)}
              <span
                class="cell line money"
                class:gap={months.gapBefore.has(m.month)}
                class:nil={!m.an}
                class:pos={m.pnl - m.apnl > 0.005}
                class:neg={m.pnl - m.apnl < -0.005}>{m.an ? whole(m.pnl - m.apnl) : "—"}</span
              >
            {/each}
          {/if}

          <span class="row-k line" title="Dollars made by the month's winners">Won</span>
          {#each perMonth as m (m.month)}
            <span class="cell line money" class:gap={months.gapBefore.has(m.month)} class:nil={!m.n} class:pos={m.wins > 0}
              >{m.n ? whole(m.winSum) : "—"}</span
            >
          {/each}

          <span class="row-k line" title="Dollars lost by the month's losers">Lost</span>
          {#each perMonth as m (m.month)}
            <span class="cell line money" class:gap={months.gapBefore.has(m.month)} class:nil={!m.n} class:neg={m.losses > 0}
              >{m.n ? whole(-m.lossSum) : "—"}</span
            >
          {/each}

          <span class="row-k line" title="Positions with P&amp;L above $0 · below $0">Wins · losses</span>
          {#each perMonth as m (m.month)}
            <span class="cell line" class:gap={months.gapBefore.has(m.month)} class:nil={!m.n}>
              {#if m.n}<span class="pos">{m.wins}</span> · <span class="neg">{m.losses}</span>{:else}—{/if}
            </span>
          {/each}

          <span class="row-k line">Win rate</span>
          {#each perMonth as m (m.month)}
            <span class="cell line" class:gap={months.gapBefore.has(m.month)} class:nil={!m.n}>
              {#if m.n}<span class="rate" style:--a="{6 + rate(m) * 0.5}%">{rate(m).toFixed(0)}%</span>{:else}—{/if}
            </span>
          {/each}

          <span class="row-k line" title={compare ? "Average win $ ÷ average loss $, actual → simulated" : "Average win $ ÷ average loss $"}>Avg R:R</span>
          {#each perMonth as m (m.month)}
            <span class="cell line" class:gap={months.gapBefore.has(m.month)} class:nil={avgRR(m) === null}>{fmtRRBoth(m)}</span>
          {/each}
        </div>
      </div>
      {#if leftOut > 0}
        <div class="note">
          {leftOut} position{leftOut === 1 ? " is" : "s are"} left out: no QQQ phase on the day
          {leftOut === 1 ? "it was" : "they were"} {monthWord} ({#if groupBy === "entry"}opened before the loaded statements, or
          {/if}before QQQ has 200 days of prices).
        </div>
      {/if}
    {/if}
  </div>

  {#if tip && tipMonth}
    <div class="tip" role="tooltip" style:left="{tip.left}px" style:bottom="{tip.bottom}px" style:width="{TIP_W}px">
      <div class="t-head">{fmtMonthLong(tipMonth.month)} · {phaseName}</div>
      <div class="t-sub">Phase {viewWords[view]}</div>
      <div class="t-row">
        <span>Positions</span><b>{tipMonth.n}{#if tipMonth.an > tipMonth.n}<span class="t-dim"> · {tipMonth.an - tipMonth.n} excluded</span>{/if}</b>
      </div>
      <div class="t-row">
        <span>Won · {tipMonth.wins} position{tipMonth.wins === 1 ? "" : "s"}</span><b class="pos">{fmtMoney(tipMonth.winSum, currency)}</b>
      </div>
      <div class="t-row">
        <span>Lost · {tipMonth.losses} position{tipMonth.losses === 1 ? "" : "s"}</span><b class="neg"
          >{fmtMoney(-tipMonth.lossSum, currency)}</b
        >
      </div>
      <div class="t-row"><span>Win rate</span><b>{rate(tipMonth).toFixed(0)}%</b></div>
      <div class="t-row"><span>Avg R:R</span><b>{fmtRRBoth(tipMonth)}</b></div>
      <div class="t-row">
        <span>{compare ? "Simulated P&L" : "Realized P&L"}</span><b class={toneOf(tipMonth.pnl)}>{fmtMoney(tipMonth.pnl, currency)}</b>
      </div>
      {#if compare}
        <div class="t-row"><span>Actual P&amp;L</span><b class={toneOf(tipMonth.apnl)}>{fmtMoney(tipMonth.apnl, currency)}</b></div>
        <div class="t-row"><span>Difference</span><b class={toneOf(tipMonth.pnl - tipMonth.apnl)}>{verdict(tipMonth.pnl - tipMonth.apnl)}</b></div>
      {/if}
      <div class="t-row">
        <span>Per position</span><b class={toneOf(tipMonth.pnl)}>{tipMonth.n ? fmtMoney(tipMonth.pnl / tipMonth.n, currency) : "—"}</b>
      </div>
      <div class="t-foot">{isSel(tipMonth.month) ? "Click to let go" : "Click to list them below"}</div>
    </div>
  {/if}
</div>

<style>
  .t-dim {
    font-weight: var(--weight-medium);
    color: var(--dim-55);
  }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
  }
  .hd {
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px 22px;
    border-bottom: 1px solid var(--border-05);
  }
  .hd-left {
    flex: 1 1 320px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .eyebrow {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .title {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.01em;
    color: var(--text);
  }
  .caption {
    font-size: var(--text-2xs);
    color: var(--dim-45);
    letter-spacing: 0.01em;
    margin-top: 2px;
  }
  .hd-right {
    text-align: right;
    font-size: var(--text-xs);
    color: var(--dim-55);
    line-height: 1.6;
  }
  .hd-right b {
    color: var(--text);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  .hint {
    color: var(--dim-45);
  }
  .switch {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-bottom: 6px;
  }
  .info {
    position: relative;
    color: var(--dim-45);
    font-size: var(--text-sm);
    cursor: help;
    line-height: 1;
  }
  .info:hover,
  .info:focus-visible {
    color: var(--text);
    outline: none;
  }
  .info-box {
    display: none;
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    z-index: 20;
    width: 340px;
    padding: 12px 14px;
    background: var(--ink);
    color: var(--on-ink);
    border-radius: var(--radius-md);
    box-shadow: 0 10px 28px rgba(var(--ink-rgb), 0.2);
    font-size: var(--text-xs);
    line-height: 1.5;
    text-align: left;
  }
  .info-box b {
    color: inherit;
  }
  .info:hover .info-box,
  .info:focus .info-box {
    display: block;
  }

  .body {
    padding: 16px 22px 18px;
  }
  .empty {
    padding: 30px;
    text-align: center;
    font-size: var(--text-sm);
    color: var(--dim-55);
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 10px;
  }
  .card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 12px 14px;
    text-align: left;
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-md);
    font: inherit;
    color: var(--text);
    cursor: pointer;
  }
  .card:hover {
    border-color: var(--border-18);
  }
  .card.sel {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-bg);
  }
  .all-pill {
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: rgba(var(--ink-rgb), 0.06);
    color: var(--dim-70);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
  }
  .c-pnl {
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
  }
  .c-sub {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .c-sub em {
    font-style: normal;
    font-weight: var(--weight-semibold);
    color: var(--text);
  }
  .c-sub em.pos {
    color: var(--up);
  }
  .c-sub em.neg {
    color: var(--dn);
  }
  .c-bar {
    width: 100%;
    height: 4px;
    border-radius: 2px;
    background: var(--border-08);
  }
  .c-bar i {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
  }

  .chart-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 16px;
    margin: 20px 0 8px;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-size: var(--text-xs);
    color: var(--dim-60);
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .legend i {
    width: 14px;
    height: 10px;
    box-sizing: border-box;
    border-radius: 2px;
  }
  .k-sim {
    background: linear-gradient(90deg, var(--up) 50%, var(--dn) 50%);
  }
  .k-act {
    border: 1.5px dashed var(--dim-45);
  }
  .chart-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }
  .scroll {
    overflow-x: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: 84px repeat(var(--cols), minmax(64px, 1fr));
    font-variant-numeric: tabular-nums;
  }
  .row-k {
    position: sticky;
    left: 0;
    z-index: 1;
    background: var(--surface);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
    display: flex;
    align-items: center;
  }
  .col {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    font: inherit;
    cursor: pointer;
  }
  .col:disabled {
    cursor: default;
  }
  .col:not(:disabled):hover,
  .col:focus-visible {
    background: rgba(var(--ink-rgb), 0.035);
    outline: none;
  }
  .up,
  .dn {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .up {
    justify-content: flex-end;
    border-bottom: 1px solid var(--border-18);
  }
  /* From the zero line outwards: the bar, the actual's outline over it, and
     the stretch between the two. */
  .stack {
    position: relative;
    display: block;
    flex: none;
    width: 56%;
    max-width: 64px;
    transition: opacity 0.12s;
  }
  .stack i {
    position: absolute;
    left: 0;
    right: 0;
    box-sizing: border-box;
  }
  .stack.pos i {
    bottom: var(--from, 0);
  }
  .stack.neg i {
    top: var(--from, 0);
  }
  .diff.better {
    background: repeating-linear-gradient(135deg, rgba(21, 128, 61, 0.5) 0 3px, rgba(21, 128, 61, 0.12) 3px 7px);
  }
  .diff.worse {
    background: repeating-linear-gradient(135deg, rgba(185, 28, 28, 0.5) 0 3px, rgba(185, 28, 28, 0.12) 3px 7px);
  }
  /* The part of the bar past the actual. */
  .diff.over {
    background: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.55) 0 3px, transparent 3px 7px);
  }
  .ghost {
    border: 1.5px dashed var(--dim-45);
  }
  .pos .ghost {
    border-bottom: none;
    border-radius: 4px 4px 0 0;
  }
  .neg .ghost {
    border-top: none;
    border-radius: 0 0 4px 4px;
  }
  .was {
    border-top: 1.5px dashed var(--surface);
  }
  .bar.pos {
    background: var(--up);
    border-radius: 4px 4px 0 0;
  }
  .bar.neg {
    background: var(--dn);
    border-radius: 0 0 4px 4px;
  }
  .col.dim .stack {
    opacity: 0.3;
  }
  .col.sel .bar {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink);
  }
  .col em {
    font-style: normal;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    margin: 2px 0;
    white-space: nowrap;
  }
  .none {
    margin-top: 4px;
    font-size: var(--text-2xs);
    color: var(--dim-35);
  }
  .month {
    padding: 8px 0 10px;
    text-align: center;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-70);
  }
  .month small {
    display: block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-45);
  }
  /* Months with nothing bought (or sold) were folded away before this one. */
  .gap {
    border-left: 1.5px dashed var(--border-18);
  }
  .month .skip {
    color: var(--dim-35);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }
  .line {
    border-top: 1px solid var(--border-05);
    padding: 6px 0;
  }
  .cell {
    text-align: center;
    font-size: var(--text-xs);
    color: var(--text);
  }
  .cell.money {
    font-weight: var(--weight-semibold);
  }
  .cell.nil {
    color: var(--dim-35);
  }
  .rate {
    display: inline-block;
    min-width: 38px;
    padding: 1px 6px;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--accent) var(--a), transparent);
    font-weight: var(--weight-semibold);
  }
  .note {
    margin-top: 12px;
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  .pos {
    color: var(--up);
  }
  .neg {
    color: var(--dn);
  }

  .tip {
    position: fixed;
    z-index: 50;
    box-sizing: border-box;
    padding: 8px 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
    font-size: var(--text-xs);
    pointer-events: none;
  }
  .t-head {
    font-weight: var(--weight-semibold);
    color: var(--text);
  }
  .t-sub {
    color: var(--dim-55);
    font-size: var(--text-2xs);
    margin-bottom: 4px;
  }
  .t-row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
    margin-top: 3px;
  }
  .t-row b {
    color: var(--text);
    font-weight: var(--weight-semibold);
  }
  .t-row b.pos {
    color: var(--up);
  }
  .t-row b.neg {
    color: var(--dn);
  }
  .t-foot {
    color: var(--dim-45);
    font-size: var(--text-2xs);
    margin-top: 5px;
  }
</style>
