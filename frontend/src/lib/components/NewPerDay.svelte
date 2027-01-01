<script lang="ts">
  /**
   * New positions per day: how many you open a day, and how the day's later
   * ones do against its first. Three figures on top, then two charts.
   *
   * By place in the day: a Realized P&L bar for the 1st, 2nd, 3rd, 4th and
   * 5th-or-later new position of the day, or by the card's switch (`view`)
   * for days with 1, 2, 3, 4 and 5-or-more of them. Month by month: the
   * day's first two against the rest, a pair of bars per month.
   *
   * The day is always the one a position was opened on, whatever the page
   * groups by, and its place that day comes from `places` (lib/dayOrder),
   * worked out before the filters. Positions without one (a carry-in's
   * entry day isn't known) are left out and counted.
   * Clicking a bar picks it (onSelect); clicking it again lets go.
   * Pointing at a choice of the switch explains it, with where the same
   * three positions of one day would land.
   */
  import SegToggle from "./SegToggle.svelte";
  import type { Position } from "$lib/api";
  import { BUCKETS, EARLY, bucketName, bucketOf, halfName, type DayPick, type DayPlace } from "$lib/dayOrder";
  import { fmtMoney, fmtMoneyWhole, num, toneOf } from "$lib/format";
  import { fmtMonthLong, fmtMonthShort, monthAxis } from "$lib/monthAxis";
  import { avgRR, tally, winRateOf, type Tally } from "$lib/simulate";
  import type { StatsDayView } from "$lib/stores";

  interface Props {
    /** The positions to count, after the page's filters. */
    positions: Position[];
    places: Map<Position, DayPlace>;
    /** "closed positions", "open positions" or "positions". */
    what?: string;
    view: StatsDayView;
    onView?: (view: StatsDayView) => void;
    /** Whether the page's filters hide some of the positions. */
    filtered?: boolean;
    currency?: string;
    selected?: DayPick | null;
    onSelect?: (pick: DayPick | null) => void;
  }
  let {
    positions,
    places,
    what = "closed positions",
    view,
    onView,
    filtered = false,
    currency = "USD",
    selected = null,
    onSelect,
  }: Props = $props();

  const VIEWS = [
    { value: "order", label: "Order in the day" },
    { value: "busy", label: "How busy the day was" },
  ];

  const HELP: Record<StatsDayView, { title: string; how: string; ask: string; bars: string[]; lands: number[][] }> = {
    order: {
      title: "Order in the day",
      how: "Groups your positions by their place in the day: 1st, 2nd, 3rd…",
      ask: "Is my 3rd trade worse than my 1st?",
      bars: ["1st", "2nd", "3rd", "4th", "5th+"],
      lands: [[1], [2], [3], [], []],
    },
    busy: {
      title: "How busy the day was",
      how: "Groups your positions by how many you opened that day.",
      ask: "Do I do worse on days I trade a lot?",
      bars: ["1", "2", "3", "4", "5+"],
      lands: [[], [], [3, 2, 1], [], []],
    },
  };
  const HELP_W = 290;
  /** Not for a mouse only passing over the switch on its way elsewhere. */
  const HELP_WAIT = 200;
  let switchBox = $state<HTMLElement | null>(null);
  let help = $state<{ view: StatsDayView; left: number } | null>(null);
  let helpTimer: ReturnType<typeof setTimeout> | undefined;
  function point(v: string | null, button?: HTMLElement) {
    clearTimeout(helpTimer);
    if (v === null || !button) {
      help = null;
      return;
    }
    helpTimer = setTimeout(() => {
      if (!switchBox) return;
      // Under its button, right edges in line, kept on the screen.
      const right = button.getBoundingClientRect().right;
      const left = Math.max(8, Math.min(right - HELP_W, window.innerWidth - HELP_W - 8));
      help = { view: v as StatsDayView, left: left - switchBox.getBoundingClientRect().left };
    }, HELP_WAIT);
  }
  $effect(() => () => clearTimeout(helpTimer));
  const helpText = $derived(help ? HELP[help.view] : null);

  interface Row {
    day: string;
    month: string;
    place: DayPlace;
    pnl: number;
  }
  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    for (const p of positions) {
      const place = places.get(p);
      if (place && p.open_date) out.push({ day: p.open_date, month: p.open_date.slice(0, 7), place, pnl: num(p.realized_pnl) });
    }
    return out;
  });
  const leftOut = $derived(positions.length - rows.length);

  /** The days some rows were opened on, by how many were opened each: all
   *  of them, a position the page doesn't list too. */
  function daysOf(list: Row[]) {
    const sizes = [...new Map(list.map((r) => [r.day, r.place.size])).values()];
    const most = Math.max(0, ...sizes);
    return {
      n: sizes.length,
      avg: sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : 0,
      most,
      atMost: sizes.filter((s) => s === most).length,
      over: sizes.filter((s) => s > EARLY).length,
    };
  }
  const all = $derived(daysOf(rows));

  const PLOT = 170;
  /** Dollars to px: gains up from the zero line, losses down, each side
   *  with the room its biggest needs. */
  function extentOf(values: number[]) {
    const up = Math.max(0, ...values);
    const dn = Math.max(0, ...values.map((v) => -v));
    const per = up + dn > 0 ? PLOT / (up + dn) : 0;
    return { per, up: up * per, dn: dn * per };
  }

  const bars = $derived(
    BUCKETS.map((b) => {
      const list = rows.filter((r) => bucketOf(r.place, view) === b);
      return { b, name: bucketName(view, b), days: new Set(list.map((r) => r.day)).size, ...tally(list.map((r) => r.pnl)) };
    }),
  );
  const barExtent = $derived(extentOf(bars.map((b) => b.pnl)));

  const months = $derived(monthAxis(new Set(rows.map((r) => r.month))));
  const perMonth = $derived(
    months.list.map((month) => {
      const list = rows.filter((r) => r.month === month);
      const half = (late: boolean) => tally(list.filter((r) => r.place.no > EARLY === late).map((r) => r.pnl));
      return { month, days: daysOf(list), halves: [half(false), half(true)] };
    }),
  );
  const monthExtent = $derived(extentOf(perMonth.flatMap((m) => m.halves.map((h) => h.pnl))));

  const isBar = (b: number) => selected?.by === view && selected.bucket === b;
  const isHalf = (month: string, late: boolean) => selected?.by === "month" && selected.month === month && selected.late === late;

  const whole = (v: number) => fmtMoneyWhole(v, currency);
  const pct = (t: Tally) => `${((winRateOf(t) ?? 0) * 100).toFixed(0)}%`;
  const rr = (t: Tally) => avgRR(t)?.toFixed(1) ?? "—";
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  // A month's detail floats over the page, so the chart's sideways scroll
  // doesn't clip it.
  const TIP_W = 230;
  let tip = $state<{ i: number; late: boolean; left: number; bottom: number } | null>(null);
  function show(e: Event, i: number, late: boolean) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left + r.width / 2 - TIP_W / 2, window.innerWidth - TIP_W - 8));
    tip = { i, late, left, bottom: window.innerHeight - r.top + 6 };
  }
  const hide = () => (tip = null);
  const tipMonth = $derived(tip ? perMonth[tip.i] : undefined);
  const tipHalf = $derived(tip && tipMonth ? tipMonth.halves[+tip.late] : undefined);

  // The newest months are the ones to see first: start scrolled to them.
  let scroller = $state<HTMLElement | null>(null);
  $effect(() => {
    void months.list.length;
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  });
</script>

