<script lang="ts">
  /**
   * Results by ADR%: whether calmer or faster stocks do better. Positions are
   * grouped by the stock's average daily range before the entry (lib/adr),
   * the same figure as the table's ADR% column, a bar for each range. Those
   * without one are left out and counted. Biggest win shows when one trade
   * makes a range look good.
   */
  import PnlBars, { type PnlBar } from "./PnlBars.svelte";
  import { ADR_RANGES, adrRangeOf, type AdrSplit } from "$lib/adr";
  import { fmtMoneyWhole, num } from "$lib/format";
  import { tally } from "$lib/simulate";

  interface Props {
    /** The positions to count, after the page's filters. */
    split: AdrSplit;
    /** "closed positions", "open positions" or "positions". */
    what?: string;
    currency?: string;
    /** The picked range, by its place in ADR_RANGES. */
    selected?: number | null;
    onSelect?: (range: number | null) => void;
  }
  let { split, what = "closed positions", currency = "USD", selected = null, onSelect }: Props = $props();

  const rows = $derived(split.known.map(({ p, adr }) => ({ adr, pnl: num(p.realized_pnl) })));
  const bars = $derived(
    ADR_RANGES.map((r, key) => {
      const pnls = rows.filter((x) => adrRangeOf(x.adr) === key).map((x) => x.pnl);
      return { key, name: r.name, best: Math.max(0, ...pnls), ...tally(pnls) };
    }),
  );

  function median(values: number[]): string {
    if (!values.length) return "—";
    const s = [...values].sort((a, b) => a - b);
    const m = s.length >> 1;
    return `${(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1)}%`;
  }
  const typical = $derived(median(rows.map((r) => r.adr)));
  const ofWinners = $derived(median(rows.filter((r) => r.pnl > 0).map((r) => r.adr)));
  const ofLosers = $derived(median(rows.filter((r) => r.pnl < 0).map((r) => r.adr)));

  const bestOf = (b: PnlBar) => {
    const best = bars[b.key].best;
    return best > 0 ? fmtMoneyWhole(best, currency) : "—";
  };
  const count = (n: number) => `${n} position${n === 1 ? "" : "s"}`;
</script>

<div class="panel">
  <div class="hd">
    <div class="hd-left">
      <div class="eyebrow">Results by ADR%</div>
      <div class="title">Do you do better in calm stocks or fast ones?</div>
      <div class="caption">
        ADR% is how much the stock moved in a normal day: its average daily range over the 20 trading days before you
        opened the position.
      </div>
    </div>
    {#if rows.length}
      <div class="hd-right">
        <div><b>{rows.length}</b> {what}</div>
        <div class="hint">Click a bar to list its positions</div>
      </div>
    {/if}
  </div>

  <div class="body">
    {#if rows.length}
      <div class="kpis" title="Medians: half were lower, half higher">
        <span><b>{typical}</b> typical ADR% at entry</span>
        <span><b>{ofWinners}</b> for your winners</span>
        <span><b>{ofLosers}</b> for your losers</span>
      </div>
      <div class="chart-title">Realized P&amp;L by ADR%</div>
      <PnlBars
        label="Realized P&L by ADR%"
        {bars}
        rows={[{ label: "Biggest win", title: "The most one position made", cell: bestOf }]}
        {currency}
        {selected}
        {onSelect}
      />
    {:else if !split.loading}
      <div class="empty">No {what} with an ADR% match these filters.</div>
    {/if}
    {#if split.loading}
      <div class="note" class:empty={!rows.length}>Loading prices from Yahoo for {count(split.loading)}…</div>
    {/if}
    {#if split.none}
      <div class="note">
        {count(split.none)} {split.none === 1 ? "is" : "are"} left out: the entry day isn't known, or Yahoo doesn't have 20
        trading days of prices before it.
      </div>
    {/if}
    {#if split.failed}
      <div class="note">
        {count(split.failed)} {split.failed === 1 ? "is" : "are"} missing for now: Yahoo couldn't be reached. It tries again in a
        few minutes.
      </div>
    {/if}
  </div>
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
  .chart-title {
    margin: 18px 0 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }
  .note {
    margin-top: 12px;
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  .empty {
    padding: 30px;
    text-align: center;
    font-size: var(--text-sm);
    color: var(--dim-55);
  }
</style>
