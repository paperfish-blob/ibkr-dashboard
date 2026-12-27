<script lang="ts">
  /**
   * The Filters popover's QQQ market phase section: QQQ's phase on each
   * position's entry day (lib/qqqAtEntry), as it looked on the day or as
   * drawn today. A bar shows how the positions the other filters keep
   * split across the phases; a chip per phase, with its count, picks it,
   * and the quick picks set a whole kind of move at once. Picking phases
   * keeps positions entered in any of them.
   */
  import { MARKET_PHASES } from "$lib/chartBackgrounds";
  import { PHASE_KEYS } from "$lib/positionFilters";
  import type { StatsPhaseView } from "$lib/stores";

  interface Props {
    value: string[];
    view: StatsPhaseView;
    /** Pick key -> how many of the positions the other filters keep were
     *  entered in it, in `view`. */
    counts: Map<string, number>;
    onChange: (keys: string[], view: StatsPhaseView) => void;
  }
  let { value, view, counts, onChange }: Props = $props();

  const NO_PHASE_INK = "#9ca3af";
  const phases = PHASE_KEYS.map((key) => {
    const z = MARKET_PHASES.zones.find((z) => z.key === key);
    return z
      ? { key, label: z.label, ink: z.ink ?? NO_PHASE_INK, rule: z.rule }
      : { key, label: MARKET_PHASES.noZone.label, ink: NO_PHASE_INK, rule: MARKET_PHASES.noZone.rule };
  });

  const QUICK: { label: string; keys: string[] }[] = [
    { label: "Up moves", keys: ["strongUp", "up", "rallyBelow200"] },
    { label: "Sideways", keys: ["sideways"] },
    { label: "Down moves", keys: ["pullback", "correction", "downtrend", "crash"] },
  ];

  const total = $derived([...counts.values()].reduce((a, n) => a + n, 0));
  const bar = $derived(phases.filter((p) => (counts.get(p.key) ?? 0) > 0));
  const barLabel = $derived(bar.map((p) => `${p.label} ${counts.get(p.key)}`).join(", "));

  const same = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));

  function toggle(key: string) {
    onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key], view);
  }
</script>

<div class="qf">
  <div class="view-row">
    <span class="seg" role="group" aria-label="Which phase">
      <button type="button" class:on={view === "then"} aria-pressed={view === "then"} onclick={() => onChange(value, "then")}>
        On the day
      </button>
      <button type="button" class:on={view === "drawn"} aria-pressed={view === "drawn"} onclick={() => onChange(value, "drawn")}>
        As drawn today
      </button>
    </span>
    <span class="view-hint" class:warn={view === "drawn"}>
      {view === "then"
        ? "From QQQ closes up to that day: what you could see then."
        : "Today's chart, with hindsight: later moves redraw the phases."}
    </span>
  </div>

  {#if total > 0}
    <div class="bar" role="img" aria-label={barLabel}>
      {#each bar as p (p.key)}
        {@const n = counts.get(p.key) ?? 0}
        <span
          title="{p.label}: {n}"
          style:width="{(n / total) * 100}%"
          style:background={p.ink}
          class:dim={value.length > 0 && !value.includes(p.key)}
        ></span>
      {/each}
    </div>
  {/if}

  <div class="chips">
    {#each phases as p (p.key)}
      {@const n = counts.get(p.key) ?? 0}
      {@const on = value.includes(p.key)}
      <button
        type="button"
        class="chip"
        class:active={on}
        class:none={n === 0 && !on}
        disabled={n === 0 && !on}
        aria-pressed={on}
        title={p.rule}
        onclick={() => toggle(p.key)}
      >
        <span class="dot" style:background={p.ink}></span>{p.label}<span class="n">{n}</span>
      </button>
    {/each}
  </div>

  <div class="quick">
    <span>Quick:</span>
    {#each QUICK as q (q.label)}
      {@const on = same(value, q.keys)}
      <button type="button" class="qp" class:active={on} aria-pressed={on} onclick={() => onChange(on ? [] : q.keys, view)}>
        {q.label}
      </button>
    {/each}
  </div>
  <div class="note">
    Keeps positions entered in any picked phase. Carry-ins and days before QQQ has 200 closes count as No phase.
  </div>
</div>

<style>
  .qf {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .view-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    flex: none;
  }
  .seg button {
    font: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    padding: 5px 10px;
    border: none;
    background: var(--surface);
    color: var(--dim-70);
    cursor: pointer;
  }
  .seg button + button {
    border-left: 1px solid var(--border);
  }
  .seg button.on {
    background: var(--ink);
    color: var(--on-ink);
  }
  .view-hint {
    font-size: var(--text-2xs);
    color: var(--dim-55);
    min-width: 0;
  }
  .view-hint.warn {
    color: var(--amber);
  }
  .bar {
    display: flex;
    height: 8px;
    border-radius: 4px;
    overflow: hidden;
    background: var(--surface-04);
  }
  .bar span.dim {
    opacity: 0.22;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-12);
    background: var(--surface);
    color: var(--dim-70);
    cursor: pointer;
    white-space: nowrap;
  }
  .chip:hover:not(:disabled) {
    border-color: var(--accent);
  }
  .chip.none {
    color: var(--dim-35);
    cursor: default;
    opacity: 0.6;
  }
  .chip.active {
    background: var(--accent-bg);
    border-color: rgba(91, 108, 255, 0.3);
    color: var(--accent);
    font-weight: var(--weight-semibold);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex: none;
  }
  .n {
    font-size: var(--text-2xs);
    opacity: 0.7;
    font-variant-numeric: tabular-nums;
  }
  .quick {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .qp {
    font: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-55);
    background: var(--surface-04);
    border: none;
    border-radius: var(--radius-pill);
    padding: 4px 9px;
    cursor: pointer;
  }
  .qp.active {
    background: var(--accent);
    color: #fff;
  }
  .note {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
</style>
