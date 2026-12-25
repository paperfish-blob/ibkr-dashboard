<script lang="ts">
  /**
   * A position's QQQ MA trend and QQQ phase cells in the Positions table:
   * QQQ on the day it was opened (lib/qqqAtEntry), in the same colours and
   * words as the index charts' backgrounds.
   *
   * The phase shows as it looked on the day, followed by a dot in the
   * later phase's colour when today's chart names that day differently --
   * phases are redrawn with hindsight. One line each, so the table stays
   * narrow; hovering either cell shows the detail.
   */
  import { fmtFullDate, EM_DASH } from "$lib/format";
  import { fmtMove, INDEX_MA_TREND, MARKET_PHASES, type BackgroundZone } from "$lib/chartBackgrounds";
  import { qqqAtEntry } from "$lib/qqqAtEntry";

  interface Props {
    /** null for a carry-in, whose entry day isn't known. */
    openDate: string | null;
    exitDate: string | null;
  }
  let { openDate, exitDate }: Props = $props();

  const trend = $derived(openDate ? $qqqAtEntry.trendOn(openDate) : undefined);
  const then = $derived(openDate ? $qqqAtEntry.phaseThen(openDate) : undefined);
  const drawn = $derived(openDate ? $qqqAtEntry.phaseDrawn(openDate) : undefined);
  const atExit = $derived(exitDate ? $qqqAtEntry.phaseDrawn(exitDate) : undefined);
  const redrawn = $derived(!!then && !!drawn && then.zone?.key !== drawn.zone?.key);

  // The detail floats over the page, outside the table's scroll box, so it
  // isn't clipped at the table's edge.
  const TIP_W = 440;
  let tip = $state<{ which: "trend" | "phase"; left: number; top?: number; bottom?: number } | null>(null);
  function show(e: Event, which: "trend" | "phase") {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - TIP_W - 8));
    // Under the cell, or over it when there's no room below.
    tip =
      r.bottom + 200 < window.innerHeight
        ? { which, left, top: r.bottom + 4 }
        : { which, left, bottom: window.innerHeight - r.top + 4 };
  }
  const hide = () => (tip = null);
</script>

{#snippet pill(zone: BackgroundZone | null, none: string, short = false)}
  {#if zone}
    <span class="pill" style:--ink={zone.ink}><i></i>{(short && zone.short) || zone.label}</span>
  {:else}
    <span class="pill none"><i></i>{none}</span>
  {/if}
{/snippet}

{#snippet tipBox(which: "trend" | "phase")}
  <div
    class="tip"
    role="tooltip"
    style:left="{tip?.left}px"
    style:top={tip?.top !== undefined ? `${tip.top}px` : null}
    style:bottom={tip?.bottom !== undefined ? `${tip.bottom}px` : null}
    style:width="{TIP_W}px"
  >
    {#if which === "trend"}
      <div class="tip-title">QQQ Index MA Trend · {fmtFullDate(openDate!)}</div>
      <div class="tip-row"><span class="tip-k">On the day</span>{@render pill(trend ?? null, INDEX_MA_TREND.noZone.label)}</div>
      <div class="tip-note">
        {trend ? trend.rule : INDEX_MA_TREND.noZone.rule} Worked out from that day's averages only, so it never changes later.
      </div>
    {:else}
      <div class="tip-title">QQQ when you bought · {fmtFullDate(openDate!)}</div>
      <div class="tip-row">
        <span class="tip-k">On the day it looked like</span>{@render pill(then?.zone ?? null, MARKET_PHASES.noZone.label)}
        {#if then?.zone}<em>day {then.day}, {fmtMove(then.move)} so far</em>{/if}
      </div>
      <div class="tip-row">
        <span class="tip-k">As drawn today</span>{@render pill(drawn?.zone ?? null, MARKET_PHASES.noZone.label)}
        {#if drawn?.zone}<em>day {drawn.day} of {drawn.days}{drawn.open ? " so far" : ""}, {fmtMove(drawn.move)} by then</em>{/if}
      </div>
      {#if exitDate && atExit}
        <div class="tip-row">
          <span class="tip-k">When you sold · {fmtFullDate(exitDate)}</span>{@render pill(atExit.zone, MARKET_PHASES.noZone.label)}
        </div>
      {/if}
      <div class="tip-note">
        {#if redrawn}
          Today's view only knows it now: a sideways stretch, say, is only seen after 30 days, and an uptrend only
          becomes a pullback once QQQ is 8% off its top.
        {:else}
          Phases are redrawn from the whole history each day, so a day's phase can change later.
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

{#if trend === undefined}
  <td class="qqq-cell"><span class="dash">{EM_DASH}</span></td>
{:else}
  <td
    class="qqq-cell has-tip"
    tabindex="0"
    onpointerenter={(e) => show(e, "trend")}
    onpointerleave={hide}
    onfocus={(e) => show(e, "trend")}
    onblur={hide}
  >
    {@render pill(trend, INDEX_MA_TREND.noZone.label, true)}
    {#if tip?.which === "trend"}{@render tipBox("trend")}{/if}
  </td>
{/if}
{#if then === undefined}
  <td class="qqq-cell"><span class="dash">{EM_DASH}</span></td>
{:else}
  <td
    class="qqq-cell has-tip"
    tabindex="0"
    onpointerenter={(e) => show(e, "phase")}
    onpointerleave={hide}
    onfocus={(e) => show(e, "phase")}
    onblur={hide}
  >
    {@render pill(then.zone, MARKET_PHASES.noZone.label)}
    {#if redrawn}
      <span
        class="redrawn"
        style:background={drawn?.zone?.ink ?? "var(--dim-35)"}
        aria-label="Later drawn as {drawn?.zone?.label ?? MARKET_PHASES.noZone.label}"
      ></span>
    {/if}
    {#if tip?.which === "phase"}{@render tipBox("phase")}{/if}
  </td>
{/if}

<style>
  .qqq-cell {
    background: rgba(33, 149, 243, 0.035);
    padding-left: 10px;
    padding-right: 10px;
    white-space: nowrap;
  }
  .has-tip {
    cursor: default;
  }
  .has-tip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .dash {
    color: var(--dim-35);
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px 2px 6px;
    border-radius: var(--radius-pill);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--ink);
    background: color-mix(in srgb, var(--ink) 11%, transparent);
  }
  .pill i {
    width: 7px;
    height: 7px;
    border-radius: 2px;
    background: var(--ink);
  }
  .pill.none {
    --ink: var(--dim-55);
  }
  /* Today's chart draws the day as another phase: that phase's colour. */
  .redrawn {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-left: 6px;
    border-radius: 50%;
    vertical-align: middle;
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 3px var(--border-18);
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
    font-size: var(--text-2xs);
    color: var(--text);
    white-space: normal;
    text-align: left;
    pointer-events: none;
  }
  .tip-title {
    font-weight: var(--weight-bold);
    margin-bottom: 6px;
  }
  .tip-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    padding: 5px 0;
    border-top: 1px solid var(--border-08);
  }
  .tip-k {
    width: 140px;
    color: var(--dim-55);
  }
  .tip-row em {
    font-style: normal;
    color: var(--dim-55);
  }
  .tip-note {
    margin-top: 6px;
    color: var(--dim-55);
    line-height: 1.45;
  }
</style>
