<script lang="ts">
  /**
   * A small number box that can be typed in or picked from a list: the size
   * and the daily limit in Positions Simulate's last two rules. What's typed
   * is used as soon as it reads as a number; until then it turns red (`bad`,
   * for the card to say why) and the last good value stays. Arrow keys and
   * Enter pick from the list.
   */
  interface Props {
    value: number;
    options: { value: number; name?: string }[];
    /** What was typed, as a number; null when it isn't one it allows. */
    parse: (text: string) => number | null;
    onValue: (v: number) => void;
    label: string;
    listLabel: string;
    /** After the number, e.g. "×". */
    unit?: string;
    bad?: boolean;
  }
  let { value, options, parse, onValue, label, listLabel, unit = "", bad = $bindable(false) }: Props = $props();

  const id = $props.id();
  /** What's in the box while it's being typed; null shows the value. */
  let typed = $state<string | null>(null);
  let open = $state(false);
  let at = $state(-1);

  function type(text: string) {
    typed = text;
    open = false;
    const v = parse(text);
    bad = v === null;
    if (v !== null) onValue(v);
  }
  function settle() {
    typed = null;
    bad = false;
    open = false;
    at = -1;
  }
  function pick(i: number) {
    onValue(options[i].value);
    settle();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      at = open && at >= 0 ? (at + step + options.length) % options.length : step === 1 ? 0 : options.length - 1;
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

<span class="combo" class:bad>
  <input
    type="text"
    inputmode="decimal"
    autocomplete="off"
    role="combobox"
    aria-label={label}
    aria-expanded={open}
    aria-controls="{id}-list"
    aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
    aria-invalid={bad}
    value={typed ?? String(value)}
    oninput={(e) => type(e.currentTarget.value)}
    onfocus={(e) => e.currentTarget.select()}
    onblur={settle}
    onkeydown={key}
  />{#if unit}<span aria-hidden="true">{unit}</span>{/if}
  <button
    type="button"
    class="more"
    tabindex="-1"
    aria-label={listLabel}
    onmousedown={(e) => {
      // Keeps (or gives) the box the focus, so leaving it closes the list.
      e.preventDefault();
      (e.currentTarget.parentElement?.querySelector("input") as HTMLInputElement | null)?.focus();
    }}
    onclick={() => ((open = !open), (at = -1))}
    ><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg></button
  >
  {#if open}
    <div class="list" class:short={!options.some((o) => o.name)} id="{id}-list" role="listbox" aria-label={listLabel}>
      {#each options as o, i (o.value)}
        <button
          type="button"
          id="{id}-{i}"
          role="option"
          tabindex="-1"
          aria-selected={o.value === value}
          class:at={i === at}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => pick(i)}><b>{o.value}{unit}</b>{#if o.name}<span>{o.name}</span>{/if}</button
        >
      {/each}
    </div>
  {/if}
</span>

<style>
  .combo {
    height: 32px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--accent);
    font-family: inherit;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .combo:focus-within {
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
  .list.short {
    width: 72px;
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
</style>
