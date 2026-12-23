<script lang="ts">
  /**
   * The Positions Filters popover's "price change before entry" section:
   * one or more rules ("the stock moved ≥ 10% over the 5 trading days
   * before the buy"), all of which must hold. One rule is open at a time --
   * days (typed, or a quick pick), comparator, % and a histogram of the
   * entries the other filters and rules leave; the rest fold to a line.
   */
  import {
    CHANGE_MAX_DAYS,
    NEW_CHANGE_RULE,
    changeMatches,
    describeChange,
    isChangeRuleOn,
    type ChangeOp,
    type ChangeRule,
  } from "$lib/stores";

  interface Props {
    rules: ChangeRule[];
    /** Per rule, the reading at its own day count for each position the
     *  other filters and rules leave -- null: no close history; undefined:
     *  still loading. */
    values: (number | null | undefined)[][];
    onChange: (rules: ChangeRule[]) => void;
  }
  let { rules, values, onChange }: Props = $props();

  // An empty list shows one blank rule to start from.
  const shown = $derived(rules.length ? rules : [NEW_CHANGE_RULE]);
  let openIndex = $state(0);
  const open = $derived(Math.min(openIndex, shown.length - 1));

  const OPS: { op: ChangeOp; label: string }[] = [
    { op: "any", label: "Any" },
    { op: "gt", label: ">" },
    { op: "gte", label: ">=" },
    { op: "lte", label: "<=" },
    { op: "lt", label: "<" },
  ];
  const DAY_PICKS = [
    { label: "1W", days: 5 },
    { label: "2W", days: 10 },
    { label: "1M", days: 21 },
    { label: "3M", days: 63 },
  ];
  // Bands of % change, narrow near zero where most entries sit.
  const EDGES = [-Infinity, -20, -10, -5, 0, 5, 10, 20, 30, 50, 100, Infinity];
  const BINS = EDGES.length - 1;
  const BAR_MAX_PX = 38;

  function update(i: number, patch: Partial<ChangeRule>) {
    onChange(shown.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }
  function add() {
    onChange([...shown, { days: 21, op: "gte", value: null }]);
    openIndex = shown.length;
  }
  function remove(i: number) {
    onChange(shown.filter((_, j) => j !== i));
    if (openIndex >= i && openIndex > 0) openIndex -= 1;
  }
  function typedDays(i: number, e: Event & { currentTarget: HTMLInputElement }) {
    const d = Math.round(Number(e.currentTarget.value));
    if (!Number.isFinite(d) || d < 1) {
      e.currentTarget.value = String(shown[i].days);
      return;
    }
    const days = Math.min(CHANGE_MAX_DAYS, d);
    e.currentTarget.value = String(days);
    update(i, { days });
  }
  function typedValue(i: number, e: Event & { currentTarget: HTMLInputElement }) {
    const raw = e.currentTarget.value.trim();
    const v = raw === "" ? null : Number(raw);
    update(i, { value: v === null || !Number.isFinite(v) ? null : v });
  }

  function binOf(v: number): number {
    let k = 0;
    while (k < BINS - 1 && v >= EDGES[k + 1]) k++;
    return k;
  }

  /** What each rule shows: its histogram, threshold mark and counts. */
  const views = $derived(
    shown.map((r, i) => {
      const all = values[i] ?? [];
      const loading = all.some((v) => v === undefined);
      const readings = all.filter((v): v is number => v !== null && v !== undefined);
      const on = isChangeRuleOn(r);
      const counts = Array(BINS).fill(0) as number[];
      const pass = Array(BINS).fill(0) as number[];
      for (const v of readings) {
        const k = binOf(v);
        counts[k]++;
        if (changeMatches(v, r)) pass[k]++;
      }
      const top = Math.max(1, ...counts);
      let mark: number | null = null;
      if (on) {
        const t = r.value!;
        const k = binOf(t);
        const a = EDGES[k];
        const b = EDGES[k + 1];
        const frac = Number.isFinite(a) && Number.isFinite(b) ? (t - a) / (b - a) : 0.5;
        mark = ((k + frac) / BINS) * 100;
      }
      const passed = readings.filter((v) => changeMatches(v, r)).length;
      const others = shown.some((o, j) => j !== i && isChangeRuleOn(o));
      return {
        loading,
        on,
        passed,
        readings: readings.length,
        mark,
        bars: counts.map((n, k) => ({
          left: (k / BINS) * 100,
          height: n ? Math.max(2, Math.round((n / top) * BAR_MAX_PX)) : 0,
          // All of the band passes, part of it, or none.
          tone: !on ? "all" : pass[k] === n && n ? "all" : pass[k] ? "part" : "none",
          title: `${k === 0 ? "Under -20" : k === BINS - 1 ? "100 or more" : `${EDGES[k]} to ${EDGES[k + 1]}`}%: ${n}${on ? ` (${pass[k]} pass)` : ""}`,
        })),
        countText: loading
          ? "Loading closes…"
          : on
            ? `${passed} pass of ${readings.length}${others ? " the other rules leave" : ` with ${r.days} days of history`}`
            : `${readings.length} entries${others ? " left by the other rules" : ` with ${r.days} days of history`}`,
      };
    }),
  );
  const TICKS = ["-20", "-10", "-5", "0", "5", "10", "20", "30", "50", "100"];
</script>

<div class="rules">
  {#each shown as r, i (i)}
    {@const v = views[i]}
    {#if i > 0}<div class="and"><span>and</span></div>{/if}
    {#if i === open}
      <div class="rule open">
        <div class="rhead">
          <span class="rname">Rule {i + 1}</span>
          <span class="rsum">{v.on ? describeChange(r).replace("-day change", " days") : `${r.days} days · Any`}</span>
          {#if i > 0}
            <button class="rm" onclick={() => remove(i)} aria-label="Remove rule {i + 1}" title="Remove this rule">×</button>
          {/if}
        </div>
        <div class="row">
          <span class="rlbl">Over</span>
          <input
            class="num days"
            type="number"
            min="1"
            max={CHANGE_MAX_DAYS}
            step="1"
            value={r.days}
            aria-label="Trading days before the entry"
            onchange={(e) => typedDays(i, e)}
          />
          <span class="unit">days</span>
          <span class="picks">
            {#each DAY_PICKS as p (p.days)}
              <button class="pick" class:active={r.days === p.days} onclick={() => update(i, { days: p.days })}>{p.label}</button>
            {/each}
          </span>
        </div>
        <div class="row">
          <span class="rlbl">Change</span>
          <span class="ops" role="group" aria-label="Compare">
            {#each OPS as o (o.op)}
              <button class="op" class:active={r.op === o.op} onclick={() => update(i, { op: o.op })}>{o.label}</button>
            {/each}
          </span>
          <input
            class="num pct-in"
            class:dim={r.op === "any"}
            type="number"
            step="1"
            placeholder="10"
            value={r.value ?? ""}
            aria-label="Change, %"
            onchange={(e) => typedValue(i, e)}
          />
          <span class="unit">%</span>
        </div>
        <div class="hist" aria-hidden="true">
          {#each v.bars as b (b.left)}
            <span class="bar {b.tone}" title={b.title} style:left="{b.left}%" style:height="{b.height}px"></span>
          {/each}
          {#if v.mark !== null}<span class="mark" style:left="{v.mark}%"></span>{/if}
        </div>
        <div class="scale" aria-hidden="true">
          {#each TICKS as t, k (t)}<span style:left="{((k + 1) / BINS) * 100}%">{t}</span>{/each}
        </div>
        <div class="count">{v.countText}</div>
      </div>
    {:else}
      <button class="rule shut" onclick={() => (openIndex = i)} title="Edit this rule">
        <span class="rname">Rule {i + 1}</span>
        <span class="rsum">{v.on ? describeChange(r).replace("-day change", " days") : `${r.days} days · Any`}</span>
        <span class="rpass">{v.loading ? "…" : v.on ? `${v.passed} pass` : "off"}</span>
        <span class="edit">Edit ▾</span>
      </button>
    {/if}
  {/each}
  <div class="addrow">
    <button class="add" onclick={add}>+ Add a rule</button>
    <span class="note">{shown.length > 1 ? `All ${shown.length} rules must hold` : "e.g. a longer run-up and a quiet last week"}</span>
  </div>
</div>

<style>
  .rule {
    border: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
  .rule.open {
    padding: 9px 10px 4px;
  }
  .rule.shut {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 9px 10px;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }
  .rule.shut:hover {
    border-color: var(--accent);
  }
  .rhead {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .rname {
    font-size: 10px;
    font-weight: var(--weight-bold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .rsum {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .rhead .rsum {
    margin-right: auto;
  }
  .rpass {
    margin-left: auto;
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .edit {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
  }
  .rm {
    border: none;
    background: none;
    color: var(--dim-45);
    font-size: 15px;
    line-height: 1;
    padding: 0 2px;
    cursor: pointer;
  }
  .rm:hover {
    color: var(--dn);
  }
  .and {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
  }
  .and::before,
  .and::after {
    content: "";
    flex: 1;
    height: 1px;
    background: color-mix(in srgb, var(--accent) 25%, transparent);
  }
  .and span {
    font-size: 10px;
    font-weight: var(--weight-bold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--accent);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  .rlbl {
    width: 44px;
    flex: none;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-55);
  }
  .unit {
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .num {
    box-sizing: border-box;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .num:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .num.days {
    width: 48px;
  }
  .num.pct-in {
    width: 54px;
  }
  .num.dim {
    opacity: 0.45;
  }
  .picks {
    display: inline-flex;
    gap: 4px;
    margin-left: 2px;
  }
  .pick {
    padding: 4px 7px;
    border: none;
    border-radius: var(--radius-pill);
    background: var(--surface-04);
    color: var(--dim-55);
    font-family: inherit;
    font-size: 10px;
    font-weight: var(--weight-medium);
    cursor: pointer;
  }
  .pick.active {
    background: var(--accent);
    color: #fff;
  }
  .ops {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .op {
    min-width: 26px;
    padding: 5px 7px;
    border: none;
    border-left: 1px solid var(--border-05);
    background: var(--surface);
    color: var(--dim-70);
    font-family: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .op:first-child {
    border-left: none;
  }
  .op.active {
    background: var(--accent);
    color: #fff;
  }
  .hist {
    position: relative;
    height: 40px;
    margin-top: 4px;
  }
  .bar {
    position: absolute;
    bottom: 0;
    width: calc(100% / 11 - 3px);
    margin-left: 1.5px;
    border-radius: 2px 2px 0 0;
    background: var(--border-12);
  }
  .bar.all {
    background: var(--accent);
  }
  .bar.part {
    background: color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .mark {
    position: absolute;
    top: -4px;
    bottom: 0;
    margin-left: -1px;
    border-left: 2px dashed var(--text);
  }
  .scale {
    position: relative;
    height: 13px;
    margin-top: 4px;
    font-size: 9px;
    color: var(--dim-45);
    font-variant-numeric: tabular-nums;
  }
  .scale span {
    position: absolute;
    transform: translateX(-50%);
  }
  .count {
    margin: 4px 0 6px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .addrow {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-top: 10px;
  }
  .add {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-family: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .note {
    font-size: 10px;
    color: var(--dim-45);
  }
</style>
