<script lang="ts">
  /**
   * The Positions Journal page's side drawer: a titled frame with a close
   * button, and the form styles its editors (JournalTagEditor,
   * JournalGroupEditor) share -- labels, inputs, buttons, notes -- so each
   * editor holds only its own fields. Enter in an input calls onSubmit.
   */
  import type { Snippet } from "svelte";

  interface Props {
    title: string;
    onClose: () => void;
    onSubmit: () => void;
    children: Snippet;
  }
  let { title, onClose, onSubmit, children }: Props = $props();

  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      onSubmit();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside class="drawer" aria-label={title} onkeydown={onKey}>
  <div class="dhead">
    <b>{title}</b>
    <button type="button" class="x" onclick={onClose} aria-label="Close">✕</button>
  </div>
  {@render children()}
</aside>

<style>
  .drawer {
    width: 300px;
    flex: none;
    position: sticky;
    top: 84px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 12px 14px 14px;
    border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
    border-radius: var(--radius-lg);
    box-shadow: 0 0 0 4px var(--accent-bg);
    background: var(--surface);
    font-size: var(--text-sm);
  }
  .dhead {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: var(--text-md);
    margin-bottom: 2px;
  }
  .x {
    border: none;
    background: none;
    color: var(--dim-55);
    cursor: pointer;
    font-size: var(--text-sm);
  }
  .drawer :global(label),
  .drawer :global(.lbl) {
    margin-top: 6px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .drawer :global(.opt) {
    text-transform: none;
    letter-spacing: 0;
    font-weight: var(--weight-medium);
  }
  .drawer :global(.inp) {
    font: inherit;
    font-size: var(--text-sm);
    padding: 6px 8px;
    border: 1px solid var(--border-12);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    outline: none;
    min-width: 0;
  }
  .drawer :global(.inp:focus) {
    border-color: var(--accent);
  }
  .drawer :global(.grow) {
    flex: 1;
  }
  .drawer :global(.row) {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }
  .drawer :global(.row.end) {
    justify-content: flex-end;
  }
  .drawer :global(.sp) {
    flex: 1;
  }
  .drawer :global(.btn) {
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    padding: 6px 12px;
    border-radius: 6px;
    border: 1px solid var(--ink);
    background: var(--ink);
    color: var(--on-ink);
    cursor: pointer;
    white-space: nowrap;
  }
  .drawer :global(.btn.ghost) {
    background: var(--surface);
    color: var(--ink);
    border-color: var(--border-12);
  }
  .drawer :global(.btn.sq) {
    padding: 5px 9px;
  }
  .drawer :global(.btn.danger) {
    background: var(--surface);
    color: var(--dn);
    border-color: color-mix(in srgb, var(--dn) 40%, transparent);
  }
  .drawer :global(.btn:disabled) {
    opacity: 0.4;
    cursor: default;
  }
  .drawer :global(.sep) {
    height: 1px;
    background: var(--border-05);
    margin: 10px 0 2px;
  }
  .drawer :global(.note) {
    font-size: var(--text-2xs);
    color: var(--dim-55);
    line-height: 1.45;
  }
  .drawer :global(.note.inline) {
    flex: 1;
  }
  .drawer :global(.err) {
    margin-top: 6px;
    font-size: var(--text-xs);
    color: var(--dn);
  }
</style>
