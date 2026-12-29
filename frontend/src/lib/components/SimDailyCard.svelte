<script lang="ts">
  /**
   * Positions Simulate's daily limit (lib/simDaily) as one sentence: "After
   * my first 2 new positions in a day, skip the rest." Below it, the latest
   * day it changed, position by position.
   */
  import PickBox from "./PickBox.svelte";
  import SimLateCard from "./SimLateCard.svelte";
  import type { Position } from "$lib/api";
  import { fmtDayYear, fmtMoneyWhole, num } from "$lib/format";
  import { SIZES, parseSize } from "$lib/simCold";
  import { MAXES, MAX_MAX, MAX_MIN, parseMax, type DailyRule } from "$lib/simDaily";
  import type { LateEffect } from "$lib/simulate";

  interface Props {
    rule: DailyRule;
    color: string;
    onChange: (change: Partial<DailyRule>) => void;
    folded: boolean;
    onFold: () => void;
    /** The latest day the rule changed, its positions in order. */
    day: { date: string; positions: Position[] } | null;
    /** How many positions it skips or resizes. */
    n: number;
    /** What it adds to the page's own rules. */
    effect: LateEffect | null;
    /** The cold streak is on, so it runs next. */
    coldNext: boolean;
    note?: string;
    currency?: string;
  }
  let { rule, color, onChange, folded, onFold, day, n, effect, coldNext, note, currency = "USD" }: Props = $props();
  let badMax = $state(false);
  let badSize = $state(false);
  const whole = (v: number) => fmtMoneyWhole(v, currency);
</script>

<SimLateCard
  name="Daily limit"
  {color}
  on={rule.on}
  onToggle={() => onChange({ on: !rule.on })}
  {folded}
  {onFold}
  size={rule.skip ? "Skip" : `${rule.size}×`}
  when="After my first {rule.max} new position{rule.max === 1 ? "" : "s"} in a day"
  did={rule.skip ? "skipped" : "cut in size"}
  order="After your own rules, before the cold streak: positions they exclude don't use up a place"
  changed={rule.skip ? "Positions skipped" : "Positions cut in size"}
  {n}
  {effect}
  onTop="Both sides include your own rules, so this is what the limit adds."
  {note}
  {currency}
>
  <div class="say">
    <span>After my first</span>
    <PickBox
      value={rule.max}
      options={MAXES}
      parse={parseMax}
      onValue={(max) => onChange({ max })}
      label="New positions a day, {MAX_MIN} to {MAX_MAX}"
      listLabel="Common limits"
      bind:bad={badMax}
    />
    <span>new position{rule.max === 1 ? "" : "s"} in a day,</span>
    <select
      aria-label="What happens to the rest"
      value={rule.skip ? "skip" : "make"}
      onchange={(e) => {
        badSize = false;
        onChange({ skip: e.currentTarget.value === "skip" });
      }}
    >
      <option value="skip">skip</option>
      <option value="make">make</option>
    </select>
    <span>the rest{rule.skip ? "." : ""}</span>
    {#if !rule.skip}
      <PickBox
        value={rule.size}
        options={SIZES}
        parse={parseSize}
        onValue={(size) => onChange({ size })}
        label="Size past the limit, 0.10 to 1.00"
        listLabel="Common sizes"
        unit="×"
        bind:bad={badSize}
      />
      <span>size.</span>
    {/if}
  </div>

  <div class="hint" class:err={badMax || badSize} aria-live="polite">
    {#if badMax}
      Enter a whole number from {MAX_MIN} to {MAX_MAX}. Still using {rule.max}.
    {:else if badSize}
      Enter a size from 0.10 to 1.00. Still using {rule.size}×.
    {:else if !rule.skip && rule.size === 1}
      1× is the normal size, so this rule changes nothing.
    {:else}
      Counted in the order you opened them. Adding to a position doesn't count; buying a stock back does.
      {#if coldNext}Next, the cold streak{rule.skip ? ", which ignores any skipped here" : ""}.{/if}
    {/if}
  </div>

  {#if day}
    <div class="sec">
      <div class="label">Latest day it changed: {fmtDayYear(day.date)}</div>
      <table>
        <tbody>
          {#each day.positions as p, i (i)}
            <tr class:past={i >= rule.max}>
              <td>{i + 1}</td>
              <td class="sym"><b>{p.symbol}</b> {p.open_time.slice(0, 5)}</td>
              <td class="r">{p.realized_pnl === null ? "Open" : whole(num(p.realized_pnl))}</td>
              <td class="r">{i < rule.max ? "Normal" : rule.skip ? "Skipped" : `${rule.size}×`}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</SimLateCard>

<style>
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }
  td {
    padding: 3px 0;
  }
  td:first-child {
    width: 18px;
    color: var(--dim-60);
  }
  .r {
    text-align: right;
  }
  .past td {
    color: var(--amber);
  }
</style>