<div class="panel">
  <div class="hd">
    <div class="hd-left">
      <div class="eyebrow">New positions per day</div>
      <div class="title">How many you open a day, and how the later ones do</div>
      <div class="caption">
        Always by the day you opened them. Adding to a position you already hold isn't a new one; one that's still open takes its
        place in the day.
      </div>
    </div>
    {#if rows.length}
      <div class="hd-right">
        <div><b>{rows.length}</b> {what} · the day you opened them</div>
        <div class="hint">Click a bar to list its positions</div>
      </div>
    {/if}
  </div>

  <div class="body">
    {#if !rows.length}
      <div class="empty">No {what} with a known entry day match these filters.</div>
    {:else}
      <div class="kpis">
        <span><b>{all.avg.toFixed(1)}</b> a day on average</span>
        <span><b>{all.most}</b> the most, on {count(all.atMost, "day")}</span>
        <span><b>{all.over} of {all.n}</b> days had more than {EARLY}</span>
      </div>
      {#if filtered}
        <div class="note under">
          Over the days of the positions shown. Every position opened those days counts here and in the order, also the ones your
          filters hide.
        </div>
      {/if}

      <div class="chart-head">
        <div class="chart-title">Realized P&amp;L by {view === "order" ? "order in the day" : "how busy the day was"}</div>
        <div class="switch" bind:this={switchBox}>
          <SegToggle
            options={VIEWS}
            active={view}
            onChange={(v) => onView?.(v as StatsDayView)}
            onPoint={point}
            describedBy={help ? "day-view-help" : undefined}
          />
          {#if help && helpText}
            <div class="help" id="day-view-help" role="tooltip" style:left="{help.left}px" style:width="{HELP_W}px">
              <b>{helpText.title}</b>
              <span class="how">{helpText.how}</span>
              <span class="ask">{helpText.ask}</span>
              <div class="lands" aria-hidden="true">
                {#each helpText.lands as chips}
                  <span class="stack">{#each chips as n}<i>{n}</i>{/each}</span>
                {/each}
                {#each helpText.bars as name}<span class="how">{name}</span>{/each}
              </div>
              <span class="how small">Example: you open 3 positions in one day</span>
            </div>
          {/if}
        </div>
      </div>
      <div class="scroll">
        <div class="grid places" role="group" aria-label="Realized P&L by place in the day">
          <span class="row-k"></span>
          {#each bars as b (b.b)}
            <button
              class="col"
              class:sel={isBar(b.b)}
              class:dim={selected?.by === view && !isBar(b.b)}
              disabled={!b.n}
              aria-label="{b.name}: {count(b.n, 'position')}, {whole(b.pnl)}"
              aria-pressed={isBar(b.b)}
              onclick={() => onSelect?.(isBar(b.b) ? null : { by: view, bucket: b.b })}
            >
              <span class="up" style:height="{barExtent.up + 20}px">
                {#if b.n && b.pnl >= 0}
                  <em class={toneOf(b.pnl)}>{whole(b.pnl)}</em>
                  <i class="bar pos" style:height="{Math.max(b.pnl * barExtent.per, 2)}px"></i>
                {/if}
              </span>
              <span class="dn" style:height="{barExtent.dn + 20}px">
                {#if b.n && b.pnl < 0}
                  <i class="bar neg" style:height="{Math.max(-b.pnl * barExtent.per, 2)}px"></i>
                  <em class="neg">{whole(b.pnl)}</em>
                {:else if !b.n}
                  <span class="none">none</span>
                {/if}
              </span>
            </button>
          {/each}

          <span class="row-k"></span>
          {#each bars as b (b.b)}<span class="name">{b.name}</span>{/each}
          <span class="row-k line">Positions</span>
          {#each bars as b (b.b)}
            <span class="cell line" class:nil={!b.n}>{b.n ? (view === "busy" ? `${b.n} on ${count(b.days, "day")}` : b.n) : "—"}</span>
          {/each}
          <span class="row-k line" title="Positions with P&amp;L above $0 · below $0">Won · lost</span>
          {#each bars as b (b.b)}
            <span class="cell line" class:nil={!b.n}>
              {#if b.n}<span class="pos">{b.wins}</span> · <span class="neg">{b.losses}</span>{:else}—{/if}
            </span>
          {/each}
          <span class="row-k line">Win rate</span>
          {#each bars as b (b.b)}<span class="cell line" class:nil={!b.n}>{b.n ? pct(b) : "—"}</span>{/each}
          <span class="row-k line" title="Average win $ ÷ average loss $">Avg R:R</span>
          {#each bars as b (b.b)}<span class="cell line" class:nil={avgRR(b) === null}>{rr(b)}</span>{/each}
          <span class="row-k line" title="Realized P&amp;L ÷ positions">Per position</span>
          {#each bars as b (b.b)}
            <span class="cell line money {b.n ? toneOf(b.pnl) : 'nil'}">{b.n ? whole(b.pnl / b.n) : "—"}</span>
          {/each}
        </div>
      </div>

      <div class="chart-head second">
        <div class="chart-title">Month by month</div>
        <div class="legend">
          <span><i class="early"></i>1st and 2nd of the day</span>
          <span><i class="late"></i>3rd and later</span>
        </div>
      </div>
      <div class="scroll" bind:this={scroller}>
        <div class="grid months" style:--cols={months.list.length} role="group" aria-label="Realized P&L by month" onmouseleave={hide}>
          <span class="row-k"></span>
          {#each perMonth as m, i (m.month)}
            <span class="pair" class:gap={months.gapBefore.has(m.month)}>
              {#each m.halves as h, late}
                {@const sel = isHalf(m.month, !!late)}
                <button
                  class="col"
                  class:sel
                  class:dim={selected?.by === "month" && !sel}
                  disabled={!h.n}
                  aria-label="{fmtMonthLong(m.month)}, {halfName(!!late)}: {count(h.n, 'position')}, {whole(h.pnl)}"
                  aria-pressed={sel}
                  onpointerenter={(e) => (h.n ? show(e, i, !!late) : hide())}
                  onfocus={(e) => h.n && show(e, i, !!late)}
                  onblur={hide}
                  onclick={() => onSelect?.(sel ? null : { by: "month", month: m.month, late: !!late })}
                >
                  <span class="up" style:height="{monthExtent.up + 8}px">
                    {#if h.n && h.pnl >= 0}
                      <i class="bar pos {late ? 'late' : 'early'}" style:height="{Math.max(h.pnl * monthExtent.per, 2)}px"></i>
                    {/if}
                  </span>
                  <span class="dn" style:height="{monthExtent.dn + 8}px">
                    {#if h.n && h.pnl < 0}
                      <i class="bar neg {late ? 'late' : 'early'}" style:height="{Math.max(-h.pnl * monthExtent.per, 2)}px"></i>
                    {/if}
                  </span>
                </button>
              {/each}
            </span>
          {/each}

          <span class="row-k"></span>
          {#each perMonth as m, i (m.month)}
            {@const skipped = months.gapBefore.get(m.month)}
            <span class="name" class:gap={!!skipped} title={skipped ? `${skipped} months with nothing opened before it` : undefined}>
              {fmtMonthShort(m.month)}
              {#if i === 0 || skipped || m.month.endsWith("-01")}<small>{m.month.slice(0, 4)}</small>{/if}
              {#if skipped}<small class="skip">{skipped} mo. none before</small>{/if}
            </span>
          {/each}
          <span class="row-k line" title="New positions ÷ days with one">New a day</span>
          {#each perMonth as m (m.month)}
            <span class="cell line" class:gap={months.gapBefore.has(m.month)} class:nil={!m.days.n}>{m.days.n ? m.days.avg.toFixed(1) : "—"}</span>
          {/each}
          <span class="row-k line" title="Days with more than {EARLY} new positions">Days over {EARLY}</span>
          {#each perMonth as m (m.month)}
            <span class="cell line" class:gap={months.gapBefore.has(m.month)} class:nil={!m.days.n}>{m.days.n ? m.days.over : "—"}</span>
          {/each}
          {#each [0, 1] as late}
            <span class="row-k line">{halfName(!!late)}</span>
            {#each perMonth as m (m.month)}
              {@const h = m.halves[late]}
              <span class="cell line money {h.n ? toneOf(h.pnl) : 'nil'}" class:gap={months.gapBefore.has(m.month)}>{h.n ? whole(h.pnl) : "—"}</span>
            {/each}
          {/each}
        </div>
      </div>
      {#if leftOut > 0}
        <div class="note">
          {count(leftOut, "position")} {leftOut === 1 ? "is" : "are"} left out: opened before the loaded statements, so the entry day
          isn't known.
        </div>
      {/if}
    {/if}
  </div>

  {#if tip && tipMonth && tipHalf}
    <div class="tip" role="tooltip" style:left="{tip.left}px" style:bottom="{tip.bottom}px" style:width="{TIP_W}px">
      <div class="t-head">{fmtMonthLong(tipMonth.month)}</div>
      <div class="t-sub">{halfName(tip.late)} of the day</div>
      <div class="t-row"><span>Positions</span><b>{tipHalf.n}</b></div>
      <div class="t-row"><span>Won · lost</span><b><span class="pos">{tipHalf.wins}</span> · <span class="neg">{tipHalf.losses}</span></b></div>
      <div class="t-row"><span>Win rate</span><b>{pct(tipHalf)}</b></div>
      <div class="t-row"><span>Avg R:R</span><b>{rr(tipHalf)}</b></div>
      <div class="t-row"><span>Realized P&amp;L</span><b class={toneOf(tipHalf.pnl)}>{fmtMoney(tipHalf.pnl, currency)}</b></div>
      <div class="t-row">
        <span>Per position</span><b class={toneOf(tipHalf.pnl)}>{fmtMoney(tipHalf.pnl / tipHalf.n, currency)}</b>
      </div>
      <div class="t-foot">{isHalf(tipMonth.month, tip.late) ? "Click to let go" : "Click to list them below"}</div>
    </div>
  {/if}
</div>

<style>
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
  .body {
    padding: 16px 22px 18px;
  }
  .empty {
    padding: 30px;
    text-align: center;
    font-size: var(--text-sm);
    color: var(--dim-55);
  }
  .kpis {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 32px;
    font-size: var(--text-sm);
    color: var(--dim-55);
  }
  .kpis b {
    font-size: 20px;
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }
  .chart-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    margin: 18px 0 8px;
  }
  .chart-head.second {
    margin-top: 22px;
    padding-top: 18px;
    border-top: 1px solid var(--border-05);
  }
  .switch {
    position: relative;
  }
  .help {
    position: absolute;
    top: calc(100% + 8px);
    z-index: 20;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px 14px;
    background: var(--ink);
    color: var(--on-ink);
    border-radius: var(--radius-md);
    box-shadow: 0 10px 28px rgba(var(--ink-rgb), 0.2);
    font-size: var(--text-sm);
    line-height: 1.45;
    pointer-events: none;
  }
  .help .how {
    color: rgba(255, 255, 255, 0.76);
  }
  .help .ask {
    font-weight: var(--weight-semibold);
  }
  .help .small {
    font-size: var(--text-xs);
    margin-top: 4px;
  }
  .lands {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    row-gap: 4px;
    margin-top: 6px;
    text-align: center;
    font-size: var(--text-xs);
  }
  .stack {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    height: 78px;
    padding-bottom: 3px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.35);
  }
  .stack i {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    background: #8d99ff;
    color: var(--ink);
    font-style: normal;
    font-weight: var(--weight-bold);
    line-height: 22px;
  }
  .chart-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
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
    width: 10px;
    height: 10px;
    border-radius: 2px;
  }

  .scroll {
    overflow-x: auto;
  }
  .grid {
    display: grid;
    font-variant-numeric: tabular-nums;
  }
  .grid.places {
    grid-template-columns: 100px repeat(5, minmax(76px, 1fr));
    /* As wide as its columns: the sticky row names stop at the grid's own edge. */
    min-width: calc(100px + 5 * 76px);
  }
  .grid.months {
    grid-template-columns: 100px repeat(var(--cols), minmax(64px, 1fr));
    min-width: calc(100px + var(--cols) * 64px);
  }
  .row-k {
    position: sticky;
    left: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    background: var(--surface);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .pair {
    display: flex;
    min-width: 0;
  }
  .pair .col {
    flex: 1 1 0;
    min-width: 0;
  }
  .pair .col .bar {
    width: 70%;
    max-width: 30px;
  }
  /* The two bars of a month stand together. */
  .pair .col:first-child .up,
  .pair .col:first-child .dn {
    align-items: flex-end;
    padding-right: 2px;
  }
  .pair .col:last-child .up,
  .pair .col:last-child .dn {
    align-items: flex-start;
    padding-left: 2px;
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
    box-sizing: border-box;
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .up {
    justify-content: flex-end;
    border-bottom: 1px solid var(--border-18);
  }
  .bar {
    display: block;
    flex: none;
    width: 56%;
    max-width: 88px;
    transition: opacity 0.12s;
  }
  .bar.pos {
    background: var(--up);
    border-radius: 4px 4px 0 0;
  }
  .bar.neg {
    background: var(--dn);
    border-radius: 0 0 4px 4px;
  }
  i.early,
  .bar.early {
    background: var(--accent);
  }
  i.late,
  .bar.late {
    background: #f59e0b;
  }
  .col.dim .bar {
    opacity: 0.3;
  }
  .col.sel .bar {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink);
  }
  .col em {
    font-style: normal;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    line-height: 16px;
    margin: 2px 0;
    white-space: nowrap;
  }
  .none {
    margin-top: 4px;
    font-size: var(--text-2xs);
    color: var(--dim-35);
  }
  .name {
    padding: 8px 0 10px;
    text-align: center;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-70);
  }
  .name small {
    display: block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-45);
  }
  /* Months with nothing opened were folded away before this one. */
  .gap {
    border-left: 1.5px dashed var(--border-18);
  }
  .name .skip {
    color: var(--dim-35);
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
  .note {
    margin-top: 12px;
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  .note.under {
    margin-top: 4px;
  }
  .pos,
  .cell.pos {
    color: var(--up);
  }
  .neg,
  .cell.neg {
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
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1px solid var(--border-05);
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
</style>
