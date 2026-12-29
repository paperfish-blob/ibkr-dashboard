<script lang="ts">
  /**
   * Positions Simulate's cold streak rule (lib/simCold) as one sentence:
   * "Make new trades 0.5× size when 1 or fewer of my last 10 closed trades
   * won." The size can be typed or picked; the rest are dropdowns. Below it,
   * the trades it would judge the next entry by, and what the rule changes
   * on top of the others. Off, it folds to one line like SimRuleCard. The
   * only state it holds is the size box's: what's typed, and its list.
   */
  import { fmtDay, fmtMoney, fmtMoneyWhole, num } from "$lib/format";
  import {
    DAYS,
    MIN_IN_DAYS,
    PCTS,
    SIZES,
    TRADES,
    WINS,
    describeCold,
    parseSize,
    type ColdRule,
    type ColdUnit,
    type Form,
  } from "$lib/simCold";

  interface Props {
    rule: ColdRule;
    color: string;
    onChange: (change: Partial<ColdRule>) => void;
    /** The form right now, for the next trade; null until the trades load. */
    now: Form | null;
    /** Positions it resizes, of how many. */
    n: number;
    of: number;
    /** Without this rule and with it, the other rules applied to both. */
    drawdown: { without: number; with: number };
    pnl: { without: number; with: number };
    /** Other rules are on, so "without" isn't the actual. */
    onTop: boolean;
    note?: string;
    currency?: string;
  }
  let { rule, color, onChange, now, n, of, drawdown, pnl, onTop, note, currency = "USD" }: Props = $props();

  /** What's in the box while it's being typed; null shows the rule's size. */
  let typed = $state<string | null>(null);
  let open = $state(false);
  let at = $state(-1);
  const bad = $derived(typed !== null && parseSize(typed) === null);
  const whole = (v: number) => fmtMoneyWhole(v, currency);
  const plain = (v: number) => whole(Math.abs(v)).replace(/^[+−-]/, "");
  const sel = (e: Event) => (e.currentTarget as HTMLSelectElement).value;

  function type(text: string) {
    typed = text;
    open = false;
    const v = parseSize(text);
    if (v !== null) onChange({ size: v });
  }
  function settle() {
    typed = null;
    open = false;
    at = -1;
  }
  function pick(i: number) {
    onChange({ size: SIZES[i].size });
    settle();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      at = open && at >= 0 ? (at + step + SIZES.length) % SIZES.length : step === 1 ? 0 : SIZES.length - 1;
      open = true;
    } else if (e.key === "Enter") {
      if (open && at >= 0) pick(at);
      else settle();
    } else if (e.key === "Escape") {
      open = false;
      at = -1;
    }
  }
</script>

