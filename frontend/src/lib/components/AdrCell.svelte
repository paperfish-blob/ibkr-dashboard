<script lang="ts">
  /**
   * A position's ADR% cell in the Positions table: the stock's average daily
   * range over the 20 trading days before the entry (lib/adr). Hovering it
   * shows that in dollars at the entry price, and the ADR% now, which is
   * only asked for then.
   */
  import type { AdrNowResponse, Position } from "$lib/api";
  import { adrAtEntry, adrFailed, adrKey, adrNow } from "$lib/adr";
  import { EM_DASH, fmtFullDate, fmtPriceLike, fmtShortDate, num } from "$lib/format";
  import EntryCell from "./EntryCell.svelte";

  interface Props {
    p: Position;
    currency?: string;
  }
  let { p, currency = "USD" }: Props = $props();
  let now = $state<AdrNowResponse | null>(null);
</script>

<EntryCell
  {p}
  value={$adrAtEntry.get(adrKey(p))}
  failed={$adrFailed.has(p.symbol)}
  title="average daily range"
  needs={20}
  onOpen={() => void adrNow(p.symbol).then((r) => (now = r))}
>
  {#snippet cell(value)}{value.toFixed(1)}%{/snippet}
  {#snippet tip(value)}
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
    <div class="tip-note">The 20 trading days up to the close before {p.open_date ? fmtFullDate(p.open_date) : EM_DASH}.</div>
  {/snippet}
</EntryCell>
