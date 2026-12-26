<script lang="ts">
  /**
   * A pickable chip with a count, filled in its colour when picked -- the
   * Filters popover's journal tags and QQQ market phases. Greyed while
   * nothing has it and it isn't picked. With `dot`, a small square in its
   * colour leads the label, so an unpicked chip still shows it.
   */
  interface Props {
    label: string;
    count: number;
    active: boolean;
    /** Its colour; the accent without one. */
    color?: string | null;
    dot?: boolean;
    title?: string;
    onclick: () => void;
  }
  let { label, count, active, color = null, dot = false, title, onclick }: Props = $props();
</script>

<button
  type="button"
  class="chip"
  style:--c={color || null}
  {title}
  class:active
  class:none={count === 0 && !active}
  aria-pressed={active}
  {onclick}
>
  {#if dot}<i class="dot"></i>{/if}{label}<span class="n">{count}</span>
</button>

<style>
  .chip {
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
  .chip:hover {
    border-color: var(--accent);
  }
  .chip.none {
    color: var(--dim-35);
  }
  .chip.active {
    background: var(--c, var(--accent));
    border-color: var(--c, var(--accent));
    color: var(--on-ink);
  }
  .dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 5px;
    border-radius: 2px;
    background: var(--c, var(--accent));
  }
  .chip.none .dot {
    opacity: 0.35;
  }
  .chip.active .dot {
    background: currentColor;
    opacity: 0.85;
  }
  .n {
    margin-left: 5px;
    font-size: var(--text-2xs);
    opacity: 0.7;
    font-variant-numeric: tabular-nums;
  }
</style>
