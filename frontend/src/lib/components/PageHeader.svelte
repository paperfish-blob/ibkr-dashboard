<script lang="ts">
  /**
   * Page title bar. Pared down from ui-reference's PageHeader (no search, no
   * news ticker, no clock) but keeping its structure: a two-part eyebrow over
   * the title, actions right-aligned, and the negative-margin trick that lets
   * a sticky header run full-bleed out of the page's own padding.
   */
  import type { Snippet } from "svelte";

  interface Props {
    eyebrow?: string;
    title?: string;
    /** In place of the eyebrow and title, e.g. a detail page's breadcrumb
     *  when its body draws its own heading. */
    left?: Snippet;
    /** A quiet line under the title, e.g. a symbol's sector/industry --
     *  identifying detail about the thing the page is showing, not a
     *  second piece of data to scan for separately. */
    subtitle?: Snippet;
    marginBottom?: string;
    sticky?: boolean;
    onRefresh?: () => void;
    refreshing?: boolean;
    right?: Snippet;
    /** Detail-style pages only (e.g. one position) -- an explicit exit back
     *  to wherever the page drills down from, in addition to a breadcrumb.
     *  Also bound to Escape while mounted. */
    onClose?: () => void;
  }
  let {
    eyebrow,
    title,
    left,
    subtitle,
    marginBottom = "24px",
    sticky = false,
    onRefresh,
    refreshing = false,
    right,
    onClose,
  }: Props = $props();

  function handleKeydown(e: KeyboardEvent) {
    // Already handled -- e.g. Escape closing a menu inside the page.
    if (e.defaultPrevented) return;
    if (e.key === "Escape") onClose?.();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="hd" class:sticky style="margin-bottom:{marginBottom}">
  <div class="hd-left">
    {#if left}
      {@render left()}
    {:else}
      <div class="title-stack">
        <div class="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {#if subtitle}<div class="subtitle">{@render subtitle()}</div>{/if}
      </div>
    {/if}
  </div>

  <div class="hd-right">
    {#if right}{@render right()}{/if}
    {#if onRefresh}
      <button
        class="ghost-btn icon"
        onclick={onRefresh}
        disabled={refreshing}
        title="Refetch from IBKR, bypassing the cache"
        aria-label="Refresh"
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          class:spin={refreshing}
        >
          <path d="M14 8A6 6 0 1 1 12.2 3.7M14 2v4h-4" />
        </svg>
      </button>
    {/if}
    {#if onClose}
      <div class="sep"></div>
      <button
        class="ghost-btn icon close"
        onclick={onClose}
        title="Close (Esc)"
        aria-label="Close"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    {/if}
  </div>
</div>

<style>
  .hd {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 16px;

    /* Break out of .page padding so the sticky bar spans the full width. */
    margin-top: calc(-1 * var(--page-py));
    margin-left: calc(-1 * var(--page-px));
    margin-right: calc(-1 * var(--page-px));
    padding: var(--page-py) var(--page-px);
  }

  .hd.sticky {
    position: sticky;
    top: 0;
    z-index: 50;
    background: var(--surface);
    border-bottom: 1px solid var(--border-05);
  }

  .hd-left {
    display: flex;
    align-items: center;
    gap: 16px;
    flex: 1;
    min-width: 0;
  }
  .title-stack {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .hd-right {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .eyebrow {
    font-size: var(--text-xs);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-55);
  }

  h1 {
    margin: 4px 0 0 0;
    font-size: var(--text-2xl);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.01em;
  }

  .subtitle {
    font-size: var(--text-xs);
    color: var(--text);
  }

  /* The house ghost button, repeated verbatim from ui-reference. */
  .ghost-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 9px;
    border: 1px solid var(--border-05);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--dim-55);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    cursor: pointer;
    transition:
      border-color 0.15s,
      color 0.15s,
      background 0.15s;
  }
  .ghost-btn svg {
    width: 14px;
    height: 14px;
  }
  .ghost-btn:hover:not(:disabled) {
    border-color: var(--border);
    color: var(--text);
    background: var(--surface-06);
  }
  .ghost-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ghost-btn.close:hover {
    border-color: rgba(239, 68, 68, 0.35);
    color: var(--dn);
    background: rgba(239, 68, 68, 0.06);
  }

  .sep {
    width: 1px;
    height: 20px;
    background: var(--border-05);
    margin: 0 2px;
  }

  .spin {
    animation: hd-spin 0.8s linear infinite;
  }
  @keyframes hd-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }

  @media (max-width: 620px) {
    .hd {
      flex-direction: column;
      align-items: flex-start;
      gap: 12px;
    }
    .hd-right {
      justify-content: flex-start;
    }
  }
</style>
