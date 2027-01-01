<script lang="ts" module>
  import type { Position as ModPosition } from "$lib/api";
  import type { PosGroupBy as ModGroupBy } from "$lib/stores";

  export interface Row {
    p: ModPosition;
    i: number;
  }
  export interface DayGroup {
    date: string;
    rows: Row[];
  }

  /** A cell of an extra column: its text, and optionally a tone (pos /
   *  neg / flat / dim), bold, a grey badge and a tooltip. */
  export interface ExtraCell {
    text: string;
    tone?: string;
    strong?: boolean;
    badge?: boolean;
    title?: string;
  }
  /** A column a page adds after Realized P&L, pinned with it at the right
   *  edge (Positions Simulate: Size, Simulated, Difference). `width` is in
   *  px, fixed, so the pinned columns know where each sits. */
  export interface ExtraColumn {
    key: string;
    label: string;
    title?: string;
    width: number;
    cell: (p: ModPosition) => ExtraCell;
    /** The day band's cell, from that day's positions; empty without. */
    dayCell?: (ps: ModPosition[]) => ExtraCell;
  }

  /** The date a position's day band keys off, in the current mode --
   *  falling back the same way either direction: a carry-in has no entry
   *  date to group by, and a position with no exits yet has no exit date. */
  function groupDate(p: ModPosition, groupBy: ModGroupBy): string {
    return groupBy === "entry" ? (p.open_date ?? p.exit_date ?? "") : (p.exit_date ?? p.open_date ?? "");
  }

  /** Time of the position's last exit leg, "" if it has none. */
  export function exitTime(p: ModPosition): string {
    return p.exit_legs[p.exit_legs.length - 1]?.trade_time ?? "";
  }

  /** The time-of-day a position is ordered by inside its day band: the same
   *  event groupDate() keys the band off (entry -> open time, exit -> last
   *  exit leg's time), including its fallbacks, so the order always agrees
   *  with the band's own date. */
  function groupTime(p: ModPosition, groupBy: ModGroupBy): string {
    const byExit = groupBy === "exit" ? p.exit_date !== null : p.open_date === null;
    return (byExit ? exitTime(p) : p.open_time) ?? "";
  }

  /** Day bands, same as the ledger's. `positions` arrives most-recent-
   *  activity-first, which only clusters same-day rows together in exit
   *  mode -- entry mode re-sorts by open date first so same-day opens land
   *  adjacent too. Indexes are assigned after sorting so expand/collapse
   *  state (keyed by index) stays unique. Exported so a page can walk the
   *  rows in exactly the order this table shows them (e.g. the side panel's
   *  previous/next). */
  export function groupPositionsByDay(positions: ModPosition[], groupBy: ModGroupBy): DayGroup[] {
    const ordered =
      groupBy === "entry"
        ? [...positions].sort((a, b) => groupDate(b, groupBy).localeCompare(groupDate(a, groupBy)))
        : positions;
    const groups: DayGroup[] = [];
    ordered.forEach((p, i) => {
      const date = groupDate(p, groupBy);
      const last = groups.at(-1);
      if (last && last.date === date) last.rows.push({ p, i });
      else groups.push({ date, rows: [{ p, i }] });
    });
    // Latest first inside each band. Array#sort is stable, so ties (and
    // positions with no time at all) keep their incoming order.
    for (const g of groups) g.rows.sort((a, b) => groupTime(b.p, groupBy).localeCompare(groupTime(a.p, groupBy)));
    return groups;
  }
</script>

