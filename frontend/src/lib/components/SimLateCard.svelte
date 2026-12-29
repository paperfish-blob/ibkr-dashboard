<script lang="ts">
  /**
   * The frame of Positions Simulate's two rules that run last, the daily
   * limit and the cold streak: name, switch, and what the rule changes on
   * top of what ran before it. The sentence and whatever else the rule shows
   * are the children, styled from here (say, hint, sec, label, select).
   * Collapsed, it's SimRuleHead's summary, like SimRuleCard.
   */
  import type { Snippet } from "svelte";
  import SimRuleHead from "./SimRuleHead.svelte";
  import { fmtMoneyWhole } from "$lib/format";
  import type { LateEffect } from "$lib/simulate";

  interface Props {
    name: string;
    color: string;
    on: boolean;
    onToggle: () => void;
    folded: boolean;
    onFold: () => void;
    /** Collapsed: what it does ("Skip", "0.5×"), to which trades, and the
     *  word after how many: "79 skipped". */
    size: string;
    when: string;
    did: string;
    /** What the Runs last tag says on hover. */
    order: string;
    /** "Trades cut in size", and how many. */
    changed: string;
    n: number;
    effect: LateEffect | null;
    /** Said when "without" isn't the actual. */
    onTop: string;
    note?: string;
    currency?: string;
    children: Snippet;
  }
  let { name, color, on, onToggle, folded, onFold, size, when, did, order, changed, n, effect, onTop, note, currency = "USD", children }: Props = $props();
  const whole = (v: number) => fmtMoneyWhole(v, currency);
  const plain = (v: number) => whole(Math.abs(v)).replace(/^[+−-]/, "");
</script>

<div class="card" class:off={!on}>
  <SimRuleHead
    {name}
    {color}
    {on}
    {onToggle}
    {folded}
    {onFold}
    {size}
    {when}
    count="{n} {did}"
    change={effect ? effect.pnl.with - effect.pnl.without : 0}
    {note}
    {currency}
  >
    {#snippet tags()}
      {#if on && !folded}<span class="tag" title={order}>Runs last</span>{/if}
    {/snippet}
  </SimRuleHead>

  {#if !folded}
    {@render children()}
    {#if effect}
      <dl class="foot">
        <dt>{changed}</dt>
        <dd><b>{n}</b> of {effect.of}</dd>
        <dt>Max drawdown</dt>
        <dd>{plain(effect.drawdown.without)} → <b>{plain(effect.drawdown.with)}</b></dd>
        <dt>Realized P&amp;L</dt>
        <dd>{whole(effect.pnl.without)} → <b>{whole(effect.pnl.with)}</b></dd>
      </dl>
      {#if effect.onTop}<div class="hint">{onTop}</div>{/if}
    {/if}
    {#if !on}<div class="hint">Off, so it changes nothing.</div>{/if}
    {#if note}<div class="note">{note}</div>{/if}
  {/if}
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
  .card.off {
    background: var(--surface-02);
  }
  .tag {
    flex: none;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: var(--surface-04);
    color: var(--dim-60);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
  }
  .card :global(.say) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: var(--text-md);
  }
  .card :global(select) {
    height: 32px;
    padding: 0 6px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--accent);
    font-family: inherit;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .card :global(select:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .card :global(.hint) {
    font-size: var(--text-xs);
    color: var(--dim-60);
    line-height: 1.45;
  }
  .card :global(.hint.err) {
    color: var(--dn);
  }
  .card :global(.sec) {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .card :global(.label) {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .foot {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px 12px;
    margin: 0;
    padding-top: 10px;
    border-top: 1px solid var(--border-05);
    font-size: var(--text-xs);
    color: var(--dim-70);
    font-variant-numeric: tabular-nums;
  }
  .foot b {
    color: var(--text);
  }
  .foot dd {
    margin: 0;
    text-align: right;
  }
  .note {
    font-size: var(--text-xs);
    color: var(--amber);
  }
</style>
