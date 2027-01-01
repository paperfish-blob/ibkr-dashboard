<script lang="ts">
  /**
   * A position's Extended cell in the Positions table: how far the stock had
   * run above MA 50 the day before the entry, in its own normal daily swings,
   * with the chart's dot and "C" (lib/extended). Hovering it shows the
   * highest it got while held, and where it is now, which is only asked for
   * then.
   */
  import type { ExtendedDay, ExtendedNowResponse, Position } from "$lib/api";
  import { extendedStep, fmtMultiple } from "$lib/extended";
  import { extendedAtEntry, extendedFailed, extendedKey, extendedNow } from "$lib/extendedAtEntry";
  import { EM_DASH, fmtShortDate } from "$lib/format";
  import EntryCell from "./EntryCell.svelte";

  let { p }: { p: Position } = $props();
  let now = $state<ExtendedNowResponse | null>(null);
</script>

{#snippet mark(d: ExtendedDay)}
  {@const step = extendedStep(d.multiple)}
  <span class="mark" class:stretched={step}
    >{#if step}<i style:background={step.color}></i>{/if}{fmtMultiple(d)}{#if d.climax}<em title="Climax day">C</em>{/if}</span
  >
{/snippet}

<EntryCell
  {p}
  value={$extendedAtEntry.get(extendedKey(p))}
  failed={$extendedFailed.has(p.symbol)}
  title="how extended it was"
  needs={50}
  onOpen={() => void extendedNow(p.symbol).then((r) => (now = r))}
>
  {#snippet cell(v)}{@render mark(v.before)}{/snippet}
  {#snippet tip(v)}
    <div class="tip-row">
      <span>The day before you {p.direction === "short" ? "sold it short" : "bought"}, {fmtShortDate(v.before.day)}</span>
      <b>{@render mark(v.before)}</b>
    </div>
    <div class="tip-row">
      <span>{v.before.above_pct < 0 ? "Below" : "Above"} MA 50 that day</span><b>{Math.abs(v.before.above_pct).toFixed(0)}%</b>
    </div>
    {#if v.peak}
      <div class="tip-row">
        <span>Highest {p.is_open ? "since" : "while you held"}, {fmtShortDate(v.peak.day)}</span><b>{@render mark(v.peak)}</b>
      </div>
    {/if}
    <div class="tip-row">
      <span>Now</span>
      <b>{#if now === null}…{:else if now.value === null}{EM_DASH}{:else}{@render mark(now.value)}{/if}</b>
    </div>
    <div class="tip-note">
      Times its normal daily swing (ATR) above MA 50, from each day's high. From 7× it gets a dot, as on the chart{v.before.climax
        ? "; C is a climax day"
        : ""}.
    </div>
  {/snippet}
</EntryCell>

<style>
  .mark {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .stretched {
    font-weight: var(--weight-bold);
  }
  .mark i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }
  .mark em {
    font-style: normal;
    font-weight: var(--weight-bold);
    color: #d92d2d;
  }
</style>
