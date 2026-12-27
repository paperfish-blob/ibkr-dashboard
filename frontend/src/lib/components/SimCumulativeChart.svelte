<script lang="ts">
  /**
   * Positions Simulate's running total: actual and simulated realized P&L,
   * one point per day of the page's Group by. Built like CumulativeChart:
   * Chart.js loaded in onMount, colours from the CSS custom properties, the
   * chart rebuilt on every change.
   */
  import { onMount, onDestroy } from "svelte";
  import type { Chart as ChartType } from "chart.js";
  import { fmtDay, fmtMoney } from "$lib/format";
  import type { CumPoint } from "$lib/simulate";

  interface Props {
    series: CumPoint[];
    currency?: string;
    /** "by entry date" / "by exit date". */
    by: string;
    height?: number;
  }
  let { series, currency = "USD", by, height = 260 }: Props = $props();

  function cssVar(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  const rgba = (varName: string, alpha: number) => `rgba(${cssVar(varName)}, ${alpha})`;

  let canvas = $state<HTMLCanvasElement | null>(null);
  let chart: ChartType | null = null;
  let ChartCtor: typeof ChartType | null = null;
  let chartReady = $state(false);

  function buildChart() {
    if (!canvas || !ChartCtor || series.length === 0) return;
    chart?.destroy();
    chart = new ChartCtor(canvas, {
      type: "line",
      data: {
        labels: series.map((p) => fmtDay(p.day)),
        datasets: [
          {
            label: "Actual",
            data: series.map((p) => p.actual),
            borderColor: rgba("--ink-rgb", 0.35),
            borderWidth: 1.5,
            tension: 0.2,
            pointRadius: 0,
            pointHoverRadius: 3,
          },
          {
            label: "Simulated",
            data: series.map((p) => p.sim),
            borderColor: cssVar("--accent"),
            borderWidth: 2.2,
            tension: 0.2,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 6, right: 4, bottom: 0, left: 0 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: cssVar("--surface"),
            titleColor: rgba("--ink-rgb", 0.5),
            bodyColor: cssVar("--ink"),
            borderColor: rgba("--ink-rgb", 0.12),
            borderWidth: 1,
            padding: 10,
            cornerRadius: 6,
            callbacks: {
              label: (c: { dataset: { label?: string }; parsed: { y: number } }) =>
                `${c.dataset.label}: ${fmtMoney(c.parsed.y, currency)}`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: "transparent" },
            ticks: { font: { size: 9 }, color: rgba("--ink-rgb", 0.4), maxTicksLimit: 10, autoSkip: true },
          },
          y: {
            position: "right",
            grid: { color: rgba("--ink-rgb", 0.06) },
            border: { color: "transparent" },
            ticks: {
              font: { size: 9 },
              color: rgba("--ink-rgb", 0.4),
              maxTicksLimit: 6,
              callback: (v: string | number) => new Intl.NumberFormat("en-US", { notation: "compact" }).format(Number(v)),
            },
          },
        },
      },
    } as never);
  }

  $effect(() => {
    // Read here so a change rebuilds; buildChart reads them untracked.
    void series;
    void currency;
    if (chartReady) buildChart();
  });

  onMount(async () => {
    const { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip } = await import("chart.js");
    Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip);
    ChartCtor = Chart;
    chartReady = true;
  });

  onDestroy(() => chart?.destroy());
</script>

<div class="panel">
  <div class="hd">
    <div class="hd-left">
      <div class="eyebrow">Running total</div>
      <div class="title">Cumulative realized P&amp;L <span class="by">{by}</span></div>
    </div>
    <div class="legend">
      <span><i class="actual"></i>Actual</span>
      <span><i class="sim"></i>Simulated</span>
    </div>
  </div>
  <div class="body">
    {#if series.length === 0}
      <div class="empty">Nothing realized in this period.</div>
    {:else}
      <div class="chart-box" style="height:{height}px"><canvas bind:this={canvas}></canvas></div>
    {/if}
  </div>
</div>

<style>
  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .hd {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px 22px;
    border-bottom: 1px solid var(--border-05);
  }
  .hd-left {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .eyebrow {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .title {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.01em;
    color: var(--text);
  }
  .by {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--dim-55);
  }
  .legend {
    display: flex;
    gap: 14px;
    font-size: var(--text-xs);
    color: var(--dim-70);
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .legend i {
    width: 16px;
    height: 2px;
    border-radius: 1px;
  }
  .legend i.actual {
    background: rgba(var(--ink-rgb), 0.35);
  }
  .legend i.sim {
    height: 3px;
    background: var(--accent);
  }
  .body {
    padding: 14px 18px 18px;
  }
  .chart-box {
    position: relative;
  }
  .empty {
    color: var(--dim-55);
    text-align: center;
    padding: 40px 0;
    font-size: var(--text-sm);
  }
</style>
