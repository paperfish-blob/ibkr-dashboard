<script lang="ts">
  /**
   * Results by ADR%: whether calmer or faster stocks do better. Positions are
   * grouped by the stock's average daily range before the entry (lib/adr),
   * the same figure as the table's ADR% column.
   */
  import type { ComponentProps } from "svelte";
  import EntryRanges from "./EntryRanges.svelte";
  import { ADR_RANGES } from "$lib/adr";

  type Card = ComponentProps<typeof EntryRanges>;
  let props: Pick<Card, "split" | "what" | "currency" | "selected" | "onSelect"> = $props();
</script>

<EntryRanges
  name="ADR%"
  aName="an ADR%"
  title="Do you do better in calm stocks or fast ones?"
  caption="ADR% is how much the stock moved in a normal day: its average daily range over the 20 trading days before you opened the position."
  ranges={ADR_RANGES}
  fmt={(v) => `${v.toFixed(1)}%`}
  days={20}
  {...props}
/>
