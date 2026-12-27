<script lang="ts">
  import "../app.css";
  import { page } from "$app/stores";
  import CommandPalette from "$lib/components/CommandPalette.svelte";

  let { children } = $props();

  // Every filterable page resets to a clean default on the way in from
  // this nav, rather than carrying over whatever was last left set --
  // `reset=1` is each page's own signal to do that (see its +page.svelte).
  const nav = [
    { href: "/?reset=1", path: "/", label: "Transactions Overview" },
    { href: "/transactions?reset=1", path: "/transactions", label: "Transactions" },
    { href: "/positions/overview?reset=1", path: "/positions/overview", label: "Positions Overview" },
    { href: "/positions?filter=closed&groupBy=entry&reset=1", path: "/positions", label: "Positions" },
    { href: "/positions/open?reset=1", path: "/positions/open", label: "Open Positions" },
    { href: "/positions/journal", path: "/positions/journal", label: "Positions Journal" },
    { href: "/positions/stats?reset=1", path: "/positions/stats", label: "Positions Stats" },
    // No reset: the rules are the page's work, kept until changed.
    { href: "/positions/simulate", path: "/positions/simulate", label: "Positions Simulate" },
    { href: "/history", path: "/history", label: "History" },
  ];

  const current = $derived($page.url.pathname);
</script>

<div class="shell">
  <header class="header">
    <a href="/" class="brand">IBKR&nbsp;·&nbsp;Realized P&amp;L</a>
    <nav class="nav">
      {#each nav as item (item.href)}
        <a href={item.href} class:active={current === item.path}>
          <span class="nav-link">
            {#if item.path === "/"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 12l4-5 3 3 5-6" />
                <path d="M2 14h12" />
              </svg>
            {:else if item.path === "/transactions"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 4h12M2 8h12M2 12h8" />
              </svg>
            {:else if item.path === "/positions"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 3v10h10" />
                <path d="M5.5 10.5l2.5-3 2 2 2.5-3.5" />
              </svg>
            {:else if item.path === "/positions/overview"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 3v10h10" />
                <circle cx="6" cy="10" r="1.3" />
                <circle cx="11" cy="6" r="1.3" />
              </svg>
            {:else if item.path === "/positions/open"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 6.5h12v6.5H2z" />
                <path d="M6 6.5V4.8A1.3 1.3 0 0 1 7.3 3.5h1.4A1.3 1.3 0 0 1 10 4.8v1.7" />
              </svg>
            {:else if item.path === "/positions/journal"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4.5 2.5h7.5v11H4.5a1.5 1.5 0 0 1-1.5-1.5V4a1.5 1.5 0 0 1 1.5-1.5z" />
                <path d="M6 6h4M6 8.5h4" />
              </svg>
            {:else if item.path === "/positions/simulate"}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
                <circle cx="6" cy="4.5" r="1.4" fill="var(--surface)" />
                <circle cx="10.5" cy="8" r="1.4" fill="var(--surface)" />
                <circle cx="5" cy="11.5" r="1.4" fill="var(--surface)" />
              </svg>
            {:else}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M8 2c3.3 0 6 1 6 2.2S11.3 6.5 8 6.5 2 5.4 2 4.2 4.7 2 8 2z" />
                <path d="M2 4.2v7.6C2 13 4.7 14 8 14s6-1 6-2.2V4.2M2 8c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2" />
              </svg>
            {/if}
            {item.label}
          </span>
        </a>
      {/each}
    </nav>
  </header>

  <main class="main">
    {@render children()}
  </main>
</div>

<CommandPalette />

<style>
  .shell {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 24px;
    border-bottom: 1px solid var(--border-05);
    background: var(--surface);
    flex-wrap: wrap;
  }

  .brand {
    font-family: var(--font-sans);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.02em;
    color: var(--text);
    text-decoration: none;
  }
  .brand:hover {
    color: var(--text);
    text-decoration: none;
  }

  .nav {
    display: flex;
    gap: 16px;
    font-size: var(--text-md);
  }
  .nav :global(a) {
    color: var(--dim-55);
  }
  .nav :global(a:hover) {
    color: var(--text);
    text-decoration: none;
  }
  .nav :global(a.active) {
    color: var(--text);
    font-weight: var(--weight-semibold);
  }
  .nav :global(.nav-link) {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .nav :global(.nav-link svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }

  .main {
    flex: 1;
    width: 100%;
  }
</style>
