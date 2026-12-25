<script lang="ts">
  /**
   * The Background menu in an index chart's toolbar: which background the
   * chart paints behind its candles (lib/chartBackgrounds), or none. The
   * choice is one stored setting (chartBackgroundChoice), so every chart
   * with this menu follows it. The chart's legend explains the colours.
   */
  import { CHART_BACKGROUNDS, chartBackground } from "$lib/chartBackgrounds";
  import { chartBackgroundChoice } from "$lib/stores";

  let open = $state(false);
  let root: HTMLDivElement | undefined = $state();
  const current = $derived(chartBackground($chartBackgroundChoice));

  const OPTIONS = [
    ...CHART_BACKGROUNDS.map((b) => ({ value: b.id as string, name: b.name, summary: b.summary })),
    { value: "none", name: "None", summary: "No background" },
  ];

  function pick(value: string) {
    chartBackgroundChoice.set(value as typeof $chartBackgroundChoice);
    open = false;
  }
  function outside(e: PointerEvent) {
    if (open && root && !root.contains(e.target as Node)) open = false;
  }
  function keydown(e: KeyboardEvent) {
    if (open && e.key === "Escape") {
      e.stopPropagation();
      open = false;
    }
  }
</script>

<svelte:document onpointerdown={outside} onkeydowncapture={keydown} />

<div class="bg-menu" bind:this={root}>
  <span class="lbl">Background</span>
  <button class="sel" class:open aria-haspopup="true" aria-expanded={open} onclick={() => (open = !open)}>
    {current?.name ?? "None"}<span class="caret" aria-hidden="true">▾</span>
  </button>
  {#if open}
    <div class="menu" role="radiogroup" aria-label="Chart background">
      {#each OPTIONS as o (o.value)}
        {@const on = (current?.id ?? "none") === o.value}
        <button class="opt" class:on role="radio" aria-checked={on} onclick={() => pick(o.value)}>
          <span class="dot" aria-hidden="true"></span>
          <span><b>{o.name}</b><small>{o.summary}</small></span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .bg-menu {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }
  .lbl {
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .sel {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    font-family: var(--font-sans);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    white-space: nowrap;
    cursor: pointer;
  }
  .sel:hover,
  .sel.open {
    border-color: var(--border-18);
  }
  .caret {
    font-size: 9px;
    color: var(--dim-45);
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 20;
    width: 300px;
    padding: 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(12, 13, 16, 0.16);
    text-align: left;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--text);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    text-align: left;
    cursor: pointer;
  }
  .opt:hover {
    background: rgba(var(--ink-rgb), 0.04);
  }
  .opt.on {
    background: rgba(91, 108, 255, 0.08);
  }
  .dot {
    flex: none;
    width: 14px;
    height: 14px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1.5px solid var(--dim-35);
  }
  .opt.on .dot {
    border: 4.5px solid #5b6cff;
  }
  .opt b {
    font-weight: var(--weight-semibold);
  }
  .opt small {
    display: block;
    color: var(--dim-55);
    font-size: var(--text-2xs);
  }
</style>
