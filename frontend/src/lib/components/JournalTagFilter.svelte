<script lang="ts">
  /**
   * The Filters popover's journal section: every tag, by group, with how
   * many of the positions the other filters keep carry it. Picking tags
   * keeps positions with any of them; "Untagged only" keeps those with
   * none instead (the two don't mix). An archived tag shows only while
   * some position has it, or it's picked.
   */
  import type { JournalGroup } from "$lib/api";
  import { UNTAGGED } from "$lib/stores";

  interface Props {
    groups: JournalGroup[];
    value: string[];
    counts: Map<string, number>;
    untagged: number;
    onChange: (next: string[]) => void;
  }
  let { groups, value, counts, untagged, onChange }: Props = $props();

  const untaggedOnly = $derived(value.includes(UNTAGGED));

  const shown = (g: JournalGroup) =>
    g.tags.filter((t) => !t.archived || (counts.get(t.id) ?? 0) > 0 || value.includes(t.id));

  function toggle(id: string) {
    const picked = value.filter((t) => t !== UNTAGGED);
    onChange(picked.includes(id) ? picked.filter((t) => t !== id) : [...picked, id]);
  }
</script>

<div class="jf">
  {#each groups as g (g.id)}
    {#if shown(g).length}
      <div class="jrow">
        <span class="jl">{g.name}</span>
        <span class="chips">
          {#each shown(g) as t (t.id)}
            {@const n = counts.get(t.id) ?? 0}
            <button
              type="button"
              class="chip"
              style:--c={t.color || null}
              title={t.meaning || undefined}
              class:active={value.includes(t.id)}
              class:none={n === 0 && !value.includes(t.id)}
              aria-pressed={value.includes(t.id)}
              onclick={() => toggle(t.id)}
            >
              {t.name}<span class="n">{n}</span>
            </button>
          {/each}
        </span>
      </div>
    {/if}
  {/each}
  <div class="foot">
    <span>Keeps positions with any picked tag</span>
    <button
      type="button"
      class="link"
      class:active={untaggedOnly}
      aria-pressed={untaggedOnly}
      onclick={() => onChange(untaggedOnly ? [] : [UNTAGGED])}
    >
      Untagged only <span class="n">{untagged}</span>
    </button>
  </div>
</div>

<style>
  .jrow {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin-bottom: 6px;
  }
  .jl {
    width: 58px;
    flex: none;
    padding-top: 5px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
  }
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
  .n {
    margin-left: 5px;
    font-size: var(--text-2xs);
    opacity: 0.7;
    font-variant-numeric: tabular-nums;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .link {
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    padding: 2px 8px;
    cursor: pointer;
  }
  .link.active {
    background: var(--accent);
    color: var(--on-ink);
  }
</style>
