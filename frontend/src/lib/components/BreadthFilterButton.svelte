<script lang="ts">
  /**
   * A "Breadth" button that opens the breadth-at-entry range filter
   * (ABV/50 and ABV/200, one BreadthRangeFilter each) in a popover -- the
   * same control as the Positions Filters popover's breadth section, for a
   * card that filters on its own (Positions Overview's Monthly P&L).
   */
  import type { BreadthFilterProps } from "./AdvancedFilters.svelte";
  import BreadthRangeFilter from "./BreadthRangeFilter.svelte";
  import { ANY_BREADTH, breadthMatches, isAnyBreadth } from "$lib/stores";

  let { values, abv50, abv200, not50, not200, onChange }: BreadthFilterProps = $props();

  let open = $state(false);
  let container: HTMLDivElement | undefined = $state();

  const values50 = $derived(values.map((v) => v[0]));
  const values200 = $derived(values.map((v) => v[1]));
  const activeCount = $derived((isAnyBreadth(abv50) ? 0 : 1) + (isAnyBreadth(abv200) ? 0 : 1));
  const matched = $derived(
    values.filter(([a, b]) => breadthMatches(a, abv50, not50) && breadthMatches(b, abv200, not200)).length,
  );

  function clear() {
    onChange(50, ANY_BREADTH, false);
    onChange(200, ANY_BREADTH, false);
  }

  $effect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (container && !container.contains(e.target as Node)) open = false;
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      open = false;
    }
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  });
</script>

<div class="anchor" bind:this={container}>
  <button
    class="btn"
    class:on={open || activeCount > 0}
    onclick={() => (open = !open)}
    aria-expanded={open}
    title="Filter by market breadth at entry"
  >
    Breadth
    {#if activeCount > 0}<span class="badge">{activeCount}</span>{/if}
    <span class="chev">▾</span>
  </button>

  {#if open}
    <div class="panel">
      <div class="label">Breadth at entry <span class="hint">close before the buy</span></div>
      <div class="measures">
        <BreadthRangeFilter label="ABV/50" values={values50} range={abv50} not={not50} onChange={(r, not) => onChange(50, r, not)} />
        <BreadthRangeFilter
          label="ABV/200"
          values={values200}
          range={abv200}
          not={not200}
          onChange={(r, not) => onChange(200, r, not)}
        />
      </div>
      <div class="foot">
        <button class="clear" onclick={clear} disabled={activeCount === 0}>Clear</button>
        <span class="count"><b>{matched}</b> of {values.length} positions</span>
        <button class="done" onclick={() => (open = false)}>Done</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .anchor {
    position: relative;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 11px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--dim-70);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
    white-space: nowrap;
  }
  .btn.on {
    background: var(--accent-bg);
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .badge {
    background: var(--accent);
    color: #fff;
    font-size: 9px;
    font-weight: var(--weight-bold);
    border-radius: var(--radius-pill);
    padding: 1px 5px;
  }
  .chev {
    font-size: 10px;
    opacity: 0.7;
  }
  .panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 360px;
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-md);
    box-shadow: 0 12px 32px rgba(12, 13, 16, 0.18);
    padding: 14px;
    z-index: 20;
    text-align: left;
  }
  .label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--accent);
    margin-bottom: 10px;
  }
  .hint {
    margin-left: 4px;
    font-weight: var(--weight-medium);
    letter-spacing: normal;
    text-transform: none;
    color: var(--dim-35);
  }
  .measures {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border-05);
  }
  .count {
    margin-right: auto;
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .count b {
    color: var(--text);
  }
  .clear {
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-45);
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  .clear:hover:not(:disabled) {
    color: var(--dn);
  }
  .clear:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .done {
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--on-ink);
    background: var(--ink);
    border: none;
    border-radius: var(--radius-sm);
    padding: 5px 12px;
    cursor: pointer;
  }
</style>