<div class="card" class:off={!rule.on} style:--rule={color}>
  <div class="head">
    <span class="name"><i></i>Cold streak</span>
    {#if rule.on}
      <span class="tag" title="After every other rule: trades they exclude don't count towards the streak">Runs last</span>
    {:else}
      <span class="sum" title={describeCold(rule)}>{describeCold(rule)} · {rule.size}×</span>
      <span class="tag">Off</span>
    {/if}
    <button
      class="switch"
      role="switch"
      aria-checked={rule.on}
      aria-label="Apply the cold streak rule"
      title={rule.on ? "Turn this rule off" : "Turn this rule on"}
      onclick={() => onChange({ on: !rule.on })}><i></i></button
    >
  </div>

  {#if rule.on}
    <div class="say">
      <span>Make new trades</span>
      <span class="combo" class:bad>
        <input
          type="text"
          inputmode="decimal"
          autocomplete="off"
          role="combobox"
          aria-label="Size while cold, 0.10 to 1.00"
          aria-expanded={open}
          aria-controls="cold-sizes"
          aria-activedescendant={open && at >= 0 ? `cold-size-${at}` : undefined}
          aria-invalid={bad}
          value={typed ?? String(rule.size)}
          oninput={(e) => type(e.currentTarget.value)}
          onfocus={(e) => e.currentTarget.select()}
          onblur={settle}
          onkeydown={key}
        /><span class="times" aria-hidden="true">×</span>
        <button
          type="button"
          class="more"
          tabindex="-1"
          aria-label="Common sizes"
          onmousedown={(e) => {
            // Keeps (or gives) the box the focus, so leaving it closes the list.
            e.preventDefault();
            (e.currentTarget.parentElement?.querySelector("input") as HTMLInputElement | null)?.focus();
          }}
          onclick={() => ((open = !open), (at = -1))}
          ><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg></button
        >
        {#if open}
          <div class="list" id="cold-sizes" role="listbox" aria-label="Common sizes">
            {#each SIZES as s, i (s.size)}
              <button
                type="button"
                id="cold-size-{i}"
                role="option"
                tabindex="-1"
                aria-selected={s.size === rule.size}
                class:at={i === at}
                onmousedown={(e) => e.preventDefault()}
                onclick={() => pick(i)}><b>{s.size}×</b><span>{s.name}</span></button
              >
            {/each}
          </div>
        {/if}
      </span>
      <span>size when</span>
      {#if rule.unit === "trades"}
        <select aria-label="Most wins" value={rule.wins} onchange={(e) => onChange({ wins: Number(sel(e)) })}>
          {#each WINS as w (w)}<option value={w}>{w === 0 ? "0" : `${w} or fewer`}</option>{/each}
        </select>
        <span>of my last</span>
        <select aria-label="How many trades" value={rule.trades} onchange={(e) => onChange({ trades: Number(sel(e)) })}>
          {#each TRADES as t (t)}<option value={t}>{t}</option>{/each}
        </select>
      {:else}
        <select aria-label="Highest win rate" value={rule.pct} onchange={(e) => onChange({ pct: Number(sel(e)) })}>
          {#each PCTS as v (v)}<option value={v}>{v}% or less</option>{/each}
        </select>
        <span>won in the last</span>
        <select aria-label="How many days" value={rule.days} onchange={(e) => onChange({ days: Number(sel(e)) })}>
          {#each DAYS as d (d)}<option value={d}>{d}</option>{/each}
        </select>
      {/if}
      <select aria-label="Count by" value={rule.unit} onchange={(e) => onChange({ unit: sel(e) as ColdUnit })}>
        <option value="trades">closed trades</option>
        <option value="days">days</option>
      </select>
      {#if rule.unit === "trades"}<span>won.</span>{/if}
    </div>

    <div class="hint" class:err={bad} aria-live="polite">
      {#if bad}
        Enter a size from 0.10 to 1.00. Still using {rule.size}×.
      {:else if rule.size === 1}
        1× is the normal size, so this rule changes nothing.
      {:else}
        A $150 risk becomes {fmtMoney(150 * rule.size, "USD").replace(/^\+|\.00$/g, "")}.
        {rule.unit === "days"
          ? `With fewer than ${MIN_IN_DAYS} trades closed in those days, size stays normal.`
          : "Back to normal size once more of them win."}
      {/if}
    </div>

    {#if now}
      <div class="sec">
        <div class="label">
          {rule.unit === "days" ? `Closed in the last ${rule.days} days` : `Your last ${now.seen.length} closed trades`}
        </div>
        {#if now.seen.length}
          <div class="dots">
            {#each now.seen as t, i (i)}
              <span class:won={t.won} title="{t.p.symbol}, closed {fmtDay(t.at.slice(0, 10))}: {fmtMoney(num(t.p.realized_pnl), currency)}"
                >{t.won ? "W" : "L"}</span
              >
            {/each}
          </div>
        {/if}
        <div class="next">
          {#if now.few}
            {now.seen.length === 0 ? "None" : `Only ${now.seen.length}`}, so your next trade is <b>normal size</b>.
          {:else}
            <b>{now.wins} won</b>, so your next trade is <b>{now.cold ? `${rule.size}× size` : "normal size"}</b>.
          {/if}
        </div>
      </div>
    {/if}

    <dl class="foot">
      <dt>Trades cut in size</dt>
      <dd><b>{n}</b> of {of}</dd>
      <dt>Max drawdown</dt>
      <dd>{plain(drawdown.without)} → <b>{plain(drawdown.with)}</b></dd>
      <dt>Realized P&amp;L</dt>
      <dd>{whole(pnl.without)} → <b>{whole(pnl.with)}</b></dd>
    </dl>
    {#if onTop}<div class="hint">Both sides include your other rules, so this is what the cold streak adds.</div>{/if}
    {#if note}<div class="note">{note}</div>{/if}
  {/if}
</div>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-lg);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .card.off {
    background: var(--surface-02);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
  }
  .name {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .name i {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--rule);
  }
  .off .name {
    color: var(--dim-55);
  }
  .off .name i {
    opacity: 0.4;
  }
  .sum {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .tag {
    flex: none;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: var(--surface-04);
    color: var(--dim-60);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
  }
  .switch {
    flex: none;
    width: 32px;
    height: 18px;
    margin-left: auto;
    padding: 2px;
    border: none;
    border-radius: var(--radius-pill);
    background: var(--dim-35);
    cursor: pointer;
  }
  .switch i {
    display: block;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--surface);
    transition: transform 0.12s;
  }
  .switch[aria-checked="true"] {
    background: var(--accent);
  }
  .switch[aria-checked="true"] i {
    transform: translateX(14px);
  }
  .switch:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch i {
      transition: none;
    }
  }
  .say {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: var(--text-md);
  }
  select,
  .combo {
    height: 32px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--accent);
    font-family: inherit;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
  }
  select {
    padding: 0 6px;
    cursor: pointer;
  }
  .combo {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .combo:focus-within,
  select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .combo.bad {
    border-color: var(--dn);
    outline-color: var(--dn);
  }
  .combo input {
    width: 40px;
    height: 30px;
    padding: 0 0 0 8px;
    border: none;
    outline: none;
    background: none;
    color: inherit;
    font: inherit;
    font-variant-numeric: tabular-nums;
  }
  .more {
    width: 26px;
    height: 30px;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    cursor: pointer;
  }
  .more svg {
    display: block;
    width: 11px;
    height: 11px;
    margin: 0 auto;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .list {
    position: absolute;
    top: 36px;
    left: -1px;
    z-index: 5;
    width: 168px;
    padding: 4px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-md);
    background: var(--surface);
    box-shadow: 0 8px 24px rgba(12, 13, 16, 0.14);
  }
  .list button {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 100%;
    height: 32px;
    padding: 0 8px;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .list button span {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--dim-60);
  }
  .list button[aria-selected="true"] {
    background: var(--accent-bg);
  }
  .list button:hover,
  .list button.at {
    background: var(--surface-06);
  }
  .hint {
    font-size: var(--text-xs);
    color: var(--dim-60);
    line-height: 1.45;
  }
  .hint.err {
    color: var(--dn);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .dots {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .dots span {
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    border-radius: var(--radius-sm);
    background: var(--surface-04);
    color: var(--dim-60);
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
  }
  .dots .won {
    background: var(--up-bg);
    color: #166534;
  }
  .next {
    font-size: var(--text-xs);
    color: var(--dim-70);
  }
  .next b,
  .foot b {
    color: var(--text);
  }
  .foot {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px 12px;
    margin: 0;
    padding-top: 10px;
    border-top: 1px solid var(--border-05);
    font-size: var(--text-xs);
    color: var(--dim-70);
    font-variant-numeric: tabular-nums;
  }
  .foot dd {
    margin: 0;
    text-align: right;
  }
  .note {
    font-size: var(--text-xs);
    color: var(--amber);
  }
</style>
