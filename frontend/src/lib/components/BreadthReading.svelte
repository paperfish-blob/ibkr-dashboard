<script lang="ts">
  /**
   * One ABV reading as a coloured dot and a value -- the Positions table's
   * ABV/50 and ABV/200 cells and the side panel's day rows both use it, so
   * a reading looks the same wherever it shows. Only the levels that mean
   * something get a colour (see breadthLevelColor); the rest stay plain.
   */
  import { breadthLevelColor } from "$lib/breadthZones";

  interface Props {
    value: number;
    /** Bold even at a plain level, as for the table's day rows. */
    strong?: boolean;
  }
  let { value, strong = false }: Props = $props();

  const color = $derived(breadthLevelColor(value));
</script>

<span class="dot" style:background={color ?? "var(--dim-20)"}></span><span
  class="val"
  class:strong={strong || color !== null}
  style:color>{value.toFixed(1)}%</span
>

<style>
  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 5px;
    border-radius: 50%;
    vertical-align: 1px;
  }
  .val {
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
  }
  .val.strong {
    font-weight: var(--weight-semibold);
  }
</style>
