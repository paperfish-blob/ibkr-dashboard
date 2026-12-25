<script lang="ts">
  /**
   * Positions Journal: the journal's tag settings. Every tag in one table,
   * grouped (Setup, Mistakes, Plan, and any added), with how its positions
   * did in the selected year -- count, win rate, realized P&L, and a link
   * to Positions filtered to it. Clicking a tag opens it in a drawer to
   * rename, recolour, describe, move, reorder, archive, merge or delete;
   * a group's pencil edits the group. Rows drag to reorder within a group.
   * The Journal card on each position offers what's set up here.
   */
  import { onMount } from "svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import PeriodPicker from "$lib/components/PeriodPicker.svelte";
  import SegToggle from "$lib/components/SegToggle.svelte";
  import JournalTagEditor from "$lib/components/JournalTagEditor.svelte";
  import JournalGroupEditor from "$lib/components/JournalGroupEditor.svelte";
  import { api, journalKey, type JournalGroup, type JournalTag } from "$lib/api";
  import { changeJournal, ensureJournal, journal, journalError } from "$lib/journal";
  import { period, positions, positionsError, refreshPositions } from "$lib/stores";
  import { fmtMoney, num, toneOf } from "$lib/format";

  const POLL_MS = 30_000;
  let refreshing = $state(false);
  async function handleRefresh() {
    refreshing = true;
    try {
      await refreshPositions();
    } finally {
      refreshing = false;
    }
  }
  onMount(() => {
    void ensureJournal();
    refreshPositions();
    const id = setInterval(() => refreshPositions(), POLL_MS);
    return () => clearInterval(id);
  });

  const groups = $derived($journal?.groups ?? []);
  const palette = $derived($journal?.palette ?? []);
  const currency = $derived($positions?.positions[0]?.currency ?? "USD");
  const periodLabel = $derived($period === "all" ? "all years" : $period);

  // ── How each tag did, over the selected year's positions ──
  interface TagStat {
    n: number;
    closed: number;
    wins: number;
    pnl: number;
  }
  const stats = $derived.by(() => {
    const m = new Map<string, TagStat>();
    const j = $journal;
    if (!j) return m;
    for (const p of $positions?.positions ?? []) {
      const entry = j.entries[journalKey(p)];
      if (!entry) continue;
      const realized = p.realized_pnl === null ? 0 : num(p.realized_pnl);
      for (const id of entry.tags) {
        const s = m.get(id) ?? { n: 0, closed: 0, wins: 0, pnl: 0 };
        s.n += 1;
        s.pnl += realized;
        if (!p.is_open) {
          s.closed += 1;
          if (realized > 0) s.wins += 1;
        }
        m.set(id, s);
      }
    }
    return m;
  });
  const inPeriod = $derived($positions?.positions.length ?? 0);
  const tagged = $derived(
    $journal ? ($positions?.positions ?? []).filter((p) => ($journal.entries[journalKey(p)]?.tags.length ?? 0) > 0).length : 0,
  );

  /** How many positions, in any year, carry each tag -- what deleting waits on. */
  const uses = $derived.by(() => {
    const m = new Map<string, number>();
    for (const e of Object.values($journal?.entries ?? {})) for (const id of e.tags) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  });
  const groupUses = (g: JournalGroup) =>
    Object.values($journal?.entries ?? {}).filter((e) => e.tags.some((id) => g.tags.some((t) => t.id === id))).length;

  function winRate(s: TagStat | undefined): string {
    return s && s.closed ? `${Math.round((s.wins / s.closed) * 100)}%` : "—";
  }
  function statLine(id: string): string {
    const s = stats.get(id);
    if (!s) return `No positions in ${periodLabel}`;
    return `${s.n} position${s.n === 1 ? "" : "s"} in ${periodLabel} · ${winRate(s)} win · ${fmtMoney(s.pnl, currency)}`;
  }
  function viewHref(id: string): string {
    const year = $period === "all" ? "" : `&year=${$period}`;
    return `/positions?reset=1&filter=all&groupBy=entry${year}&tags=${id}`;
  }

  // ── Which rows show ──
  let show = $state("all");
  let search = $state("");
  const segOptions = $derived([{ label: "All", value: "all" }, ...groups.map((g) => ({ label: g.name, value: g.id }))]);
  $effect(() => {
    if (show !== "all" && !groups.some((g) => g.id === show)) show = "all";
  });
  const query = $derived(search.trim().toLowerCase());
  const matches = (t: JournalTag) =>
    !query || t.name.toLowerCase().includes(query) || t.meaning.toLowerCase().includes(query);
  const visibleGroups = $derived(groups.filter((g) => show === "all" || g.id === show));
  /** A group's tags as listed: matching ones, archived last. */
  const rowsOf = (g: JournalGroup) => [...g.tags.filter((t) => !t.archived), ...g.tags.filter((t) => t.archived)].filter(matches);

  // ── The drawer ──
  type Editing =
    | { kind: "tag"; id: string }
    | { kind: "newTag"; group: string }
    | { kind: "group"; id: string }
    | { kind: "newGroup" }
    | null;
  let editing = $state<Editing>(null);
  const editTag = $derived.by(() => {
    if (editing?.kind !== "tag") return null;
    const id = editing.id;
    for (const g of groups) for (const t of g.tags) if (t.id === id) return { tag: t, group: g };
    return null;
  });
  const editGroup = $derived(editing?.kind === "group" ? (groups.find((g) => g.id === (editing as { id: string }).id) ?? null) : null);
  function newTag() {
    editing = { kind: "newTag", group: show !== "all" ? show : (groups[0]?.id ?? "") };
  }

  function onWindowKey(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented || !editing) return;
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select")) return;
    e.preventDefault();
    editing = null;
  }

  // ── Drag to reorder, within a group ──
  let drag = $state<{ id: string; group: string } | null>(null);
  let over = $state<{ id: string; after: boolean } | null>(null);
  let orderError = $state<string | null>(null);
  function onDragOver(e: DragEvent, g: JournalGroup, t: JournalTag) {
    if (!drag || drag.group !== g.id || drag.id === t.id) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    over = { id: t.id, after: e.clientY > r.top + r.height / 2 };
  }
  async function onDrop(e: DragEvent, g: JournalGroup) {
    e.preventDefault();
    const d = drag;
    const o = over;
    drag = null;
    over = null;
    if (!d || !o || d.group !== g.id) return;
    const ids = g.tags.map((t) => t.id).filter((id) => id !== d.id);
    const at = ids.indexOf(o.id) + (o.after ? 1 : 0);
    ids.splice(at, 0, d.id);
    orderError = await changeJournal(() => api.reorderJournalTags(g.id, ids));
  }
