<script lang="ts" module>
  import type { BreadthRange, ChangeRule, PhaseView, PnlFilter, PosSide } from "$lib/stores";
  import type { JournalGroup } from "$lib/api";

  /** The breadth-at-entry section's data -- left out when the breadth
   *  series can't be loaded, which hides the section. */
  export interface BreadthFilterProps {
    /** [ABV/50, ABV/200] at entry for each position the other filters
     *  leave, null where there's no reading. */
    values: [number | null, number | null][];
    /** Those positions' realized P&L, alongside values -- for the bars'
     *  tooltips. */
    pnl?: number[];
    abv50: BreadthRange;
    abv200: BreadthRange;
    /** Keep readings outside that measure's range instead. */
    not50: boolean;
    not200: boolean;
    onChange: (ma: 50 | 200, range: BreadthRange, not: boolean) => void;
  }

  /** The price-change-before-entry section's data (see PriceChangeFilter). */
  export interface PriceChangeFilterProps {
    rules: ChangeRule[];
    /** Per rule, its reading for each position the other filters and
     *  rules leave (null: no history; undefined: loading). */
    values: (number | null | undefined)[][];
    /** Per rule, those positions' realized P&L, alongside values. */
    pnl?: number[][];
    onChange: (rules: ChangeRule[]) => void;
    /** Why the readings couldn't be loaded, if they couldn't. */
    error?: string;
  }

  /** The realized P&L section's data (see RealizedPnlFilter). */
  export interface PnlFilterProps {
    value: PnlFilter;
    /** The realized P&L (null: nothing realized) of each position the
     *  other filters leave. */
    values: (number | null)[];
    onChange: (next: PnlFilter) => void;
  }

  /** The journal tags section's data (see JournalTagFilter) -- left out
   *  until the journal loads. */
  export interface JournalFilterProps {
    groups: JournalGroup[];
    /** Picked tag ids, or just UNTAGGED. */
    value: string[];
    /** Tag id -> how many positions the other filters leave carry it. */
    counts: Map<string, number>;
    /** How many of those carry no tag. */
    untagged: number;
    onChange: (next: string[]) => void;
  }

  /** The QQQ market phase section's data (see PhaseFilter) -- left out
   *  until QQQ's prices load. */
  export interface PhaseFilterProps {
    /** Picked phase keys. */
    value: string[];
    view: PhaseView;
    /** Phase key -> how many positions the other filters leave were bought
     *  in it. */
    counts: Map<string, number>;
    onChange: (next: string[]) => void;
    onViewChange: (view: PhaseView) => void;
  }

  /** The filters themselves -- what lib/positionFilters' filterControls
   *  builds from a page's stores. */
  export interface PositionFilterControls {
    dateFrom: string | null;
    dateTo: string | null;
    onDateChange: (from: string | null, to: string | null) => void;
    side: PosSide;
    onSideChange: (side: PosSide) => void;
    activeCategories: string[];
    onCategoriesChange: (next: string[]) => void;
    pnl?: PnlFilterProps;
    journal?: JournalFilterProps;
    phase?: PhaseFilterProps;
    breadth?: BreadthFilterProps;
    priceChange?: PriceChangeFilterProps;
  }
</script>

