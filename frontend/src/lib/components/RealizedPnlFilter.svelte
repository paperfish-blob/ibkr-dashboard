<script lang="ts">
  /**
   * The Filters popover's realized P&L section: All / Winners / Losers, an
   * optional $ range (either end can stay open), a histogram of the P&L
   * the other filters leave (HistBars, so it hovers like the others) and
   * quick picks for the usual cuts.
   */
  import { ANY_PNL, isAnyPnl, pnlFilter, pnlMatches, type PnlFilter, type PnlOutcome } from "$lib/stores";
  import HistBars, { binStats, type HistBar } from "./HistBars.svelte";

  interface Props {
    value: PnlFilter;
    /** The realized P&L of each position the other filters leave (null:
     *  an open position with nothing realized yet). */
    values: (number | null)[];
    onChange: (next: PnlFilter) => void;
  }
  let { value, values, onChange }: Props = $props();

  const OUTCOMES: { outcome: PnlOutcome; label: string }[] = [
    { outcome: "all", label: "All" },
    { outcome: "win", label: "Winners" },
    { outcome: "loss", label: "Losers" },
  ];
  const PICKS: { label: string; filter: PnlFilter }[] = [
    { label: "Loss over $250", filter: { outcome: "loss", min: null, max: -250 } },
    { label: "Win over $500", filter: { outcome: "win", min: 500, max: null } },
    { label: "Scratch ±$50", filter: { outcome: "all", min: -50, max: 50 } },
  ];
  // $ bands, finer where most trades land (around a usual stop).
  const EDGES = [-Infinity, -500, -250, -150, -100, -50, 0, 250, 500, 1000, 2500, Infinity];
  const BINS = EDGES.length - 1;
  const TICKS = ["-500", "-250", "-150", "-100", "-50", "0", "250", "500", "1k", "2.5k"];
  const BAR_MAX_PX = 34;

  const f = $derived(pnlFilter(value));
  const any = $derived(isAnyPnl(f));
  const realized = $derived(values.filter((v): v is number => v !== null));
  const kept = $derived(realized.filter((v) => pnlMatches(v, f)).length);

  const dollars = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US")}`;
  function band(k: number): string {
    const [a, b] = [EDGES[k], EDGES[k + 1]];
    return a === -Infinity ? `under ${dollars(b)}` : b === Infinity ? `${dollars(a)} or more` : `${dollars(a)} to ${dollars(b)}`;
  }
  function binOf(v: number): number {
    let k = 0;
    while (k < BINS - 1 && v >= EDGES[k + 1]) k++;
    return k;
  }

  const bars = $derived.by((): HistBar[] => {
    const stats = binStats(values, values.map((v) => v ?? 0), BINS, binOf, (v) => pnlMatches(v, f));
    const top = Math.max(1, ...stats.map((b) => b.count));
    return stats.map((b, k) => {
      const tone = EDGES[k + 1] <= 0 ? "var(--dn)" : "var(--up)";
      // Losses red, wins green: solid where the filter keeps the whole band,
      // pale where it keeps part, faint where it keeps none.
      const share = any || (b.kept === b.count && b.count) ? 80 : b.kept ? 32 : 0;
      return {
        key: k,
        left: (k / BINS) * 100,
        width: 100 / BINS,
        height: b.count ? Math.max(2, Math.round((b.count / top) * BAR_MAX_PX)) : 0,
        fill: share ? `color-mix(in srgb, ${tone} ${share}%, transparent)` : null,
        label: `Realized P&L ${band(k)}`,
        count: b.count,
        wins: b.wins,
        pnl: b.pnl,
        kept: any ? null : b.kept,
      };
    });
  });

  /** A new outcome drops a range end it contradicts (Winners with a
   *  max at or under $0, Losers with a min at or over $0...). */
  function pickOutcome(outcome: PnlOutcome) {
    let { min, max } = f;
    if (outcome === "win") {
      if (max !== null && max <= 0) max = null;
      if (min !== null && min <= 0) min = null;
    } else if (outcome === "loss") {
      if (min !== null && min >= 0) min = null;
      if (max !== null && max >= 0) max = null;
    }
    onChange({ outcome, min, max });
  }
  function typed(end: "min" | "max", e: Event & { currentTarget: HTMLInputElement }) {
    const raw = e.currentTarget.value.trim();
    const v = raw === "" ? null : Number(raw);
    if (v !== null && !Number.isFinite(v)) {
      e.currentTarget.value = f[end] === null ? "" : String(f[end]);
      return;
    }
    const next = pnlFilter({ ...f, [end]: v });
    onChange(next);
    // The range may have swapped its ends.
    e.currentTarget.value = next[end] === null ? "" : String(next[end]);
  }
  const same = (a: PnlFilter, b: PnlFilter) => a.outcome === b.outcome && a.min === b.min && a.max === b.max;
</script>

<div class="pnl">
  <div class="outcomes" role="group" aria-label="Outcome">
    {#each OUTCOMES as o (o.outcome)}
      <button class="chip" class:active={f.outcome === o.outcome} onclick={() => pickOutcome(o.outcome)}>{o.label}</button>
    {/each}
  </div>
  <div class="range">
    <span class="dl">$</span>
    <input type="number" step="1" placeholder="min" value={f.min ?? ""} aria-label="Realized P&L from, $" onchange={(e) => typed("min", e)} />
    <span class="to">–</span>
    <span class="dl">$</span>
    <input type="number" step="1" placeholder="max" value={f.max ?? ""} aria-label="Realized P&L to, $" onchange={(e) => typed("max", e)} />
  </div>
  <div class="hist"><HistBars {bars} height={36} /></div>
  <div class="scale" aria-hidden="true">
    {#each TICKS as t, k (t)}<span style:left="{((k + 1) / BINS) * 100}%">{t}</span>{/each}
  </div>
  <div class="count">
    {any ? `${realized.length} positions with realized P&L` : `${kept} of ${realized.length} positions`}
  </div>
  <div class="picks">
    {#each PICKS as p (p.label)}
      <button class="pick" class:active={same(f, p.filter)} onclick={() => onChange(same(f, p.filter) ? ANY_PNL : p.filter)}>
        {p.label}
      </button>
    {/each}
  </div>
</div>

<style>
  .outcomes {
    display: flex;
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
  .range {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 10px 0 12px;
  }
  .dl,
  .to {
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .range input {
    box-sizing: border-box;
    width: 78px;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .range input:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .scale {
    position: relative;
    height: 13px;
    margin-top: 4px;
    font-size: 9px;
    color: var(--dim-45);
    font-variant-numeric: tabular-nums;
  }
  .scale span {
    position: absolute;
    transform: translateX(-50%);
  }
  .count {
    margin: 4px 0 8px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .picks {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .pick {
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
  .pick.active {
    background: var(--accent);
    color: #fff;
  }
</style>
