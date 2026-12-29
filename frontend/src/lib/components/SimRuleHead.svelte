<script lang="ts">
  /**
   * The top of a Positions Simulate rule card, shared by the numbered rules
   * and the two that run last: the name (a button that expands or collapses
   * the card), the on/off switch, and × where the rule can be removed.
   * Collapsed, it's the whole card, so it also says the rule's size, which
   * positions it picks, and how many and what they change.
   */
  import type { Snippet } from "svelte";
  import { fmtMoneyWhole, toneOf } from "$lib/format";

  interface Props {
    name: string;
    color: string;
    on: boolean;
    onToggle: () => void;
    folded: boolean;
    onFold: () => void;
    onRemove?: () => void;
    /** Collapsed only: "÷2", "Exclude"; the conditions; "89 match"; what the
     *  rule adds to the P&L; and what it waits for, in place of those two. */
    size: string;
    when: string;
    count: string;
    change: number;
    note?: string;
    /** Collapsed only: what a warning sign says, and how loud it is. */
    warn?: { text: string; tone: "amber" | "red" | "grey" } | null;
    /** Tags after the name, collapsed or not. */
    tags?: Snippet;
    currency?: string;
  }
  let { name, color, on, onToggle, folded, onFold, onRemove, size, when, count, change, note, warn, tags, currency = "USD" }: Props =
    $props();
</script>

<div class="head" class:off={!on} style:--rule={color}>
  <button class="fold" aria-expanded={!folded} title={folded ? "Expand this rule" : "Collapse this rule"} onclick={onFold}>
    <span class="top">
      <svg class="chev" class:open={!folded} viewBox="0 0 14 14" aria-hidden="true"><path d="M5 3l4 4-4 4" /></svg>
      <span class="name"><i></i>{name}</span>
      {#if folded}<span class="tag size">{size}</span>{/if}
      {@render tags?.()}
      {#if !on}<span class="tag">Off</span>{/if}
      {#if folded && on && warn}
        <svg class="warn {warn.tone}" viewBox="0 0 12 12" role="img" aria-label={warn.text}
          ><title>{warn.text}</title><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg
        >
      {/if}
    </span>
    {#if folded}
      <span class="when" title={when}>{when}</span>
      <span class="what">
        {#if !on}
          Changes nothing while off
        {:else if note}
          <span class="note">{note}</span>
        {:else}
          {count} <b class={toneOf(change)}>{fmtMoneyWhole(change, currency)}</b>
        {/if}
      </span>
    {/if}
  </button>
  <button
    class="switch"
    role="switch"
    aria-checked={on}
    aria-label="Apply {name}"
    title={on ? "Turn this rule off" : "Turn this rule on"}
    onclick={onToggle}><i></i></button
  >
  {#if onRemove}
    <button class="rm" onclick={onRemove} aria-label="Remove {name}" title="Remove this rule">×</button>
  {/if}
</div>

<style>
  .head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .fold {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }
  .fold:focus-visible,
  .switch:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-height: 28px;
  }
  .chev {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: var(--dim-55);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .fold:hover .chev {
    stroke: var(--text);
  }
  .name {
    flex: none;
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
  .off .name,
  .off .when {
    color: var(--dim-55);
  }
  .off .name i {
    opacity: 0.4;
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
  .head:not(.off) .size {
    color: var(--text);
  }
  .warn {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: var(--amber);
    stroke-width: 1.3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .warn.red {
    stroke: var(--dn);
  }
  .warn.grey {
    stroke: var(--dim-55);
  }
  .when,
  .what {
    padding-left: 22px;
    font-size: var(--text-xs);
    line-height: 1.5;
  }
  .when {
    max-width: 100%;
    box-sizing: border-box;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .what {
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .what b {
    margin-left: 4px;
    font-weight: var(--weight-semibold);
  }
  .what .pos {
    color: var(--up);
  }
  .what .neg {
    color: var(--dn);
  }
  .note {
    color: var(--amber);
  }
  .switch {
    flex: none;
    width: 32px;
    height: 18px;
    margin: 5px 0;
    padding: 2px;
    border: none;
    border-radius: var(--radius-pill);
    background: var(--dim-35);
    cursor: pointer;
  }
  .switch i {
    display: block;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--surface);
    transition: transform 0.12s;
  }
  .switch[aria-checked="true"] {
    background: var(--accent);
  }
  .switch[aria-checked="true"] i {
    transform: translateX(14px);
  }
  .rm {
    flex: none;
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
  @media (prefers-reduced-motion: reduce) {
    .chev,
    .switch i {
      transition: none;
    }
  }
</style>
