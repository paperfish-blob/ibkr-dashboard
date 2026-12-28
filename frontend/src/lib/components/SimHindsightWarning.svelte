<script lang="ts">
  /**
   * Positions Simulate's warning for rules that pick positions by realized
   * P&L (lib/simRules usesHindsight): the total then shows what those trades
   * cost or made, not what a sizing rule could have earned. Nothing shows
   * without such a rule.
   */
  interface Props {
    /** Those rules' numbers, from 1. */
    rules: number[];
  }
  let { rules }: Props = $props();
  const one = $derived(rules.length === 1);
</script>

{#if rules.length}
  <div class="warn" role="status">
    <div class="title">
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg>
      {one ? "Rule" : "Rules"} {rules.join(" + ")} {one ? "uses" : "use"} hindsight
    </div>
    <div class="body">
      {one ? "It picks" : "They pick"} positions by their realized P&amp;L. Read the difference as what those trades cost or
      made you, not as what a sizing rule would have earned.
    </div>
  </div>
{/if}

<style>
  .warn {
    background: var(--amber-bg);
    border: 1px solid rgba(var(--amber-rgb), 0.3);
    border-radius: var(--radius-lg);
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    color: var(--amber);
  }
  svg {
    flex: none;
    width: 14px;
    height: 14px;
    transform: translateY(2px);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .body {
    font-size: var(--text-xs);
    line-height: 1.45;
    color: var(--dim-70);
  }
</style>
