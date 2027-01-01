<script lang="ts">
  /**
   * A position's ADR% cell in the Positions table: the stock's average daily
   * range over the 20 trading days before the entry (lib/adr). Hovering it
   * shows that in dollars at the entry price, and the ADR% now, which is
   * only asked for then.
   */
  import type { AdrNowResponse, Position } from "$lib/api";
  import { adrAtEntry, adrFailed, adrKey, adrNow, hasAdr } from "$lib/adr";
  import { EM_DASH, fmtFullDate, fmtPriceLike, fmtShortDate, num } from "$lib/format";

  interface Props {
    p: Position;
    currency?: string;
  }
  let { p, currency = "USD" }: Props = $props();
  const value = $derived(hasAdr(p) ? $adrAtEntry.get(adrKey(p)) : null);
  const failed = $derived($adrFailed.has(p.symbol));

  // Floats over the page, outside the table's scroll box, as QqqCells' does.
  const TIP_W = 320;
  let tip = $state<{ left: number; top?: number; bottom?: number } | null>(null);
  let now = $state<AdrNowResponse | null>(null);
  function show(e: Event) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - TIP_W, window.innerWidth - TIP_W - 8));
    tip =
      r.bottom + 170 < window.innerHeight
        ? { left, top: r.bottom + 4 }
        : { left, bottom: window.innerHeight - r.top + 4 };
    if (typeof value === "number") void adrNow(p.symbol).then((r) => (now = r));
  }
  const hide = () => (tip = null);
</script>

{#if !hasAdr(p)}
  <td class="num adr"><span class="dash">{EM_DASH}</span></td>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <td class="num adr" tabindex="0" onpointerenter={show} onpointerleave={hide} onfocus={show} onblur={hide}>
    {#if typeof value === "number"}
      {value.toFixed(1)}%
    {:else}
      <span class="dash">{value === undefined && !failed ? "…" : EM_DASH}</span>
    {/if}
    {#if tip}
      <div
        class="tip"
        role="tooltip"
        style:left="{tip.left}px"
        style:top={tip.top !== undefined ? `${tip.top}px` : null}
        style:bottom={tip.bottom !== undefined ? `${tip.bottom}px` : null}
        style:width="{TIP_W}px"
      >
        <div class="tip-title">{p.symbol} · average daily range</div>
        {#if typeof value === "number"}
          <div class="tip-row"><span>When you {p.direction === "short" ? "sold it short" : "bought"}</span><b>{value.toFixed(2)}%</b></div>
          {#if p.entry_price !== null}
            <div class="tip-row">
              <span>In dollars, at your entry price</span><b>about {fmtPriceLike((num(p.entry_price) * value) / 100, currency, 2)} a share</b>
            </div>
          {/if}
          <div class="tip-row">
            <span>Now{now?.as_of ? `, up to ${fmtShortDate(now.as_of)}` : ""}</span>
            <b>{now === null ? "…" : now.value === null ? EM_DASH : `${now.value.toFixed(2)}%`}</b>
          </div>
          <div class="tip-note">The 20 trading days up to the close before {fmtFullDate(p.open_date)}.</div>
        {:else if value === null}
          <div class="tip-note">Yahoo doesn't have 20 trading days of prices before {fmtFullDate(p.open_date)}.</div>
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
  .adr {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border-05);
    font-size: var(--text-xs);
    white-space: nowrap;
    text-align: right;
    font-weight: var(--weight-medium);
    background: rgba(91, 108, 255, 0.035);
    cursor: default;
  }
  .adr:focus-visible {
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
  .tip-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 2px 0;
    color: var(--dim-55);
  }
  .tip-row b {
    color: var(--text);
    font-weight: var(--weight-semibold);
  }
  .tip-note {
    margin-top: 4px;
    color: var(--dim-55);
    line-height: 1.45;
  }
</style>
