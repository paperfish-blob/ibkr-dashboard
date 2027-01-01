<script lang="ts">
  /**
   * Results by Extended: whether buying early or late in a run does better.
   * Positions are grouped by how far the stock was above its MA 50 the day
   * before the entry (lib/extendedAtEntry), the same figure as the table's
   * Extended column.
   */
  import type { ComponentProps } from "svelte";
  import EntryRanges from "./EntryRanges.svelte";
  import { fmtMultiple } from "$lib/extended";
  import { EXTENDED_RANGES } from "$lib/extendedAtEntry";

  type Card = ComponentProps<typeof EntryRanges>;
  let props: Pick<Card, "split" | "what" | "currency" | "selected" | "onSelect"> = $props();
</script>

<EntryRanges
  name="Extended"
  aName="an Extended value"
  title="Do you do better buying early or late in a run?"
  caption="Extended is how far the price had run above MA 50 the day before you bought, in the stock's own normal daily swings."
  ranges={EXTENDED_RANGES}
  fmt={(multiple) => fmtMultiple({ multiple })}
  days={50}
  {...props}
/>
