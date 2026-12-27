<script lang="ts">
  /**
   * One Positions Simulate rule: its conditions (the Filters popover, edited
   * in place, and a chip per condition set), × or ÷ X, and what it matches
   * -- every position it matches, whatever the other rules match, with the
   * ones that also match another rule called out, since their sizes
   * multiply. Holds no state: every change goes back through a callback.
   */
  import AdvancedFilters, { type PositionFilterControls } from "./AdvancedFilters.svelte";
  import { fmtMoneyWhole, toneOf } from "$lib/format";
  import { X_MAX, X_MIN, X_PRESETS, X_STEP, factorOf, type SizeMode } from "$lib/simulate";
  import type { FilterChip } from "$lib/positionFilters";

  interface Props {
    no: number;
    /** The rule's colour, and a darker one for text. */
    color: { fill: string; ink: string };
    mode: SizeMode;
    x: number;
    onMode: (mode: SizeMode) => void;
    onX: (x: number) => void;
    onRemove: () => void;
    /** The popover's props for this rule, Realized P&L left out. */
    filters: PositionFilterControls & { categories: Map<string, number>; matchCount: number };
    chips: FilterChip[];
    /** Positions it matches; their win rate; their P&L as it was and with
     *  this rule's size alone. */
    n: number;
    winRate: string;
    actual: number;
    alone: number;
    /** "8 also match Rule 2, so they're ×3", red when that size is extreme. */
    overlaps: { text: string; extreme: boolean }[];
    /** Why it changes nothing, or what it's waiting for. */
    note?: string;
    currency?: string;
  }
  let { no, color, mode, x, onMode, onX, onRemove, filters, chips, n, winRate, actual, alone, overlaps, note, currency = "USD" }: Props =
    $props();

  const sign = $derived(mode === "x" ? "×" : "÷");
  const f = $derived(factorOf(mode, x));
  const whole = (v: number) => fmtMoneyWhole(v, currency);
  const fmtX = (v: number) => String(Math.round(v * 100) / 100);
</script>

<div class="card" class:idle={n === 0} style:--rule={color.fill} style:--rule-ink={color.ink}>
  <div class="head">
    <span class="name"><i></i>Rule {no}</span>
    <button class="rm" onclick={onRemove} aria-label="Remove rule {no}" title="Remove this rule">×</button>
  </div>

  <div class="sec">
    <div class="label">When</div>
    <div class="when">
      <AdvancedFilters {...filters} />
      {#if chips.length}
        {#each chips as c (c.key)}
          <span class="chip">{c.label}<button class="x" onclick={c.remove} aria-label="Remove {c.label}">×</button></span>
        {/each}
      {:else}
        <span class="any">Every position (no conditions)</span>
      {/if}
    </div>
  </div>

  <div class="sec">
    <div class="label">Resize quantity</div>
    <div class="size">
      <span class="seg" role="group" aria-label="Multiply or divide">
        <button class:on={mode === "x"} aria-pressed={mode === "x"} onclick={() => onMode("x")}>× X</button>
        <button class:on={mode === "d"} aria-pressed={mode === "d"} onclick={() => onMode("d")}>÷ X</button>
      </span>
      {#each X_PRESETS as v (v)}
        <button class="preset" class:on={x === v} onclick={() => onX(v)}>{sign}{v}</button>
      {/each}
    </div>
    <div class="slider">
      <label for="sim-x-{no}">X</label>
      <input
        id="sim-x-{no}"
        type="range"
        min={X_MIN}
        max={X_MAX}
        step={X_STEP}
        value={x}
        oninput={(e) => onX(Number(e.currentTarget.value))}
      />
      <span class="xval">{sign}{fmtX(x)} = {f.toFixed(2)}× size</span>
    </div>
  </div>

  <div class="foot">
    <div><b>{n}</b> position{n === 1 ? "" : "s"} match · {winRate} win rate</div>
    <div>
      On its own: <span class={toneOf(actual)}>{whole(actual)}</span> →
      <b class={toneOf(alone)}>{whole(alone)}</b>
    </div>
    {#each overlaps as o (o.text)}
      <div class="overlap" class:extreme={o.extreme}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg>{o.text}
      </div>
    {/each}
    {#if note}<div class="note">{note}</div>{/if}
  </div>
</div>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-lg);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .card.idle {
    opacity: 0.7;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .name {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .name i {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--rule);
  }
  .rm {
    width: 28px;
    height: 28px;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--dim-55);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
  }
  .rm:hover {
    background: var(--border-05);
    color: var(--text);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .when {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 4px 3px 9px;
    border-radius: var(--radius-pill);
    background: var(--accent-bg);
    color: var(--accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }
  .chip .x {
    width: 16px;
    height: 16px;
    padding: 0;
    border: none;
    border-radius: var(--radius-pill);
    background: none;
    color: inherit;
    font-size: 12px;
    line-height: 16px;
    cursor: pointer;
  }
  .any {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .size {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .seg button {
    padding: 5px 10px;
    border: none;
    background: var(--surface);
    color: var(--dim-70);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .seg button.on {
    background: var(--ink);
    color: var(--on-ink);
  }
  .preset {
    padding: 4px 9px;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    background: var(--surface-04);
    color: var(--dim-70);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    cursor: pointer;
  }
  .preset.on {
    background: var(--accent-bg);
    color: var(--accent);
    border-color: rgba(91, 108, 255, 0.3);
    font-weight: var(--weight-semibold);
  }
  .slider {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .slider input {
    flex: 1;
    min-width: 0;
    accent-color: var(--accent);
  }
  .xval {
    min-width: 108px;
    text-align: right;
    font-weight: var(--weight-bold);
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .foot {
    border-top: 1px solid var(--border-05);
    padding-top: 10px;
    font-size: var(--text-xs);
    color: var(--dim-70);
    line-height: 1.55;
    font-variant-numeric: tabular-nums;
  }
  .foot b {
    color: var(--text);
  }
  .foot .pos {
    color: var(--up);
  }
  .foot .neg {
    color: var(--dn);
  }
  .overlap {
    display: flex;
    align-items: baseline;
    gap: 6px;
    color: var(--amber);
  }
  .overlap.extreme {
    color: var(--dn);
  }
  .overlap svg {
    flex: none;
    width: 12px;
    height: 12px;
    transform: translateY(1px);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .note {
    color: var(--amber);
  }
</style>
