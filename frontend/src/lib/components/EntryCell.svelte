<script lang="ts" generics="V">
  /**
   * A Positions table cell for a value lib/entryStore loads (ADR%,
   * Extended): "…" while it loads, "—" when there's none, and a tooltip
   * whose rows the caller draws.
   */
  import type { Snippet } from "svelte";
  import type { Position } from "$lib/api";
  import { hasEntryPrices } from "$lib/entryStore";
  import { EM_DASH, fmtFullDate } from "$lib/format";

  interface Props {
    p: Position;
    /** null: Yahoo has no such history; undefined: not known (yet). */
    value: V | null | undefined;
    /** The symbol couldn't be asked about; it's tried again later. */
    failed: boolean;
    title: string;
    /** Trading days of prices it needs before the entry. */
    needs: number;
    cell: Snippet<[V]>;
    tip: Snippet<[V]>;
    /** The tooltip opened on a value. */
    onOpen?: () => void;
  }
  let { p, value, failed, title, needs, cell, tip, onOpen }: Props = $props();

  // Floats over the page, outside the table's scroll box, as QqqCells' does.
  const TIP_W = 330;
  const TIP_ROOM = 190;
  let at = $state<{ left: number; top?: number; bottom?: number } | null>(null);
  function show(e: Event) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - TIP_W, window.innerWidth - TIP_W - 8));
    at =
      r.bottom + TIP_ROOM < window.innerHeight
        ? { left, top: r.bottom + 4 }
        : { left, bottom: window.innerHeight - r.top + 4 };
    if (value !== null && value !== undefined) onOpen?.();
  }
  const hide = () => (at = null);
</script>

{#if !hasEntryPrices(p)}
  <td class="num cell"><span class="dash">{EM_DASH}</span></td>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <td class="num cell" tabindex="0" onpointerenter={show} onpointerleave={hide} onfocus={show} onblur={hide}>
    {#if value !== null && value !== undefined}
      {@render cell(value)}
    {:else}
      <span class="dash">{value === undefined && !failed ? "…" : EM_DASH}</span>
    {/if}
    {#if at}
      <div
        class="tip"
        role="tooltip"
        style:left="{at.left}px"
        style:top={at.top !== undefined ? `${at.top}px` : null}
        style:bottom={at.bottom !== undefined ? `${at.bottom}px` : null}
        style:width="{TIP_W}px"
      >
        <div class="tip-title">{p.symbol} · {title}</div>
        {#if value !== null && value !== undefined}
          {@render tip(value)}
        {:else if value === null}
          <div class="tip-note">Yahoo doesn't have {needs} trading days of prices before {fmtFullDate(p.open_date)}.</div>
        {:else if !failed}
          <div class="tip-note">Loading prices from Yahoo…</div>
        {:else}
          <div class="tip-note">Couldn't get prices from Yahoo. It tries again in a few minutes.</div>
        {/if}
      </div>
    {/if}
  </td>
{/if}

<style>
  /* The table's own cell styles are scoped to it, so they're repeated. */
  .cell {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border-05);
    font-size: var(--text-xs);
    white-space: nowrap;
    text-align: right;
    font-weight: var(--weight-medium);
    background: rgba(91, 108, 255, 0.035);
    cursor: default;
  }
  .cell:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .dash {
    color: var(--dim-35);
  }
  .tip {
    position: fixed;
    z-index: 50;
    box-sizing: border-box;
    padding: 10px 12px;
    background: var(--surface);
    border: 1px solid var(--border-12);
    border-radius: var(--radius-md);
    box-shadow: 0 10px 28px rgba(var(--ink-rgb), 0.16);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text);
    white-space: normal;
    text-align: left;
    pointer-events: none;
  }
  .tip-title {
    font-weight: var(--weight-bold);
    margin-bottom: 4px;
  }
  .tip :global(.tip-row) {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 2px 0;
    color: var(--dim-55);
  }
  .tip :global(.tip-row b) {
    color: var(--text);
    font-weight: var(--weight-semibold);
  }
  .tip :global(.tip-note) {
    margin-top: 4px;
    color: var(--dim-55);
    line-height: 1.45;
  }
</style>
