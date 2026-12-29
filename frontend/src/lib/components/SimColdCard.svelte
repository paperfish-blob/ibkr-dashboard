<script lang="ts">
  /**
   * Positions Simulate's cold streak rule (lib/simCold) as one sentence:
   * "Make new trades 0.5× size when 1 or fewer of my last 10 closed trades
   * won." The size can be typed or picked; the rest are dropdowns. Below it,
   * the trades it would judge the next entry by.
   */
  import PickBox from "./PickBox.svelte";
  import SimLateCard from "./SimLateCard.svelte";
  import { fmtDay, fmtMoney, num } from "$lib/format";
  import type { LateEffect } from "$lib/simulate";
  import {
    DAYS,
    MIN_IN_DAYS,
    PCTS,
    SIZES,
    TRADES,
    WINS,
    describeCold,
    parseSize,
    type ColdRule,
    type ColdUnit,
    type Form,
  } from "$lib/simCold";

  interface Props {
    rule: ColdRule;
    color: string;
    onChange: (change: Partial<ColdRule>) => void;
    folded: boolean;
    onFold: () => void;
    /** The form right now, for the next trade; null until the trades load. */
    now: Form | null;
    /** How many positions it resizes. */
    n: number;
    /** What it adds to the rules before it. */
    effect: LateEffect | null;
    note?: string;
    currency?: string;
  }
  let { rule, color, onChange, folded, onFold, now, n, effect, note, currency = "USD" }: Props = $props();
  let bad = $state(false);
  const sel = (e: Event) => (e.currentTarget as HTMLSelectElement).value;
</script>

<SimLateCard
  name="Cold streak"
  {color}
  on={rule.on}
  onToggle={() => onChange({ on: !rule.on })}
  {folded}
  {onFold}
  size="{rule.size}×"
  when={describeCold(rule)}
  did="cut in size"
  order="After every other rule: trades they leave out don't count towards the streak"
  changed="Trades cut in size"
  {n}
  {effect}
  onTop="Both sides include your other rules, so this is what the cold streak adds."
  {note}
  {currency}
>
  <div class="say">
    <span>Make new trades</span>
    <PickBox
      value={rule.size}
      options={SIZES}
      parse={parseSize}
      onValue={(size) => onChange({ size })}
      label="Size while cold, 0.10 to 1.00"
      listLabel="Common sizes"
      unit="×"
      bind:bad
    />
    <span>size when</span>
    {#if rule.unit === "trades"}
      <select aria-label="Most wins" value={rule.wins} onchange={(e) => onChange({ wins: Number(sel(e)) })}>
        {#each WINS as w (w)}<option value={w}>{w === 0 ? "0" : `${w} or fewer`}</option>{/each}
      </select>
      <span>of my last</span>
      <select aria-label="How many trades" value={rule.trades} onchange={(e) => onChange({ trades: Number(sel(e)) })}>
        {#each TRADES as t (t)}<option value={t}>{t}</option>{/each}
      </select>
    {:else}
      <select aria-label="Highest win rate" value={rule.pct} onchange={(e) => onChange({ pct: Number(sel(e)) })}>
        {#each PCTS as v (v)}<option value={v}>{v}% or less</option>{/each}
      </select>
      <span>won in the last</span>
      <select aria-label="How many days" value={rule.days} onchange={(e) => onChange({ days: Number(sel(e)) })}>
        {#each DAYS as d (d)}<option value={d}>{d}</option>{/each}
      </select>
    {/if}
    <select aria-label="Count by" value={rule.unit} onchange={(e) => onChange({ unit: sel(e) as ColdUnit })}>
      <option value="trades">closed trades</option>
      <option value="days">days</option>
    </select>
    {#if rule.unit === "trades"}<span>won.</span>{/if}
  </div>

  <div class="hint" class:err={bad} aria-live="polite">
    {#if bad}
      Enter a size from 0.10 to 1.00. Still using {rule.size}×.
    {:else if rule.size === 1}
      1× is the normal size, so this rule changes nothing.
    {:else}
      A $150 risk becomes {fmtMoney(150 * rule.size, "USD").replace(/^\+|\.00$/g, "")}.
      {rule.unit === "days"
        ? `With fewer than ${MIN_IN_DAYS} trades closed in those days, size stays normal.`
        : "Back to normal size once more of them win."}
    {/if}
  </div>

  {#if now}
    <div class="sec">
      <div class="label">
        {rule.unit === "days" ? `Closed in the last ${rule.days} days` : `Your last ${now.seen.length} closed trades`}
      </div>
      {#if now.seen.length}
        <div class="dots">
          {#each now.seen as t, i (i)}
            <span class:won={t.won} title="{t.p.symbol}, closed {fmtDay(t.at.slice(0, 10))}: {fmtMoney(num(t.p.realized_pnl), currency)}"
              >{t.won ? "W" : "L"}</span
            >
          {/each}
        </div>
      {/if}
      <div class="next">
        {#if now.few}
          {now.seen.length === 0 ? "None" : `Only ${now.seen.length}`}, so your next trade is <b>normal size</b>.
        {:else}
          <b>{now.wins} won</b>, so your next trade is <b>{now.cold ? `${rule.size}× size` : "normal size"}</b>.
        {/if}
      </div>
    </div>
  {/if}
</SimLateCard>

<style>
  .dots {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .dots span {
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    border-radius: var(--radius-sm);
    background: var(--surface-04);
    color: var(--dim-60);
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
  }
  .dots .won {
    background: var(--up-bg);
    color: #166534;
  }
  .next {
    font-size: var(--text-xs);
    color: var(--dim-70);
  }
  .next b {
    color: var(--text);
  }
</style>
