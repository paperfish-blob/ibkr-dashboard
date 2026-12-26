<script lang="ts">
  /**
   * A chart-background zone as a small pill in its own colour -- an Index
   * MA Trend or a Market Phase (lib/chartBackgrounds) -- as the Positions
   * table's QQQ cells and the Positions Stats phase card show them. With
   * no zone, a grey pill with the background's "none" label.
   */
  import type { BackgroundZone } from "$lib/chartBackgrounds";

  interface Props {
    zone: BackgroundZone | null;
    /** The label without a zone, e.g. "No phase". */
    none?: string;
    /** Use the zone's short label where it has one. */
    short?: boolean;
  }
  let { zone, none = "", short = false }: Props = $props();
</script>

{#if zone}
  <span class="pill" style:--ink={zone.ink}><i></i>{(short && zone.short) || zone.label}</span>
{:else}
  <span class="pill none"><i></i>{none}</span>
{/if}

<style>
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
    white-space: nowrap;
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
</style>