<script lang="ts">
  /**
   * Consolidated "Filters" popover -- date range, side (long/short), asset
   * category, realized P&L (see RealizedPnlFilter), journal tags (see
   * JournalTagFilter), breadth at entry (ABV/50, ABV/200; see BreadthRangeFilter),
   * price change before entry (see PriceChangeFilter) and QQQ market phase
   * at entry (see PhaseFilter) together behind
   * one pill with a count badge, rather than each as its own control. Used
   * by the Positions page's toolbar and Positions Overview's Monthly P&L
   * card, each with its own state (lib/positionFilters). On the Positions
   * page, Symbol stays its own SymbolFilter pill since that's the one
   * people reach for constantly. There's no separate month filter -- a month is just
   * a date range, so "which dates" has exactly one home: this popover's
   * own date range section.
   */
  import { ANY_BREADTH, ANY_PNL, isAnyBreadth, isAnyPnl, isChangeRuleOn } from "$lib/stores";
  import BreadthRangeFilter from "./BreadthRangeFilter.svelte";
  import PriceChangeFilter from "./PriceChangeFilter.svelte";
  import RealizedPnlFilter from "./RealizedPnlFilter.svelte";
  import JournalTagFilter from "./JournalTagFilter.svelte";
  import PhaseFilter from "./PhaseFilter.svelte";


  interface Props extends PositionFilterControls {
    /** Asset category (e.g. "STK", "CFD") -> position count, for the chip
     *  list -- same counts-map convention as SymbolFilter. */
    categories: Map<string, number>;
    /** Positions left after every active filter (not just these) -- shown
     *  in the popover footer so a change's effect is visible without
     *  closing the popover. */
    matchCount: number;
  }
  let {
    dateFrom,
    dateTo,
    onDateChange,
    side,
    onSideChange,
    categories,
    activeCategories,
    onCategoriesChange,
    matchCount,
    pnl,
    journal,
    phase,
    breadth,
    priceChange,
  }: Props = $props();

  let open = $state(false);
  let container: HTMLDivElement | undefined = $state();

  const activeCount = $derived(
    (dateFrom || dateTo ? 1 : 0) + (side !== "all" ? 1 : 0) + (activeCategories.length > 0 ? 1 : 0) +
      (pnl && !isAnyPnl(pnl.value) ? 1 : 0) +
      (journal && journal.value.length > 0 ? 1 : 0) +
      (phase && phase.value.length > 0 ? 1 : 0) +
      (breadth && !(isAnyBreadth(breadth.abv50) && isAnyBreadth(breadth.abv200)) ? 1 : 0) +
      (priceChange?.rules.some(isChangeRuleOn) ? 1 : 0),
  );

  // One column per kind of filter -- when, breadth at entry, price change
  // and QQQ phase -- side by side, so the popover grows wider rather than
  // taller.
  const columns = $derived(1 + (breadth ? 1 : 0) + (priceChange || phase ? 1 : 0));

  // The widest layout the window has room for -- three columns, then the
  // basics as a row over the other two, then one column. The panel opens
  // leftwards from the Filters button and slides right as far as it must
  // to stay on screen (the toolbar wraps on narrow windows, moving the
  // button left).
  const WIDTHS = { wide: { 1: 360, 2: 760, 3: 1100 }, mid: { 1: 360, 2: 760, 3: 820 }, narrow: { 1: 360, 2: 360, 3: 360 } };
  const EDGE = 16;
  let layout = $state<"wide" | "mid" | "narrow">("wide");
  let shift = $state(0);
  function fit() {
    if (!container) return;
    const r = container.getBoundingClientRect();
    const room = window.innerWidth - 2 * EDGE;
    const n = columns as 1 | 2 | 3;
    layout = room >= WIDTHS.wide[n] ? "wide" : room >= WIDTHS.mid[n] ? "mid" : "narrow";
    shift = Math.max(0, EDGE - (r.right - WIDTHS[layout][n]));
  }

  const categoryList = $derived([...categories.keys()].sort((a, b) => (categories.get(b) ?? 0) - (categories.get(a) ?? 0)));

  function toggleCategory(cat: string) {
    onCategoriesChange(activeCategories.includes(cat) ? activeCategories.filter((c) => c !== cat) : [...activeCategories, cat]);
  }

  function clearAll() {
    onDateChange(null, null);
    onSideChange("all");
    onCategoriesChange([]);
    pnl?.onChange(ANY_PNL);
    journal?.onChange([]);
    phase?.onChange([]);
    breadth?.onChange(50, ANY_BREADTH, false);
    breadth?.onChange(200, ANY_BREADTH, false);
    priceChange?.onChange([]);
  }
  const values50 = $derived(breadth?.values.map((v) => v[0]) ?? []);
  const values200 = $derived(breadth?.values.map((v) => v[1]) ?? []);

  // "YYYY-MM-DD" in local time, matching how open_date/exit_date already
  // read on the wire -- Date#toISOString would shift by the viewer's UTC
  // offset and could land on the wrong day.
  function isoDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function daysAgo(n: number): string {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return isoDate(d);
  }
  const today = isoDate(new Date());
  const startOfMonth = $derived.by(() => {
    const d = new Date();
    return isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
  });
  const startOfYear = $derived.by(() => {
    const d = new Date();
    return isoDate(new Date(d.getFullYear(), 0, 1));
  });

  const PRESETS = $derived([
    { label: "Last 30d", from: daysAgo(30), to: today },
    { label: "Last 90d", from: daysAgo(90), to: today },
    { label: "This month", from: startOfMonth, to: today },
    { label: "YTD", from: startOfYear, to: today },
  ]);

  function applyPreset(p: { from: string; to: string }) {
    onDateChange(p.from, p.to);
  }

  $effect(() => {
    if (!open) return;
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });

  $effect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      // The path as dispatched, not e.target's place now: a click that
      // swaps its own button out (a price-change rule unfolding, ×) has
      // left the DOM by the time this runs, and would read as outside.
      if (container && !e.composedPath().includes(container)) open = false;
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      open = false;
    }
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  });
</script>

