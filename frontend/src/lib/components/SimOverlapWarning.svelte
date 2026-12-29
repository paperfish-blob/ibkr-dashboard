<script lang="ts">
  /**
   * Positions Simulate's warning for positions that match more than one
   * rule: their sizes multiply, which is easy to miss. One pill per
   * combination with its combined size and count; red once any reaches
   * × 4 or more, or ÷ 4 or less (lib/simulate isExtreme). A combination
   * with an Exclude rule is excluded whatever the others say; the banner is
   * grey when every overlap is one of those. "Show them" lists the
   * positions. Nothing shows without an overlap.
   */
  import { fmtDay, fmtMoney, toneOf } from "$lib/format";
  import { fmtSize, isExcluded, isExtreme, rulesLabel, type Combo, type SimRow } from "$lib/simulate";

  interface Props {
    /** The combinations of two rules or more. */
    combos: Combo[];
    currency?: string;
    /** The day each position is listed by (the page's Group by). */
    dayOf: (r: SimRow) => string | null;
    /** Each rule's own factor, to spell out "×2 and Excluded". */
    factors: number[];
    /** How many numbered rules there are: past them, `hit` is the daily
     *  limit and the cold streak. */
    ruleCount: number;
  }
  let { combos, currency = "USD", dayOf, factors, ruleCount }: Props = $props();

  let open = $state(false);
  const rows = $derived(combos.flatMap((c) => c.rows));
  const red = $derived(combos.some((c) => isExtreme(c.f)));
  const anyOut = $derived(combos.some((c) => isExcluded(c.f)));
  const allOut = $derived(combos.length > 0 && combos.every((c) => isExcluded(c.f)));
  const rulesWord = (hit: number[]) => rulesLabel(hit, ruleCount);
  const SHOWN = 30;
</script>

{#if rows.length}
  <div class="warn" class:red class:grey={allOut && !red} role="status">
    <div class="top">
      <div class="title">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg>
        {#if allOut}
          {rows.length} position{rows.length === 1 ? " matches" : "s match"} a rule that leaves it out and another rule. Leaving it out wins.
        {:else}
          {rows.length} position{rows.length === 1 ? " matches" : "s match"} more than one rule. Their sizes multiply.
        {/if}
      </div>
      <button class="toggle" aria-expanded={open} onclick={() => (open = !open)}>{open ? "Hide them" : "Show them"}</button>
    </div>
    <div class="pills">
      {#each combos as c (c.hit.join("+"))}
        <span class="pill" class:extreme={isExtreme(c.f)}>
          {#if isExcluded(c.f)}
            {rulesWord(c.hit)}: {c.hit.map((h) => fmtSize(factors[h] ?? 1)).join(" and ")} → <b>excluded</b> · {c.rows.length} position{c.rows
              .length === 1
              ? ""
              : "s"}
          {:else}
            {rulesWord(c.hit)} give <b>{fmtSize(c.f)}</b> · {c.rows.length} position{c.rows.length === 1 ? "" : "s"}
          {/if}
        </span>
      {/each}
    </div>
    {#if anyOut}
      <div class="out-note">
        Anything × 0 is 0, so a position an Exclude rule or the daily limit leaves out stays out whatever the other rules say.
      </div>
    {/if}
    {#if red}
      <div class="extreme-note">
        A combined size of ×4 or more, or ÷4 or less, is usually two rules stacking by mistake. Check those rules before
        trusting the total.
      </div>
    {/if}
    {#if open}
      <div class="list">
        <table>
          <thead>
            <tr><th>Symbol</th><th>Day</th><th>Rules</th><th class="r">Size</th><th class="r">Actual</th><th class="r">Simulated</th></tr>
          </thead>
          <tbody>
            {#each rows.slice(0, SHOWN) as r, i (i)}
              {@const d = dayOf(r)}
              <tr>
                <td class="sym">{r.p.symbol}</td>
                <td>{d ? fmtDay(d) : "—"}</td>
                <td>{r.hit.map((h) => (h < ruleCount ? h + 1 : h === ruleCount ? "Limit" : "Cold")).join(" + ")}</td>
                <td class="r" class:x={isExtreme(r.f)}>{fmtSize(r.f)}</td>
                <td class="r {toneOf(r.actual)}">{fmtMoney(r.actual, currency)}</td>
                <td class="r {toneOf(r.sim)}">{fmtMoney(r.sim, currency)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if rows.length > SHOWN}<div class="more">and {rows.length - SHOWN} more</div>{/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .warn {
    --tone: var(--amber);
    background: var(--amber-bg);
    border: 1px solid rgba(var(--amber-rgb), 0.3);
    border-radius: var(--radius-lg);
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .warn.grey {
    --tone: var(--text);
    background: var(--surface-04);
    border-color: var(--border-12);
  }
  .warn.red {
    --tone: var(--dn);
    background: var(--dn-bg);
    border-color: rgba(var(--dn-rgb), 0.3);
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    color: var(--tone);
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
  .toggle {
    padding: 0;
    border: none;
    background: none;
    color: var(--tone);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .pill {
    padding: 3px 10px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    border: 1px solid rgba(var(--amber-rgb), 0.3);
    color: var(--amber);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }
  .pill.extreme {
    border-color: rgba(var(--dn-rgb), 0.35);
    color: var(--dn);
  }
  .extreme-note {
    font-size: var(--text-xs);
    color: var(--dn);
  }
  .out-note {
    font-size: var(--text-xs);
    color: var(--dim-70);
  }
  .list {
    background: var(--surface);
    border-radius: var(--radius-md);
    overflow-x: auto;
  }
  table {
    width: 100%;
    min-width: 520px;
    border-collapse: collapse;
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }
  th {
    text-align: left;
    font-weight: var(--weight-semibold);
    color: var(--dim-55);
    padding: 6px 10px;
  }
  td {
    padding: 5px 10px;
    border-top: 1px solid var(--border-05);
  }
  .r {
    text-align: right;
  }
  .sym {
    font-weight: var(--weight-semibold);
  }
  .x {
    color: var(--dn);
    font-weight: var(--weight-bold);
  }
  .pos {
    color: var(--up);
  }
  .neg {
    color: var(--dn);
  }
  .more {
    padding: 6px 10px 8px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
</style>
