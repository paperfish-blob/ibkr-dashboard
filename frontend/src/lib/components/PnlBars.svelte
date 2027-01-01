<script lang="ts" module>
  import type { Tally } from "$lib/simulate";

  /** A bar with its positions' totals. */
  export interface PnlBar extends Tally {
    key: number;
    name: string;
  }
  /** A row under the bars: each bar's text, "—" for a bar with nothing. */
  export interface PnlRow {
    label: string;
    title?: string;
    cell: (b: PnlBar) => string;
    /** Coloured by what the bar made or lost. */
    toned?: boolean;
  }
</script>

<script lang="ts">
  /**
   * Realized P&L bars, a few side by side, with a table under them: Positions,
   * Won · lost, Win rate, Avg R:R and Per position, then a page's own rows
   * (`rows`). Gains go up from the zero line, losses down. Clicking a bar
   * picks it (onSelect); clicking it again lets go. New positions per day and
   * Results by ADR% both draw with it.
   */
  import { fmtMoneyWhole, toneOf } from "$lib/format";
  import { avgRR, winRateOf } from "$lib/simulate";

  interface Props {
    /** What the bars are, for a screen reader. */
    label: string;
    bars: PnlBar[];
    rows?: PnlRow[];
    /** The Positions row's text, when it's more than the count. */
    countText?: (b: PnlBar) => string;
    currency?: string;
    selected?: number | null;
    onSelect?: (key: number | null) => void;
  }
  let { label, bars, rows = [], countText, currency = "USD", selected = null, onSelect }: Props = $props();

  const PLOT = 170;
  const up = $derived(Math.max(0, ...bars.map((b) => b.pnl)));
  const dn = $derived(Math.max(0, ...bars.map((b) => -b.pnl)));
  const per = $derived(up + dn > 0 ? PLOT / (up + dn) : 0);
  const whole = (v: number) => fmtMoneyWhole(v, currency);

  const allRows = $derived<PnlRow[]>([
    { label: "Win rate", cell: (b) => `${((winRateOf(b) ?? 0) * 100).toFixed(0)}%` },
    { label: "Avg R:R", title: "Average win $ ÷ average loss $", cell: (b) => avgRR(b)?.toFixed(1) ?? "—" },
    { label: "Per position", title: "Realized P&L ÷ positions", cell: (b) => whole(b.pnl / b.n), toned: true },
    ...rows,
  ]);
</script>

<div class="scroll">
  <div class="grid" style:--n={bars.length} role="group" aria-label={label}>
    <span class="row-k"></span>
    {#each bars as b (b.key)}
      <button
        class="col"
        class:sel={selected === b.key}
        class:dim={selected !== null && selected !== b.key}
        disabled={!b.n}
        aria-label="{b.name}: {b.n} position{b.n === 1 ? '' : 's'}, {whole(b.pnl)}"
        aria-pressed={selected === b.key}
        onclick={() => onSelect?.(selected === b.key ? null : b.key)}
      >
        <span class="up" style:height="{up * per + 20}px">
          {#if b.n && b.pnl >= 0}
            <em class={toneOf(b.pnl)}>{whole(b.pnl)}</em>
            <i class="bar pos" style:height="{Math.max(b.pnl * per, 2)}px"></i>
          {/if}
        </span>
        <span class="dn" style:height="{dn * per + 20}px">
          {#if b.n && b.pnl < 0}
            <i class="bar neg" style:height="{Math.max(-b.pnl * per, 2)}px"></i>
            <em class="neg">{whole(b.pnl)}</em>
          {:else if !b.n}
            <span class="none">none</span>
          {/if}
        </span>
      </button>
    {/each}

    <span class="row-k"></span>
    {#each bars as b (b.key)}<span class="name">{b.name}</span>{/each}
    <span class="row-k line">Positions</span>
    {#each bars as b (b.key)}
      <span class="cell line" class:nil={!b.n}>{b.n ? (countText?.(b) ?? b.n) : "—"}</span>
    {/each}
    <span class="row-k line" title="Positions with P&amp;L above $0 · below $0">Won · lost</span>
    {#each bars as b (b.key)}
      <span class="cell line" class:nil={!b.n}>
        {#if b.n}<span class="pos">{b.wins}</span> · <span class="neg">{b.losses}</span>{:else}—{/if}
      </span>
    {/each}
    {#each allRows as r (r.label)}
      <span class="row-k line" title={r.title}>{r.label}</span>
      {#each bars as b (b.key)}
        {@const text = b.n ? r.cell(b) : "—"}
        <span class="cell line {text !== '—' && r.toned ? `money ${toneOf(b.pnl)}` : ''}" class:nil={text === "—"}>{text}</span>
      {/each}
    {/each}
  </div>
</div>

<style>
  .scroll {
    overflow-x: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: 100px repeat(var(--n), minmax(76px, 1fr));
    /* As wide as its columns: the sticky row names stop at the grid's own edge. */
    min-width: calc(100px + var(--n) * 76px);
    font-variant-numeric: tabular-nums;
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
  .pos,
  .cell.pos {
    color: var(--up);
  }
  .neg,
  .cell.neg {
    color: var(--dn);
  }
</style>