<script lang="ts">
  /**
   * Round-trip positions, one row per position with its entry/exit legs
   * dropping down on click. See src/ibkr_pnl/positions.py for how trades
   * become these -- this component only renders what the backend already
   * reconstructed.
   */
  import {
    fmtFullDate,
    fmtMoney,
    fmtPriceLike,
    fmtQty,
    fmtShortDate,
    grossAmount,
    num,
    parseISODay,
    sideClass,
    sideLabel,
    toneOf,
    EM_DASH,
  } from "$lib/format";
  import { journalKey, positionDetailParams, type Position, type PositionLeg } from "$lib/api";
  import { ensureJournal, journal, tagIndex } from "$lib/journal";
  import { posBreadthMode, type BreadthMode, type PosGroupBy } from "$lib/stores";
  import { breadthLookups } from "$lib/breadth";
  import SegToggle from "./SegToggle.svelte";
  import BreadthReading from "./BreadthReading.svelte";
  import AdrCell from "./AdrCell.svelte";
  import ExtendedCell from "./ExtendedCell.svelte";
  import QqqCells from "./QqqCells.svelte";
  import { ensureAdr } from "$lib/adr";
  import { ensureExtended } from "$lib/extendedAtEntry";
  import { qqqAtEntry } from "$lib/qqqAtEntry";
  import { hasMatch, highlight, noteExcerpt, searchWords } from "$lib/positionSearch";
  import { fmtR, fmtReturn, positionReturn } from "$lib/positionReturn";

  interface Props {
    positions: Position[];
    currency?: string;
    groupBy?: PosGroupBy;
    /** When set, a plain click on a ticker calls this instead of opening the
     *  detail page in a new tab -- Cmd/Ctrl/Shift/middle-click still follow
     *  the link, so the full page is always one modifier away. */
    onOpen?: (p: Position) => void;
    /** positionDetailParams(p).toString() of the row to highlight, e.g. the
     *  one the side panel is showing. */
    selectedKey?: string | null;
    /** With onSearch, the table shows a search box with this text in it.
     *  `positions` are then the rows it matched (the caller filters, see
     *  lib/positionSearch), and the matches are highlighted. */
    search?: string;
    onSearch?: (query: string) => void;
    /** How many positions there are before the search, for "4 of 157". */
    total?: number;
    /** A Return column before Realized P&L: the P&L as a % of what the
     *  position cost to open (lib/positionReturn). Off unless a page asks. */
    showReturn?: boolean;
    /** With it, an R column after Return: realized P&L ÷ this many
     *  dollars, the page's 1R (Positions Stats: the average loss). */
    oneR?: number | null;
    /** Columns after Realized P&L, pinned with it (see ExtraColumn). */
    extraColumns?: ExtraColumn[];
  }
  let {
    positions,
    currency = "USD",
    groupBy = "exit",
    onOpen,
    selectedKey = null,
    search = "",
    onSearch,
    total,
    showReturn = false,
    oneR = null,
    extraColumns = [],
  }: Props = $props();
  const showR = $derived(oneR !== null && oneR > 0);
  /** QQQ's MA trend and market phase on the entry day (lib/qqqAtEntry),
   *  after the breadth columns, once QQQ has loaded. */
  const showQqq = $derived($qqqAtEntry.ok);
  /** Columns between Pos % / breadth and Realized P&L: the two QQQ
   *  columns, Return and R. */
  const extraCols = $derived((showQqq ? 2 : 0) + (showReturn ? 1 : 0) + (showR ? 1 : 0));
  /** Each extra column's distance from the right edge, and Realized P&L's:
   *  the widths of the pinned columns after it. */
  const extraRight = $derived(extraColumns.map((_, k) => extraColumns.slice(k + 1).reduce((a, c) => a + c.width, 0)));
  const pnlRight = $derived(extraColumns.reduce((a, c) => a + c.width, 0));

  const words = $derived(searchWords(search));
  const searching = $derived(words.length > 0);
  const allCount = $derived(total ?? positions.length);
  const shownTotal = $derived(
    positions.reduce((sum, p) => sum + (p.realized_pnl === null ? 0 : num(p.realized_pnl)), 0),
  );
  // The box sits in the middle of the row when there's room on both sides
  // for the switches at the right; otherwise it gets a line of its own, still
  // in the middle, with the switches under it.
  const SEARCH_BOX_W = 340;
  const ROW_PAD_X = 32;
  const ROW_GAP = 10;
  let rowWidth = $state(0);
  let ctrlsWidth = $state(0);
  const searchOwnLine = $derived(rowWidth - ROW_PAD_X < SEARCH_BOX_W + 2 * (ctrlsWidth + ROW_GAP));

  function onSearchKeydown(e: KeyboardEvent) {
    // Escape empties the box, then leaves it -- never closes the side panel.
    if (e.key !== "Escape") return;
    e.preventDefault();
    if (search) onSearch?.("");
    else (e.currentTarget as HTMLInputElement).blur();
  }

  function openInPanel(e: MouseEvent, p: Position) {
    e.stopPropagation();
    if (!onOpen || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onOpen(p);
  }

  // Keep the highlighted row on screen as the panel steps through rows
  // with the keyboard.
  let tableEl = $state<HTMLTableElement>();
  $effect(() => {
    if (!selectedKey || !tableEl) return;
    tableEl.querySelector(`tr[data-pos-key="${CSS.escape(selectedKey)}"]`)?.scrollIntoView({ block: "nearest" });
  });

  let expanded = $state<Set<number>>(new Set());
  function toggle(i: number) {
    const next = new Set(expanded);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    expanded = next;
  }
  // Switching how rows are grouped reshuffles every index, so a previously
  // expanded row would otherwise land on whatever position now sits at that
  // index -- the wrong row appears open instead of nothing.
  // A new search reshuffles them the same way.
  $effect(() => {
    void groupBy;
    void search;
    expanded = new Set();
  });

  /** Newest exit first, matching the rest of the app -- but numbered by
   *  when it actually happened, not by screen position, so "Exit 1" still
   *  means the first exit rather than the most recent one. */
  function numberedLegs(p: Position): { leg: PositionLeg; n: number }[] {
    return p.exit_legs.map((leg, i) => ({ leg, n: i + 1 })).reverse();
  }

  /** Open/closed status, with carry-in folded in as a qualifier on
   *  whichever of the three applies rather than a 4th exclusive value --
   *  a carry-in position (the first trade we ever see for it already
   *  closes something opened before the fetched date range) has by
   *  definition already had at least one exit, so it can pair with
   *  "closed" or "partial" but never with "full". */
  function statusInfo(p: Position): { label: string; cls: string; carryIn: boolean } {
    const carryIn = p.is_carry_in;
    if (!p.is_open) return { label: "Closed", cls: "closed", carryIn };
    if (p.exit_count > 0) return { label: "Open (Partial)", cls: "partial", carryIn };
    return { label: "Open (Full)", cls: "full", carryIn };
  }

  const displayGroups = $derived(groupPositionsByDay(positions, groupBy));

  // ── Market breadth ─────────────────────────────────────────────────────
  // ABV/50 and ABV/200 -- % of US stocks above their 50/200-day averages --
  // at the close before each entry. Shown on every position's row, or once
  // on each day's row in the same two columns (posBreadthMode). The columns
  // only appear once the series has loaded: without the shared close data
  // there's nothing to show.
  const showBreadth = $derived($breadthLookups.ok);
  const before50 = $derived($breadthLookups.at50);
  const before200 = $derived($breadthLookups.at200);
  const breadthOnDays = $derived($posBreadthMode === "days");
  const BREADTH_OPTIONS = [
    { label: "Columns", value: "columns" },
    { label: "Day rows", value: "days" },
  ];

  /** Symbol, Journal, Status, Side, Qty + Price/Amount/Comm./Order ID +
   *  Realized P&L etc., ADR%, Extended, and the two breadth columns when they're
   *  shown. */
  const totalCols = $derived((showBreadth ? 19 : 17) + extraCols + extraColumns.length);
  /** The day band spans everything left of its count, ADR%, Extended, breadth and
   *  total cells. */
  const dayRowSpan = $derived(totalCols - (showBreadth ? 6 : 4) - extraCols - extraColumns.length);

  // ADR% and Extended before each entry, asked for as the rows come in
  // (lib/adr, lib/extendedAtEntry).
  $effect(() => ensureAdr(positions));
  $effect(() => ensureExtended(positions));

  // The Journal column: each position's tags (at most JOURNAL_CHIPS, then
  // "+N") and a note icon whose tooltip is the note's start.
  void ensureJournal();
  const JOURNAL_CHIPS = 2;
  const tagsById = $derived(tagIndex($journal?.groups));
  /** Tags show in the Journal card's order -- Setup's first -- not the
   *  order they were picked in. */
  const tagOrder = $derived([...tagsById.keys()]);
  function notePreview(note: string): string {
    const flat = note.trim().replace(/\s+/g, " ");
    return flat.length > 280 ? `${flat.slice(0, 280)}…` : flat;
  }

  /** How many trading days elapsed between one day band and the previous
   *  one -- weekends never count, since the market isn't open then anyway,
   *  so a Friday -> Monday pair of trades shouldn't read as a 3-day gap.
   *  Counts every weekday strictly between the two dates, so trades on
   *  consecutive trading days (or Friday -> Monday) show no gap -- it's how
   *  many trading days sat idle in between. */
  function tradingDayGap(newer: string, older: string): number {
    let count = 0;
    const cursor = parseISODay(older);
    const end = parseISODay(newer);
    cursor.setDate(cursor.getDate() + 1);
    while (cursor < end) {
      const wd = cursor.getDay();
      if (wd !== 0 && wd !== 6) count++;
      cursor.setDate(cursor.getDate() + 1);
    }
    return count;
  }

  interface GapDay {
    abbr: string;
    dateNum: number;
    isWeekend: boolean;
  }
  const WEEKDAY_ABBR = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const WEEKDAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  /** Which weekday a date fell on -- shown next to every date this table
   *  displays (day bands, and each row's own Date/Exit Date/leg date) so a
   *  gap's Mon/Tue/Wed breakdown isn't the only place that context shows up. */
  function weekdayAbbr(iso: string): string {
    return WEEKDAY_ABBR[parseISODay(iso).getDay()];
  }
  function weekdayFull(iso: string): string {
    return WEEKDAY_FULL[parseISODay(iso).getDay()];
  }

  /** Every calendar day strictly between the two dates -- the same walk tradingDayGap does, but keeping each day instead
   *  of just the count, for the hover tooltip's Mon/Tue/Wed breakdown. */
  function gapDayBreakdown(newer: string, older: string): GapDay[] {
    const days: GapDay[] = [];
    const cursor = parseISODay(older);
    const end = parseISODay(newer);
    cursor.setDate(cursor.getDate() + 1);
    while (cursor < end) {
      const wd = cursor.getDay();
      days.push({ abbr: WEEKDAY_ABBR[wd], dateNum: cursor.getDate(), isWeekend: wd === 0 || wd === 6 });
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }

  /** "All" by default -- "all" and up show every gap of at least that many
   *  trading days (0 included, as a "consecutive" marker); "off" shows none. */
  type GapFilter = "off" | "all" | "3" | "7";
  let gapFilter = $state<GapFilter>("all");
  const minGapDays = $derived(gapFilter === "off" ? null : gapFilter === "all" ? 0 : Number(gapFilter));
  const GAP_OPTIONS = [
    { label: "All", value: "all" },
    { label: "Off", value: "off" },
    { label: "3+ days", value: "3" },
    { label: "7+ days", value: "7" },
  ];
</script>

{#snippet journalCell(p: Position)}
  {@const entry = $journal?.entries[journalKey(p)]}
  {@const tags = (entry?.tags ?? [])
    .filter((id) => tagsById.has(id))
    .sort((x, y) => tagOrder.indexOf(x) - tagOrder.indexOf(y))
    .map((id) => tagsById.get(id)!)
    // While searching, a matched tag comes first so it isn't hidden in "+N".
    .sort((x, y) => Number(searching && hasMatch(y.tag.name, words)) - Number(searching && hasMatch(x.tag.name, words)))}
  {@const excerpt = searching && entry ? noteExcerpt(entry.note, words) : null}
  <td class="jcol">
    {#if entry}
      <span class="jcell">
        {#each tags.slice(0, JOURNAL_CHIPS) as t (t.tag.id)}
          <span
            class="jtag"
            class:hit={searching && hasMatch(t.tag.name, words)}
            style:--c={t.tag.color || null}
            title="{t.group.name}: {t.tag.name}">{t.tag.name}</span
          >
        {/each}
        {#if tags.length > JOURNAL_CHIPS}
          <span class="jmore" title={tags.slice(JOURNAL_CHIPS).map((t) => `${t.group.name}: ${t.tag.name}`).join("\n")}
            >+{tags.length - JOURNAL_CHIPS}</span
          >
        {/if}
        {#if entry.note.trim()}
          <span class="jnote" title={notePreview(entry.note)} aria-label="Has a note">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"
              ><path d="M3 2.5h7l3 3v8H3z" /><path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" /></svg
            >
          </span>
        {/if}
      </span>
      {#if excerpt}
        <span class="jexcerpt" title={notePreview(entry.note)}>{@render marked(excerpt)}</span>
      {/if}
    {:else}
      <span class="jnone">{EM_DASH}</span>
    {/if}
  </td>
{/snippet}

{#snippet extraCell(cell: ExtraCell | undefined, k: number, day: boolean)}
  <td
    class="num pin xcol {cell?.tone ?? ''}"
    class:day-total={day}
    class:strong={cell?.strong}
    style:right="{extraRight[k]}px"
    title={cell?.title}
  >
    {#if cell?.badge}<span class="xbadge">{cell.text}</span>{:else}{cell?.text ?? ""}{/if}
  </td>
{/snippet}

{#snippet marked(text: string)}
  {#each highlight(text, words) as seg, k (k)}{#if seg.hit}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}
{/snippet}

{#snippet breadthCell(v: number | null, day: string, onDay: boolean)}
  <td
    class="num abv-cell"
    class:on-day={onDay}
    title={v === null ? "No reading for the close before this day" : `At the close before ${fmtFullDate(day)}`}
  >
    {#if v === null}
      <span class="dash">{EM_DASH}</span>
    {:else}
      <BreadthReading value={v} strong={onDay} />
    {/if}
  </td>
{/snippet}

<div class="panel">
  {#if allCount === 0}
    <div class="empty">No positions in this statement period.</div>
  {:else}
    <div
      class="gap-filter-row"
      class:with-search={!!onSearch}
      class:own-line={!!onSearch && searchOwnLine}
      bind:clientWidth={rowWidth}
    >
      {#if onSearch}
        <!-- Balances the switches on the right, so the box sits in the middle. -->
        <span class="row-spacer" aria-hidden="true"></span>
        <label class="search-box">
          <svg class="search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"
            ><circle cx="7" cy="7" r="4.75" /><path d="M10.5 10.5 14 14" /></svg
          >
          <input
            type="search"
            placeholder="Search symbol, tag or note…"
            aria-label="Search the table by symbol, journal tag or note"
            value={search}
            oninput={(e) => onSearch(e.currentTarget.value)}
            onkeydown={onSearchKeydown}
          />
          {#if searching}
            <span class="search-count">
              <b>{positions.length}</b> of {allCount} ·
              <span class={toneOf(shownTotal)}>{fmtMoney(shownTotal, currency)}</span>
            </span>
          {/if}
          {#if search}
            <button class="search-clear" onclick={() => onSearch("")} aria-label="Clear search">×</button>
          {/if}
        </label>
      {/if}
      <div class="view-ctrls" bind:clientWidth={ctrlsWidth}>
        {#if showBreadth}
          <span
            class="gap-filter-label"
            title="% of US stocks above their 50- and 200-day averages, at the close before each entry"
            >Breadth <span class="filter-hint">ABV/50 · ABV/200</span></span
          >
          <SegToggle
            options={BREADTH_OPTIONS}
            active={$posBreadthMode}
            onChange={(v) => posBreadthMode.set(v as BreadthMode)}
          />
          <span class="filter-sep" aria-hidden="true"></span>
        {/if}
        <span class="gap-filter-label">Show trading-day gaps</span>
        <SegToggle options={GAP_OPTIONS} active={gapFilter} onChange={(v) => (gapFilter = v as GapFilter)} />
      </div>
    </div>
    {#if positions.length === 0}
      <div class="empty">
        No positions match “{search.trim()}” in symbol, journal tags or note.
        <button class="empty-clear" onclick={() => onSearch?.("")}>Clear search</button>
      </div>
    {:else}
      <div class="scroll">
        <table bind:this={tableEl}>
          <thead>
            <tr>
              <th class="chev-col"></th>
              <th>Symbol</th>
              <th class="jcol" title="Tags and note from the position's Journal card">Journal</th>
              <th>Status</th>
              <th class="num">Exits #</th>
              <th>Date</th>
              <th>Order ID</th>
              <th>Side</th>
              <th class="num">Qty</th>
              <th class="num">Price</th>
              <th class="num">Amount</th>
              <th class="num">Comm.</th>
              <th>Exit Date</th>
              <th class="num">Pos %</th>
              <th
                class="num abv"
                title="Average daily range: the average of high ÷ low over the 20 trading days before entry, less 1. Worked out from Yahoo's prices"
                >ADR%</th
              >
              <th
                class="num abv"
                title="How far the price had run above MA 50 the day before entry, counted in the stock's own normal daily swings (ATR). The same figure and dots as on its chart"
                >Extended</th
              >
              {#if showBreadth}
                <th class="num abv" title="% of US stocks above their 50-day average, at the close before entry">ABV/50</th>
                <th class="num abv" title="% of US stocks above their 200-day average, at the close before entry">ABV/200</th>
              {/if}
              {#if showQqq}
                <th class="qqq" title="QQQ's Index MA Trend on the entry day: from that day's averages, so it never changes later">QQQ MA trend</th>
                <th class="qqq" title="QQQ's Market Phase on the entry day, as it looked then; a dot in another phase's colour when today's chart names it differently">QQQ phase</th>
              {/if}
              {#if showReturn}
                <th class="num" title="Realized P&amp;L as a % of what the position cost to open">Return</th>
              {/if}
              {#if showR}
                <th class="num" title="Realized P&amp;L ÷ 1R ({fmtPriceLike(oneR ?? 0, currency)}, the average loss)">R</th>
              {/if}
              <th class="num pin" style:right="{pnlRight}px">Realized P&amp;L</th>
              {#each extraColumns as c, k (c.key)}
                <th class="num pin xcol" style:right="{extraRight[k]}px" style:width="{c.width}px" style:min-width="{c.width}px" title={c.title}>{c.label}</th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each displayGroups as group, gi (group.date + group.rows[0].i)}
              {@const groupTotal = group.rows.reduce((sum, { p }) => sum + (p.realized_pnl === null ? 0 : num(p.realized_pnl)), 0)}
              <tr class="day-row">
                <td class="day-date" colspan={dayRowSpan}>
                  {group.date ? fmtFullDate(group.date) : EM_DASH}
                  {#if group.date}<span class="wd">&middot; {weekdayFull(group.date)}</span>{/if}
                </td>
                <td class="day-count num">{group.rows.length}</td>
                <td class="abv-cell"></td>
                <td class="abv-cell"></td>
                {#if showBreadth}
                  {#if breadthOnDays && group.date}
                    {@render breadthCell(before50(group.date), group.date, true)}
                    {@render breadthCell(before200(group.date), group.date, true)}
                  {:else}
                    <td class="abv-cell"></td>
                    <td class="abv-cell"></td>
                  {/if}
                {/if}
                {#if showQqq}<td class="qqq-gap"></td><td class="qqq-gap"></td>{/if}
                {#if showReturn}<td></td>{/if}
                {#if showR}<td></td>{/if}
                <td class="day-total num pin {toneOf(groupTotal)}" style:right="{pnlRight}px">{fmtMoney(groupTotal, currency)}</td>
                {#each extraColumns as c, k (c.key)}
                  {@const cell = c.dayCell?.(group.rows.map((r) => r.p))}
                  {@render extraCell(cell, k, true)}
                {/each}
              </tr>

            {#each group.rows as { p, i } (p.symbol + (p.open_date ?? "") + p.open_time + (p.exit_date ?? "") + p.direction + i)}
              {@const canExpand = p.exit_legs.length > 0}
              {@const isExpanded = expanded.has(i)}
              {@const entryAmount = grossAmount(p.entry_price, p.quantity, p.direction === "short" ? "SELL" : "BUY")}
              {@const status = statusInfo(p)}
              {@const posKey = positionDetailParams(p).toString()}
              <tr
                class="pos-row"
                class:open={p.is_open}
                class:expanded={isExpanded}
                class:selected={selectedKey === posKey}
                data-pos-key={posKey}
                onclick={() => canExpand && toggle(i)}
              >
                <td>
                  {#if canExpand}
                    <svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M6 4l4 4-4 4" />
                    </svg>
                  {/if}
                </td>
                <td class="sym">
                  <a
                    class="sym-link"
                    href="/positions/detail?{positionDetailParams(p)}"
                    target="_blank"
                    rel="noopener"
                    onclick={(e) => openInPanel(e, p)}
                  >
                    {@render marked(p.symbol)}
                  </a>
                  <span class="tag">{p.asset_category}</span>
                </td>
                {@render journalCell(p)}
                <td>
                  <span
                    class="status {status.cls}"
                    title={status.carryIn
                      ? "Opened before the fetched date range -- entry date, price and true position size are unknown"
                      : undefined}
                  >
                    {status.label}{#if status.carryIn}<span class="q"> · Carry-in</span>{/if}
                  </span>
                </td>
                <td class="num">{p.exit_count || EM_DASH}</td>
                <td class="full-date {p.open_date ? '' : 'dash'}">
                  {p.open_date ? fmtShortDate(p.open_date) : EM_DASH}
                  {#if p.open_date}<span class="wd-abbr">{weekdayAbbr(p.open_date)}</span>{/if}
                  {#if p.open_time}<span class="wd-abbr">{p.open_time}</span>{/if}
                </td>
                <td class="num dash">{EM_DASH}</td>
                <td>
                  <span class="dir {p.direction}">{p.direction.toUpperCase()}</span>
                </td>
                <td class="num">{fmtQty(num(p.quantity))}</td>
                <td class="num">{p.entry_price !== null ? fmtPriceLike(num(p.entry_price), currency, 4) : EM_DASH}</td>
                <td class="num">{entryAmount !== null ? fmtPriceLike(entryAmount, currency, 2) : EM_DASH}</td>
                <td class="num dim">{num(p.commission) !== 0 ? fmtPriceLike(Math.abs(num(p.commission)), currency, 2) : EM_DASH}</td>
                <td class="full-date {p.exit_date ? '' : 'dash'}">
                  {p.exit_date ? fmtShortDate(p.exit_date) : EM_DASH}
                  {#if p.exit_date}<span class="wd-abbr">{weekdayAbbr(p.exit_date)}</span>{/if}
                  {#if exitTime(p)}<span class="wd-abbr">{exitTime(p)}</span>{/if}
                </td>
                <td class="num dash">{EM_DASH}</td>
                <AdrCell {p} {currency} />
                <ExtendedCell {p} />
                {#if showBreadth}
                  {#if !breadthOnDays && p.open_date}
                    {@render breadthCell(before50(p.open_date), p.open_date, false)}
                    {@render breadthCell(before200(p.open_date), p.open_date, false)}
                  {:else}
                    <td class="abv-cell"></td>
                    <td class="abv-cell"></td>
                  {/if}
                {/if}
                {#if showQqq}<QqqCells openDate={p.open_date} exitDate={p.exit_date} />{/if}
                {#if showReturn}
                  {@const ret = positionReturn(p)}
                  <td class="num ret {ret === null ? 'dash' : toneOf(ret)}">{ret === null ? EM_DASH : fmtReturn(ret)}</td>
                {/if}
                {#if showR}
                  {@const r = p.realized_pnl === null ? null : num(p.realized_pnl) / (oneR ?? 1)}
                  <td class="num ret {r === null ? 'dash' : toneOf(r)}">{r === null ? EM_DASH : fmtR(r)}</td>
                {/if}
                <td class="num pnl pin {p.realized_pnl === null ? '' : toneOf(num(p.realized_pnl))}" style:right="{pnlRight}px">
                  {p.realized_pnl === null ? "open" : fmtMoney(num(p.realized_pnl), currency)}
                </td>
                {#each extraColumns as c, k (c.key)}
                  {@render extraCell(c.cell(p), k, false)}
                {/each}
              </tr>

              {#if isExpanded}
                {#each numberedLegs(p) as { leg, n } (n)}
                  {@const legAmount = grossAmount(leg.price, leg.quantity, leg.buy_sell)}
                  <tr class="leg-row">
                    <td></td>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td class="leg-label">Exit {n}</td>
                    <td class="full-date">
                      {fmtShortDate(leg.trade_date)} <span class="wd-abbr">{weekdayAbbr(leg.trade_date)}</span>
                      {#if leg.trade_time}<span class="wd-abbr">{leg.trade_time}</span>{/if}
                    </td>
                    <td class="num dim order-id">{leg.ib_order_id || EM_DASH}</td>
                    <td>
                      <span class="side {sideClass(leg.buy_sell)}">{sideLabel(leg.buy_sell)}</span>
                      {#if leg.fill_count > 1}<span class="fills">×{leg.fill_count} fills</span>{/if}
                    </td>
                    <td class="num">−{fmtQty(num(leg.quantity))}</td>
                    <td class="num">{leg.price !== null ? fmtPriceLike(num(leg.price), p.currency, 4) : EM_DASH}</td>
                    <td class="num">{legAmount !== null ? fmtPriceLike(legAmount, p.currency, 2) : EM_DASH}</td>
                    <td class="num dim">{num(leg.commission) !== 0 ? fmtPriceLike(Math.abs(num(leg.commission)), p.currency, 2) : EM_DASH}</td>
                    <td></td>
                    <td class="num">{leg.pct_of_position !== null ? `${num(leg.pct_of_position).toFixed(1)}%` : EM_DASH}</td>
                    <td class="abv-cell"></td><td class="abv-cell"></td>
                    {#if showBreadth}<td class="abv-cell"></td><td class="abv-cell"></td>{/if}
                    {#if showQqq}<td class="qqq-gap"></td><td class="qqq-gap"></td>{/if}
                    {#if showReturn}<td></td>{/if}
                    {#if showR}<td></td>{/if}
                    <td class="num pnl pin {toneOf(num(leg.realized_pnl))}" style:right="{pnlRight}px">{fmtMoney(num(leg.realized_pnl), p.currency)}</td>
                    {#each extraColumns as c, k (c.key)}{@render extraCell(undefined, k, false)}{/each}
                  </tr>
                {/each}
              {/if}
            {/each}

            {#if minGapDays !== null && gi < displayGroups.length - 1 && group.date && displayGroups[gi + 1].date}
              {@const gap = tradingDayGap(group.date, displayGroups[gi + 1].date)}
              {#if gap >= minGapDays}
                {@const days = gapDayBreakdown(group.date, displayGroups[gi + 1].date)}
                <tr class="gap-row" class:consecutive={gap === 0}>
                  <td colspan={totalCols}>
                    <div class="gap-line">
                      <span class="gap-rule"></span>
                      {#if gap === 0}
                        <span class="gap-pill"><span class="gap-dot"></span>Consecutive trading days</span>
                      {:else}
                      <button type="button" class="gap-hover">
                        <span class="gap-pill"
                          ><span class="gap-dot"></span>{gap} trading day{gap === 1 ? "" : "s"} without a trade</span
                        >
                        <span class="gap-tip">
                          <span class="gap-tip-title">{gap} trading day{gap === 1 ? "" : "s"} without a trade</span>
                          <span class="gap-tip-days">
                            {#each days as day}
                              <span class="day-chip" class:weekend={day.isWeekend}>
                                <span class="day-abbr">{day.abbr}</span>
                                <span class="day-num">{day.dateNum}</span>
                              </span>
                            {/each}
                          </span>
                          <span class="gap-tip-foot">
                            {fmtFullDate(displayGroups[gi + 1].date)} &rarr; {fmtFullDate(group.date)} &middot; weekends excluded
                          </span>
                          <span class="gap-tip-arrow"></span>
                        </span>
                      </button>
                      {/if}
                      <span class="gap-rule"></span>
                    </div>
                  </td>
                </tr>
              {/if}
            {/if}
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</div>

<style>
  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
    /* Not overflow:hidden -- the gap tooltip pops up above its row and
       needs to escape this panel rather than get clipped at its edge. */
  }

  .gap-filter-row {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border-05);
  }
  /* With the search: three columns, the box in the middle one, and an
     empty left one as wide as the right, so the box is centred. */
  .gap-filter-row.with-search {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
  }
  .view-ctrls {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 10px;
    /* Its own width, not the column's -- what searchOwnLine measures. */
    width: max-content;
    max-width: 100%;
    justify-self: end;
  }
  /* No room for that: the box on a line of its own, centred, and the
     switches under it at the right, where they always are. */
  .gap-filter-row.own-line {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .gap-filter-row.own-line .row-spacer {
    display: none;
  }
  .gap-filter-row.own-line .view-ctrls {
    align-self: flex-end;
  }
  .search-box {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 340px; /* SEARCH_BOX_W */
    max-width: 100%;
    height: 30px;
    box-sizing: border-box;
    padding: 0 6px 0 9px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    cursor: text;
  }
  .search-box:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-bg);
  }
  .search-icon {
    width: 13px;
    height: 13px;
    flex: none;
    color: var(--dim-45);
  }
  .search-box input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text);
    font-family: inherit;
    font-size: var(--text-xs);
  }
  /* The box has its own clear button. */
  .search-box input::-webkit-search-cancel-button {
    display: none;
  }
  .search-clear {
    flex: none;
    width: 18px;
    height: 18px;
    padding: 0;
    border: none;
    border-radius: var(--radius-pill);
    background: var(--border-08);
    color: var(--dim-55);
    font-size: 12px;
    line-height: 18px;
    cursor: pointer;
  }
  .search-clear:hover {
    color: var(--text);
  }
  .search-count {
    flex: none;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-55);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .search-count b {
    color: var(--accent);
  }
  .search-count .pos {
    color: var(--up);
  }
  .search-count .neg {
    color: var(--dn);
  }
  mark {
    background: rgba(250, 204, 21, 0.45);
    color: inherit;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(250, 204, 21, 0.45);
  }
  .jtag.hit {
    box-shadow: 0 0 0 1.5px rgba(202, 138, 4, 0.75);
  }
  .jexcerpt {
    display: block;
    margin-top: 3px;
    /* Wide enough to read in two or three lines; the column grows to it. */
    width: 220px;
    font-size: var(--text-2xs);
    line-height: 1.4;
    color: var(--dim-55);
    white-space: normal;
  }
  .empty-clear {
    margin-left: 6px;
    padding: 3px 9px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-family: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .gap-filter-label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .filter-hint {
    margin-left: 3px;
    font-weight: var(--weight-medium);
    letter-spacing: normal;
    text-transform: none;
    color: var(--dim-35);
  }
  .filter-sep {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--border-08);
  }

  /* Breadth: a tinted pair of columns, so they read as market context
     rather than part of the trade. */
  th.abv,
  td.abv-cell {
    background: rgba(91, 108, 255, 0.035);
    padding-left: 10px;
    padding-right: 10px;
  }
  .day-row td.abv-cell {
    background: rgba(91, 108, 255, 0.07);
  }
  tbody tr.day-row:hover td.abv-cell {
    background: rgba(91, 108, 255, 0.07);
  }
  th.qqq,
  td.qqq-gap {
    background: rgba(33, 149, 243, 0.035);
    padding-left: 10px;
    padding-right: 10px;
  }
  .day-row td.qqq-gap,
  tbody tr.day-row:hover td.qqq-gap {
    background: rgba(33, 149, 243, 0.07);
  }
  td.abv-cell .dash {
    color: var(--dim-35);
  }
  .scroll {
    overflow-x: auto;
  }

  table {
    width: 100%;
    min-width: 900px;
    border-collapse: collapse;
    font-family: var(--font-sans);
    font-feature-settings: "ss01", "cv11";
    font-variant-numeric: tabular-nums;
  }

  /* 12px between columns, 16px at the table's outer edges: with every
     column in, the table just fits a 1900px-wide screen. */
  th {
    padding: 8px 12px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--dim-70);
    text-align: left;
    white-space: nowrap;
    border-bottom: 1px solid var(--border-05);
    background: var(--surface);
  }
  th.num {
    text-align: right;
  }
  .chev-col {
    width: 30px;
  }

  td {
    padding: 8px 12px;
    font-size: var(--text-xs);
    color: var(--text);
    white-space: nowrap;
    border-bottom: 1px solid var(--border-05);
  }
  td.num {
    text-align: right;
  }
  th:first-child,
  td:first-child {
    padding-left: 16px;
  }
  th:last-child,
  td:last-child {
    padding-right: 16px;
  }
  td.dim {
    color: var(--dim-70);
  }
  td.dash {
    color: var(--dim-35);
  }
  td.order-id {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  /* "Oct 12, 2026 Mon 09:41:39": the day rows above carry the long form. */
  td.full-date {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--dim-70);
  }
  td.full-date.dash {
    color: var(--dim-35);
  }
  .wd-abbr {
    font-weight: var(--weight-medium);
    text-transform: none;
    letter-spacing: normal;
    color: var(--dim-35);
    margin-left: 3px;
  }

  /* Day group header: a full-width band carrying the date and that day's net. */
  .day-row td {
    background: var(--surface-04);
    border-bottom: 1px solid var(--border-08);
    padding-top: 9px;
    padding-bottom: 9px;
  }
  tbody tr.day-row:hover td {
    background: var(--surface-04);
  }
  .day-date {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-70);
  }
  .day-date .wd {
    font-weight: var(--weight-medium);
    text-transform: none;
    letter-spacing: normal;
    color: var(--dim-35);
  }
  .day-count {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  .day-total {
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }

  tr.pos-row {
    cursor: pointer;
  }
  tr.pos-row:hover td {
    background: var(--surface-02);
  }
  tr.pos-row.open td {
    background: var(--surface-04);
  }
  tr.pos-row {
    /* Clears the sticky page header when scrolled into view. */
    scroll-margin-top: 110px;
  }
  tr.pos-row.selected td,
  tr.pos-row.selected:hover td {
    background: var(--accent-bg);
  }
  tr.pos-row.selected td:first-child {
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .chev {
    display: inline-flex;
    width: 13px;
    height: 13px;
    color: var(--dim-45);
    transition: transform 0.15s;
  }
  tr.pos-row.expanded .chev {
    transform: rotate(90deg);
    color: var(--text);
  }

  .sym {
    font-weight: var(--weight-bold);
  }
  .sym-link {
    color: var(--text);
    text-decoration: none;
  }
  .sym-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }
  .jcol {
    max-width: 230px;
  }
  .jcell {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 230px;
    overflow: hidden;
  }
  .jtag {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    padding: 2px 7px;
    border-radius: var(--radius-pill);
    /* The tag's own colour, tinted; darkened for the text so light ones
       (amber) stay readable. */
    background: color-mix(in srgb, var(--c, var(--accent)) 13%, transparent);
    color: color-mix(in srgb, var(--c, var(--accent)) 78%, #000);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 120px;
  }
  .jmore {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-55);
    cursor: help;
  }
  .jnone {
    color: var(--dim-35);
  }
  .jnote {
    display: inline-flex;
    color: var(--dim-55);
    cursor: help;
  }
  .sym .tag {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-45);
    margin-left: 5px;
  }

  .dir {
    display: inline-block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
  }
  .dir.long {
    background: var(--accent-bg);
    color: var(--accent);
  }
  .dir.short {
    background: var(--ai-bg);
    color: var(--ai);
  }

  .side {
    font-weight: var(--weight-semibold);
  }
  .side.buy {
    color: var(--accent);
  }
  .side.sell {
    color: var(--dn);
  }

  .badge {
    display: inline-block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    margin-left: 5px;
    background: transparent;
    color: var(--dim-45);
    border: 1px dashed var(--border);
    cursor: help;
  }

  .status {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.03em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    white-space: nowrap;
  }
  .status .q {
    font-weight: var(--weight-medium);
    opacity: 0.72;
  }
  .status.closed {
    color: var(--dim-45);
    border: 1px dashed var(--border);
    background: transparent;
  }
  .status.full {
    color: var(--accent);
    background: var(--accent-bg);
  }
  .status.partial {
    color: var(--amber);
    background: var(--amber-bg);
  }

  .pnl {
    font-weight: var(--weight-semibold);
  }
  .pnl.pos {
    color: var(--up);
  }
  .pnl.neg {
    color: var(--dn);
  }
  .pnl.flat {
    color: var(--text);
  }
  .ret {
    font-weight: var(--weight-medium);
  }
  .ret.pos {
    color: var(--up);
  }
  .ret.neg {
    color: var(--dn);
  }

  tr.leg-row td {
    background: var(--surface-04);
    border-bottom: 1px solid var(--border-08);
  }
  tr.leg-row:last-of-type td {
    border-bottom: 2px solid var(--border-08);
  }
  .leg-label {
    color: var(--dim-45);
    font-weight: var(--weight-semibold);
    text-align: right;
  }
  .fills {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
    margin-left: 6px;
  }

  /* Realized P&L stays on screen at the right edge when the table scrolls
     sideways. Its cell is opaque -- the page under the row's tint -- so
     the columns scrolling under it don't show through; each row says its
     tint in --pin-tint. */
  th.pin,
  td.pin {
    position: sticky;
    right: 0;
    z-index: 1;
    background: linear-gradient(var(--pin-tint, transparent), var(--pin-tint, transparent)), var(--surface) !important;
    box-shadow: -8px 0 10px -8px rgba(var(--ink-rgb), 0.18);
  }
  /* A page's extra columns (ExtraColumn), pinned after Realized P&L: an
     accent tint under the row's own, and no shadow of their own -- the
     whole pinned group has Realized P&L's. */
  th.xcol,
  td.xcol {
    background:
      linear-gradient(var(--pin-tint, transparent), var(--pin-tint, transparent)),
      linear-gradient(rgba(91, 108, 255, 0.06), rgba(91, 108, 255, 0.06)),
      var(--surface) !important;
    box-shadow: none;
  }
  th.xcol {
    color: var(--accent);
  }
  td.xcol.strong {
    font-weight: var(--weight-semibold);
  }
  td.xcol.pos {
    color: var(--up);
  }
  td.xcol.neg {
    color: var(--dn);
  }
  td.xcol.dim {
    color: var(--dim-45);
  }
  .xbadge {
    padding: 2px 7px;
    border-radius: var(--radius-sm);
    background: var(--surface-06);
    color: var(--dim-70);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
  }
  tr.day-row,
  tr.leg-row,
  tr.pos-row.open {
    --pin-tint: var(--surface-04);
  }
  tr.pos-row:hover {
    --pin-tint: var(--surface-02);
  }
  tr.pos-row.selected,
  tr.pos-row.selected:hover {
    --pin-tint: var(--accent-bg);
  }

  .gap-row td {
    padding: 4px 16px;
    border-bottom: none;
  }
  .gap-line {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .gap-rule {
    flex-grow: 1;
    height: 0;
    border-top: 1px dashed rgba(var(--amber-rgb), 0.35);
  }
  .gap-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    padding: 4px 12px;
    border-radius: var(--radius-pill);
    background: var(--amber-bg);
    border: 1px dashed rgba(var(--amber-rgb), 0.4);
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.03em;
    color: var(--amber);
    white-space: nowrap;
  }
  .consecutive .gap-rule {
    border-top-color: var(--border);
  }
  .consecutive .gap-pill {
    background: var(--surface-alt);
    border-color: var(--border);
    color: var(--text-muted);
  }
  .consecutive .gap-dot {
    background: var(--text-muted);
  }
  .gap-dot {
    width: 5px;
    height: 5px;
    border-radius: var(--radius-pill);
    background: var(--amber);
  }

  .gap-hover {
    position: relative;
    flex-shrink: 0;
    display: inline-flex;
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    font: inherit;
    cursor: help;
  }
  .gap-hover:focus-visible {
    outline: 2px solid var(--amber);
    outline-offset: 2px;
    border-radius: var(--radius-pill);
  }
  .gap-tip {
    position: absolute;
    bottom: 100%;
    left: 50%;
    margin-bottom: 10px;
    z-index: 5;
    width: max-content;
    max-width: 360px;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-md);
    box-shadow: 0 10px 28px rgba(var(--ink-rgb), 0.16);
    opacity: 0;
    visibility: hidden;
    transform: translateX(-50%) translateY(-4px);
    transition:
      opacity 0.12s ease,
      transform 0.12s ease;
    pointer-events: none;
  }
  .gap-hover:hover .gap-tip,
  .gap-hover:focus-within .gap-tip {
    opacity: 1;
    visibility: visible;
    transform: translateX(-50%) translateY(0);
    pointer-events: auto;
  }
  .gap-tip-arrow {
    position: absolute;
    top: 100%;
    left: 50%;
    width: 10px;
    height: 10px;
    background: var(--surface);
    border-right: 1px solid var(--border-08);
    border-bottom: 1px solid var(--border-08);
    transform: translateX(-50%) translateY(-6px) rotate(45deg);
  }
  .gap-tip-title {
    display: block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    color: var(--text);
    margin-bottom: 8px;
    white-space: nowrap;
    text-align: left;
  }
  .gap-tip-days {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .day-chip {
    display: inline-block;
    width: 34px;
    flex-shrink: 0;
    text-align: center;
    padding: 4px 0;
    border-radius: var(--radius-sm);
    background: var(--amber-bg);
    border: 1px solid transparent;
  }
  .day-chip .day-abbr {
    display: block;
    font-size: 8px;
    font-weight: var(--weight-bold);
    letter-spacing: 0.02em;
    color: var(--amber);
  }
  .day-chip .day-num {
    display: block;
    font-size: 7px;
    font-weight: var(--weight-semibold);
    color: var(--dim-55);
    margin-top: 1px;
  }
  .day-chip.weekend {
    background: transparent;
    border: 1px dashed var(--border-12);
  }
  .day-chip.weekend .day-abbr {
    color: var(--dim-35);
    text-decoration: line-through;
  }
  .day-chip.weekend .day-num {
    color: var(--dim-35);
  }
  .gap-tip-foot {
    display: block;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border-05);
    font-size: 9px;
    color: var(--dim-45);
    white-space: nowrap;
  }

  .empty {
    color: var(--dim-55);
    text-align: center;
    padding: 40px 0;
    font-size: var(--text-sm);
  }
</style>