<!-- Under breadth (the shorter column) when it's shown, else under the
     basics. -->
{#snippet journalSection()}
  {#if journal}
    <div class="sec">
      <div class="sec-label">Journal tags <span class="sec-hint">from each position's Journal card</span></div>
      <JournalTagFilter
        groups={journal.groups}
        value={journal.value}
        counts={journal.counts}
        untagged={journal.untagged}
        onChange={journal.onChange}
      />
    </div>
  {/if}
{/snippet}

<div class="anchor" bind:this={container}>
  <button class="pill" class:active={activeCount > 0} onclick={() => (open = !open)}>
    Filters
    {#if activeCount > 0}<span class="badge">{activeCount}</span>{/if}
    <span class="chev">▾</span>
  </button>

  {#if open}
    <div class="panel {layout}" class:cols-2={columns === 2} class:cols-3={columns === 3} style:right="{-shift}px">
      <div class="cols">
      <div class="col basics">
      <div class="sec">
        <div class="sec-label">Date range</div>
        <div class="date-row">
          <input
            type="date"
            value={dateFrom ?? ""}
            max={dateTo ?? undefined}
            onchange={(e) => onDateChange(e.currentTarget.value || null, dateTo)}
          />
          <span class="to">–</span>
          <input
            type="date"
            value={dateTo ?? ""}
            min={dateFrom ?? undefined}
            onchange={(e) => onDateChange(dateFrom, e.currentTarget.value || null)}
          />
        </div>
        <div class="presets">
          {#each PRESETS as p (p.label)}
            <button
              class="preset-chip"
              class:active={dateFrom === p.from && dateTo === p.to}
              onclick={() => applyPreset(p)}
            >
              {p.label}
            </button>
          {/each}
        </div>
      </div>

      <div class="sec">
        <div class="sec-label">Side</div>
        <div class="chip-row">
          <button class="chip" class:active={side === "all"} onclick={() => onSideChange("all")}>All</button>
          <button class="chip" class:active={side === "long"} onclick={() => onSideChange("long")}>Long</button>
          <button class="chip" class:active={side === "short"} onclick={() => onSideChange("short")}>Short</button>
        </div>
      </div>

      {#if categoryList.length > 1}
        <div class="sec">
          <div class="sec-label">Asset category</div>
          <div class="chip-row">
            <button class="chip" class:active={activeCategories.length === 0} onclick={() => onCategoriesChange([])}>
              All
            </button>
            {#each categoryList as cat (cat)}
              <button class="chip" class:active={activeCategories.includes(cat)} onclick={() => toggleCategory(cat)}>
                {cat}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      {#if pnl}
        <div class="sec">
          <div class="sec-label">Realized P&amp;L</div>
          <RealizedPnlFilter value={pnl.value} values={pnl.values} onChange={pnl.onChange} />
        </div>
      {/if}

      {#if !breadth}{@render journalSection()}{/if}

      </div>

      {#if breadth}
        <div class="col">
        <div class="sec">
          <div class="sec-label">
            Breadth at entry <span class="sec-hint">close before the buy</span>
          </div>
          <div class="measures">
            <BreadthRangeFilter
              label="ABV/50"
              values={values50}
              pnl={breadth.pnl}
              range={breadth.abv50}
              not={breadth.not50}
              onChange={(r, not) => breadth.onChange(50, r, not)}
            />
            <BreadthRangeFilter
              label="ABV/200"
              values={values200}
              pnl={breadth.pnl}
              range={breadth.abv200}
              not={breadth.not200}
              onChange={(r, not) => breadth.onChange(200, r, not)}
            />
          </div>
        </div>
        {@render journalSection()}
        </div>
      {/if}

      {#if priceChange || phase}
        <div class="col">
        {#if priceChange}
        <div class="sec">
          <div class="sec-label">
            Price change before entry <span class="sec-hint">up to the close before the buy</span>
          </div>
          {#if priceChange.error}<div class="sec-error">{priceChange.error}</div>{/if}
          <PriceChangeFilter
            rules={priceChange.rules}
            values={priceChange.values}
            pnl={priceChange.pnl}
            onChange={priceChange.onChange}
          />
        </div>
        {/if}
        {#if phase}
          <div class="sec" class:after={!!priceChange}>
            <div class="sec-label">
              QQQ market phase <span class="sec-hint"
                >on the day you bought, {phase.view === "then" ? "as it looked then" : "as today's chart draws it"}</span
              >
            </div>
            <PhaseFilter
              value={phase.value}
              view={phase.view}
              counts={phase.counts}
              onChange={phase.onChange}
              onViewChange={phase.onViewChange}
            />
          </div>
        {/if}
        </div>
      {/if}
      </div>

      <div class="foot">
        <button class="clear-link" onclick={clearAll} disabled={activeCount === 0}>Clear all</button>
        <span class="match-count">{matchCount} position{matchCount === 1 ? "" : "s"}</span>
      </div>
    </div>
  {/if}
</div>

<style>
  .anchor {
    position: relative;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 11px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--dim-70);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.01em;
    cursor: pointer;
    white-space: nowrap;
  }
  .pill.active {
    background: var(--ink);
    color: var(--on-ink);
    border-color: var(--ink);
  }
  .pill .badge {
    background: var(--accent);
    color: #fff;
    font-size: 9px;
    font-weight: var(--weight-bold);
    border-radius: var(--radius-pill);
    padding: 1px 5px;
  }
  .pill.active .badge {
    background: rgba(255, 255, 255, 0.25);
  }
  .pill .chev {
    font-size: 9px;
    opacity: 0.6;
  }

  .panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 360px;
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-md);
    box-shadow: 0 12px 32px rgba(12, 13, 16, 0.16);
    padding: 14px;
    z-index: 20;
    /* Several price-change rules can make it taller than the window. */
    max-height: calc(100vh - 140px);
    overflow-y: auto;
  }
  .sec {
    margin-bottom: 14px;
  }
  .sec:last-child {
    margin-bottom: 0;
  }
  /* A second section in a column, under a ruled line. */
  .sec.after {
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--border-08);
  }

  /* Columns side by side: the basics (dates, side, category) at a fixed
   * width, then breadth and price change sharing the rest. With less room
   * ("mid") the basics become a row across the top with the other two
   * below; with less still ("narrow") it's one column, each section under
   * the last. */
  .panel.wide.cols-2 {
    width: 760px;
  }
  .panel.wide.cols-3 {
    width: 1100px;
  }
  .panel.mid.cols-2 {
    width: 760px;
  }
  .panel.mid.cols-3 {
    width: 820px;
  }
  .cols {
    display: flex;
    gap: 22px;
  }
  .col {
    flex: 1 1 0;
    min-width: 0;
  }
  .col + .col {
    padding-left: 22px;
    border-left: 1px solid var(--border-05);
  }
  .col.basics {
    flex: 0 0 250px;
  }
  .panel.mid.cols-3 .cols {
    flex-wrap: wrap;
    row-gap: 14px;
  }
  .panel.mid.cols-3 .col.basics {
    flex: 1 0 100%;
    display: grid;
    grid-template-columns: 1.6fr 0.8fr 1fr;
    gap: 22px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border-05);
  }
  .panel.mid.cols-3 .col.basics .sec {
    margin-bottom: 0;
  }
  .panel.mid.cols-3 .col.basics + .col {
    padding-left: 0;
    border-left: none;
  }
  .panel.narrow .cols {
    flex-direction: column;
    gap: 14px;
  }
  .panel.narrow .col.basics {
    flex: none;
  }
  .panel.narrow .col + .col {
    padding: 12px 0 0;
    border-left: none;
    border-top: 1px solid var(--border-05);
  }
  .measures {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .sec-hint {
    margin-left: 4px;
    font-weight: var(--weight-medium);
    letter-spacing: normal;
    text-transform: none;
    color: var(--dim-35);
  }
  .sec-error {
    margin-bottom: 8px;
    font-size: var(--text-2xs);
    color: var(--dn);
  }
  .sec-label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
    margin-bottom: 7px;
  }

  .date-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .date-row input[type="date"] {
    flex: 1;
    min-width: 0;
    font-family: inherit;
    font-size: var(--text-xs);
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text);
    background: var(--surface);
  }
  .date-row input[type="date"]:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .date-row .to {
    color: var(--dim-45);
    font-size: var(--text-xs);
    flex: none;
  }

  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 8px;
  }
  .preset-chip {
    font-family: inherit;
    font-size: 10px;
    font-weight: var(--weight-medium);
    color: var(--dim-55);
    background: var(--surface-04);
    border: none;
    border-radius: var(--radius-pill);
    padding: 4px 9px;
    cursor: pointer;
  }
  .preset-chip.active {
    background: var(--accent);
    color: #fff;
  }

  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--dim-70);
    background: var(--surface-04);
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    padding: 5px 11px;
    cursor: pointer;
  }
  .chip.active {
    background: var(--accent-bg);
    color: var(--accent);
    border-color: rgba(91, 108, 255, 0.3);
    font-weight: var(--weight-semibold);
  }

  .foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border-05);
  }
  .clear-link {
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-45);
    background: none;
    border: none;
    cursor: pointer;
    padding: 0;
  }
  .clear-link:hover:not(:disabled) {
    color: var(--dn);
  }
  .clear-link:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .match-count {
    font-size: var(--text-2xs);
    color: var(--dim-45);
    font-variant-numeric: tabular-nums;
  }
</style>