</script>

<svelte:head><title>Positions Journal · IBKR Realized P&L</title></svelte:head>
<svelte:window onkeydown={onWindowKey} />

<div class="page">
  <PageHeader eyebrow="Journal · Your tags" title="Positions Journal" sticky onRefresh={handleRefresh} {refreshing}>
    {#snippet right()}
      <PeriodPicker />
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$journalError, $positionsError, orderError]} />

  <p class="intro">
    The tags each position's Journal card offers, and how the positions you tagged did in {periodLabel}. Click a tag to
    edit it; drag rows to reorder. <b>View →</b> opens Positions filtered to that tag.
    {#if $journal && $positions}<span class="dim"> · {tagged} of {inPeriod} positions tagged.</span>{/if}
  </p>

  {#if !$journal}
    <div class="empty">{$journalError ? "Couldn't load the journal." : "Loading…"}</div>
  {:else}
    <div class="tbar">
      <SegToggle options={segOptions} active={show} onChange={(v) => (show = v)} />
      <input class="search" type="search" bind:value={search} placeholder="Search tags" aria-label="Search tags" />
      <span class="sp"></span>
      <button type="button" class="btn ghost" onclick={() => (editing = { kind: "newGroup" })}>+ New group</button>
      <button type="button" class="btn" onclick={newTag} disabled={groups.length === 0}>+ New tag</button>
    </div>

    <div class="split">
      <table class="tt">
        <thead>
          <tr>
            <th class="hcol"></th>
            <th>Tag</th>
            <th>Meaning</th>
            <th class="r">Positions</th>
            <th class="r" title="Winners among the tagged positions that are closed">Win %</th>
            <th class="r">Realized P&amp;L</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {#each visibleGroups as g (g.id)}
            {@const rows = rowsOf(g)}
            <tr class="grow" class:on={editing?.kind === "group" && editing.id === g.id}>
              <td colspan="7">
                <button type="button" class="gbtn" onclick={() => (editing = { kind: "group", id: g.id })} title="Edit {g.name}">
                  <b>{g.name}</b>
                  <span class="dim">· {g.pick === "one" ? "pick one" : "pick any"}{g.hint ? ` · ${g.hint}` : ""}</span>
                  <svg class="pen" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"
                    ><path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" /></svg
                  >
                </button>
              </td>
            </tr>
            {#each rows as t (t.id)}
              {@const s = stats.get(t.id)}
              <tr
                class="trow"
                class:archived={t.archived}
                class:sel={editTag?.tag.id === t.id}
                class:drop-before={over?.id === t.id && !over.after}
                class:drop-after={over?.id === t.id && over.after}
                class:dragging={drag?.id === t.id}
                draggable={!query}
                ondragstart={(e) => {
                  drag = { id: t.id, group: g.id };
                  e.dataTransfer?.setData("text/plain", t.id);
                }}
                ondragend={() => ((drag = null), (over = null))}
                ondragover={(e) => onDragOver(e, g, t)}
                ondrop={(e) => onDrop(e, g)}
                onclick={() => (editing = { kind: "tag", id: t.id })}
              >
                <td class="hcol"><span class="hdl" aria-hidden="true">⋮⋮</span></td>
                <td>
                  <button type="button" class="tname" onclick={(e) => (e.stopPropagation(), (editing = { kind: "tag", id: t.id }))}>
                    <span class="dot" style:background={t.color || null}></span>{t.name}
                  </button>
                  {#if t.archived}<span class="atag">Archived</span>{/if}
                </td>
                <td class="dim mean">{t.meaning || "—"}</td>
                <td class="r num">{s?.n ?? 0}</td>
                <td class="r num">{winRate(s)}</td>
                <td class="r num {s ? toneOf(s.pnl) : 'dim'}">{s ? fmtMoney(s.pnl, currency) : "—"}</td>
                <td class="r">
                  {#if s}
                    <a class="view" href={viewHref(t.id)} onclick={(e) => e.stopPropagation()}>View →</a>
                  {/if}
                </td>
              </tr>
            {:else}
              <tr class="none"><td colspan="7">{query ? "No tag matches" : "No tags yet"}</td></tr>
            {/each}
          {/each}
        </tbody>
      </table>

      {#if editing?.kind === "tag" && editTag}
        <JournalTagEditor
          {groups}
          {palette}
          tag={editTag.tag}
          groupId={editTag.group.id}
          uses={uses.get(editTag.tag.id) ?? 0}
          stats={statLine(editTag.tag.id)}
          onClose={() => (editing = null)}
          onCreated={(id) => (editing = { kind: "tag", id })}
        />
      {:else if editing?.kind === "newTag"}
        <JournalTagEditor
          {groups}
          {palette}
          tag={null}
          groupId={editing.group}
          uses={0}
          onClose={() => (editing = null)}
          onCreated={(id) => (editing = { kind: "tag", id })}
        />
      {:else if editing?.kind === "group" && editGroup}
        <JournalGroupEditor group={editGroup} uses={groupUses(editGroup)} onClose={() => (editing = null)} />
      {:else if editing?.kind === "newGroup"}
        <JournalGroupEditor
          group={null}
          uses={0}
          onClose={() => (editing = null)}
          onCreated={(id) => (editing = { kind: "group", id })}
        />
      {/if}
    </div>
  {/if}
</div>

<style>
  .page {
    padding: var(--page-py) var(--page-px);
    width: 100%;
  }
  .intro {
    max-width: 900px;
    margin: 0 0 16px;
    font-size: var(--text-md);
    line-height: 1.55;
    color: var(--dim-70);
  }
  .dim {
    color: var(--dim-55);
  }
  .empty {
    padding: 40px 0;
    color: var(--dim-55);
  }
  .tbar {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  .search {
    font: inherit;
    font-size: var(--text-sm);
    width: 220px;
    padding: 6px 10px;
    border: 1px solid var(--border-12);
    border-radius: 6px;
    outline: none;
  }
  .search:focus {
    border-color: var(--accent);
  }
  .sp {
    flex: 1;
  }
  .btn {
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    padding: 7px 13px;
    border-radius: 6px;
    border: 1px solid var(--ink);
    background: var(--ink);
    color: var(--on-ink);
    cursor: pointer;
  }
  .btn.ghost {
    background: var(--surface);
    color: var(--ink);
    border-color: var(--border-12);
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .split {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }
  .tt {
    flex: 1;
    min-width: 0;
    border-collapse: collapse;
    font-size: var(--text-sm);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
  }
  .tt th {
    text-align: left;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-60);
    padding: 9px 10px;
    border-bottom: 1px solid var(--border-08);
  }
  .tt td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border-05);
    white-space: nowrap;
  }
  .tt .r {
    text-align: right;
  }
  .num {
    font-variant-numeric: tabular-nums;
  }
  .num.pos {
    color: var(--up);
  }
  .num.neg {
    color: var(--dn);
  }
  .hcol {
    width: 22px;
    padding-right: 0 !important;
  }
  .hdl {
    color: var(--dim-20);
    font-size: var(--text-xs);
    letter-spacing: -2px;
    cursor: grab;
  }
  .grow td {
    background: var(--surface-alt);
    padding: 0;
  }
  .grow.on td {
    background: var(--accent-bg);
  }
  .gbtn {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    padding: 8px 10px;
    border: none;
    background: none;
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
    color: var(--ink);
  }
  .pen {
    color: var(--dim-35);
    margin-left: 4px;
  }
  .gbtn:hover .pen {
    color: var(--accent);
  }
  .trow {
    cursor: pointer;
  }
  .trow:hover td {
    background: var(--surface-02);
  }
  .trow.sel td {
    background: var(--accent-bg);
  }
  .trow.archived td {
    color: var(--dim-45);
  }
  .trow.dragging td {
    opacity: 0.4;
  }
  .trow.drop-before td {
    box-shadow: inset 0 2px 0 var(--accent);
  }
  .trow.drop-after td {
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  .tname {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    border: none;
    background: none;
    padding: 0;
    font: inherit;
    font-weight: var(--weight-semibold);
    color: inherit;
    cursor: pointer;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
  }
  .archived .dot {
    opacity: 0.4;
  }
  .atag {
    margin-left: 6px;
    font-size: 9.5px;
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    background: var(--surface-06);
    border-radius: 4px;
    padding: 1px 5px;
  }
  .mean {
    max-width: 380px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .view {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }
  .none td {
    color: var(--dim-45);
    font-size: var(--text-xs);
  }
</style>
