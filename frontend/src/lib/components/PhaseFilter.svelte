<script lang="ts">
  /**
   * The Filters popover's QQQ market phase section: which phase to go by
   * (as it looked on the day you bought, or as today's chart draws that
   * day), then a chip per phase with how many of the positions the other
   * filters keep were bought in it. Picking phases keeps positions bought
   * in any of them. Every phase always shows, so the chips stay put when
   * the switch flips; ones with no positions are greyed.
   */
  import { MARKET_PHASES } from "$lib/chartBackgrounds";
  import type { PhaseView } from "$lib/stores";
  import CountChip from "./CountChip.svelte";
  import SegToggle from "./SegToggle.svelte";

  interface Props {
    value: string[];
    view: PhaseView;
    /** Phase key -> how many positions the other filters keep were bought
     *  in it, as `view` sees it. */
    counts: Map<string, number>;
    onChange: (next: string[]) => void;
    onViewChange: (view: PhaseView) => void;
  }
  let { value, view, counts, onChange, onViewChange }: Props = $props();

  const VIEWS = [
    { value: "then", label: "On the day" },
    { value: "drawn", label: "As drawn today" },
  ];

  function toggle(key: string) {
    onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
  }
</script>

<div class="pf">
  <div class="view">
    <SegToggle options={VIEWS} active={view} onChange={(v) => onViewChange(v as PhaseView)} />
    <span class="hint">which phase to go by</span>
  </div>
  <div class="chips">
    {#each MARKET_PHASES.zones as z (z.key)}
      <CountChip
        label={z.label}
        count={counts.get(z.key) ?? 0}
        color={z.ink}
        dot
        title={z.rule}
        active={value.includes(z.key)}
        onclick={() => toggle(z.key)}
      />
    {/each}
  </div>
  <div class="foot">Keeps positions bought in any picked phase</div>
</div>

<style>
  .view {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .hint,
  .foot {
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .foot {
    margin-top: 6px;
  }
</style>
