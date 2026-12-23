<script lang="ts">
  /**
   * A position's detail -- the same stats, transactions and charts as
   * /positions/detail -- in a full-height panel docked to the right edge, so
   * a list page can show one position without navigating away from it.
   * Non-modal: the page behind stays usable, so clicking another ticker just
   * swaps what the panel shows -- and a click anywhere else outside the
   * panel closes it.
   *
   * Keys while open: Escape closes, Up/Down step to the previous/next
   * position (left alone while typing in a field or the command palette),
   * Left/Right step through the position's own orders.
   */
  import { tick } from "svelte";
  import { fly } from "svelte/transition";
  import PositionDetailView from "./PositionDetailView.svelte";
  import { fmtDay, fmtMoney, fmtPriceLike, num, toneOf } from "$lib/format";
  import { exitSummary, fmtPct, holdText } from "$lib/positionStats";
  import { positionDetailParams, type CompanyInfoResult, type Position } from "$lib/api";

  interface Props {
    position: Position;
    /** Where it sits in the list behind it, 0-based; -1 when it isn't in
     *  that list (e.g. filtered out since it was opened). */
    index: number;
    count: number;
    onClose: () => void;
    onStep: (delta: 1 | -1) => void;
  }
  let { position, index, count, onClose, onStep }: Props = $props();

  let companyInfo = $state<CompanyInfoResult | null>(null);
  let panelEl = $state<HTMLElement>();

  const detailHref = $derived(`/positions/detail?${positionDetailParams(position)}`);
  const canPrev = $derived(index > 0);
  const canNext = $derived(index >= 0 && index < count - 1);

  const status = $derived(
    !position.is_open
      ? { label: "Closed", cls: "closed" }
      : position.exit_count > 0
        ? { label: "Open (Partial)", cls: "partial" }
        : { label: "Open (Full)", cls: "full" },
  );

  // "Oct 7, 09:33 → Oct 8, 11:33 · held 26 h · 3 exits" under the symbol.
  const spanLine = $derived.by(() => {
    const at = (date: string, time: string) => `${fmtDay(date)}${time ? `, ${time.slice(0, 5)}` : ""}`;
    const lastExit = position.exit_legs[position.exit_legs.length - 1];
    const from = position.open_date ? at(position.open_date, position.open_time) : "Before the fetched range";
    const to = position.is_open ? "now" : lastExit ? at(lastExit.trade_date, lastExit.trade_time) : "";
    const parts = [to ? `${from} → ${to}` : from];
    const hold = holdText(position);
    if (hold) parts.push(hold);
    if (position.exit_count) parts.push(`${position.exit_count} exit${position.exit_count === 1 ? "" : "s"}`);
    return parts.join(" · ");
  });
  // Under the P&L: the return, and the P&L once commission is taken off
  // (realized_pnl is IBKR's gross figure; commission is stored apart).
  const pnlNote = $derived.by(() => {
    if (position.realized_pnl === null) return "Realized P&L";
    const parts = ["Realized"];
    const ret = exitSummary(position).returnPct;
    if (ret !== null) parts.push(fmtPct(ret));
    const comm = num(position.commission);
    if (comm !== 0) {
      parts.push(
        `${fmtMoney(num(position.realized_pnl) + comm, position.currency)} after ${fmtPriceLike(Math.abs(comm), position.currency, 2)} comm.`,
      );
    }
    return parts.join(" · ");
  });

  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Focus moves into the panel when it opens, and back to whatever opened
  // it (the ticker link) when it closes.
  $effect(() => {
    const opener = document.activeElement as HTMLElement | null;
    tick().then(() => panelEl?.focus({ preventScroll: true }));
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  });

  // Back to the top for each new position, not wherever the last one was
  // scrolled to.
  let scrollEl = $state<HTMLElement>();
  $effect(() => {
    void detailHref;
    scrollEl?.scrollTo({ top: 0 });
  });

  // A press outside the panel closes it, except on a ticker link (that
  // swaps the panel to the other position instead), inside the command
  // palette, or on the page's own scrollbar.
  function handleOutsidePointer(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target || panelEl?.contains(target)) return;
    if (target.closest(".sym-link, [role='dialog']")) return;
    if (e.clientX >= document.documentElement.clientWidth) return;
    onClose();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowUp" && canPrev) {
      e.preventDefault();
      onStep(-1);
    } else if (e.key === "ArrowDown" && canNext) {
      e.preventDefault();
      onStep(1);
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />
<svelte:document onpointerdown={handleOutsidePointer} />

<aside
  class="side-panel"
  bind:this={panelEl}
  tabindex="-1"
  aria-label="{position.symbol} position details"
  transition:fly={{ x: 48, duration: reduceMotion ? 0 : 180 }}
>
  <div class="bar">
    <span class="counter">
      {#if index >= 0}Position {index + 1} of {count}{:else}Position{/if}
    </span>
    <div class="bar-actions">
      <button class="icon-btn" onclick={() => onStep(-1)} disabled={!canPrev} aria-label="Previous position" title="Previous position (↑)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l4-4 4 4" /></svg>
      </button>
      <button class="icon-btn" onclick={() => onStep(1)} disabled={!canNext} aria-label="Next position" title="Next position (↓)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
      </button>
      <a class="icon-btn" href={detailHref} target="_blank" rel="noopener" aria-label="Open full page in a new tab" title="Open full page">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h4v4M13 3L7.5 8.5M12 9.5V13H3V4h3.5" /></svg>
      </a>
      <button class="icon-btn" onclick={onClose} aria-label="Close panel" title="Close (Esc)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
  </div>

  <div class="scroll" bind:this={scrollEl}>
    <div class="head">
      <div class="head-left">
        <div class="title-row">
          <h2>{position.symbol}</h2>
          <span class="tag">{position.asset_category}</span>
          <span class="dir {position.direction}">{position.direction.toUpperCase()}</span>
          <span class="status {status.cls}">{status.label}</span>
          {#if position.is_carry_in}
            <span
              class="badge"
              title="Opened before the fetched date range -- entry date, price and true position size are unknown"
            >
              CARRY-IN
            </span>
          {/if}
        </div>
        <div class="subtitle">
          {spanLine}{#if companyInfo?.ok && companyInfo.sector && companyInfo.industry}<span class="sector">
              · {companyInfo.sector} &rsaquo; {companyInfo.industry}</span
            >{/if}
        </div>
      </div>
      <div class="head-right">
        <div class="total {position.realized_pnl === null ? '' : toneOf(num(position.realized_pnl))}">
          {position.realized_pnl === null ? "open" : fmtMoney(num(position.realized_pnl), position.currency)}
        </div>
        <div class="total-lbl">{pnlNote}</div>
      </div>
    </div>

    <PositionDetailView {position} layout="panel" bind:companyInfo />
  </div>

  <div class="foot">Esc to close · ↑ ↓ to step through positions · ← → to step through orders</div>
</aside>

<style>
  .side-panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    /* Above the sticky page header (50), below the command palette. */
    z-index: 200;
    /* Wide enough for the trade and transactions beside both charts; below
       1100px the body stacks into one column (see PositionDetailView). */
    width: min(1240px, 100vw);
    display: flex;
    flex-direction: column;
    background: var(--page);
    border-left: 1px solid var(--border-08);
    box-shadow: -16px 0 40px rgba(var(--ink-rgb), 0.1);
    outline: none;
  }

  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 14px 10px 20px;
    border-bottom: 1px solid var(--border-05);
  }
  .counter {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .bar-actions {
    display: flex;
    gap: 2px;
  }
  .icon-btn {
    width: 34px;
    height: 34px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: var(--radius-md);
    background: none;
    color: var(--text);
    cursor: pointer;
  }
  .icon-btn svg {
    width: 16px;
    height: 16px;
  }
  .icon-btn:hover:not(:disabled) {
    background: var(--surface-06);
  }
  .icon-btn:disabled {
    color: var(--dim-20);
    cursor: default;
  }
  .icon-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .scroll {
    flex: 1;
    overflow-y: auto;
    padding: 14px 20px 20px;
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 14px;
  }
  .head-left {
    min-width: 0;
  }
  .title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    letter-spacing: -0.01em;
  }
  .tag {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-45);
  }
  .subtitle {
    margin-top: 4px;
    font-size: var(--text-xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .sector {
    color: var(--dim-45);
  }
  .dir {
    display: inline-block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 9px;
    border-radius: var(--radius-pill);
    background: var(--accent-bg);
    color: var(--accent);
  }
  .dir.short {
    background: var(--ai-bg);
    color: var(--ai);
  }
  .status {
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.03em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    white-space: nowrap;
  }
  .status.closed {
    color: var(--dim-45);
    border: 1px dashed var(--border);
  }
  .status.full {
    color: var(--accent);
    background: var(--accent-bg);
  }
  .status.partial {
    color: var(--amber);
    background: var(--amber-bg);
  }
  .badge {
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    color: var(--dim-45);
    border: 1px dashed var(--border);
    cursor: help;
  }
  .head-right {
    text-align: right;
    flex: none;
  }
  .total {
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .total.pos {
    color: var(--up);
  }
  .total.neg {
    color: var(--dn);
  }
  .total.flat {
    color: var(--text);
  }
  .total-lbl {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }

  .foot {
    padding: 10px 20px;
    border-top: 1px solid var(--border-05);
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
</style>
