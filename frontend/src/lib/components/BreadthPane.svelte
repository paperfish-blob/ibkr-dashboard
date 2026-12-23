<script lang="ts">
  /**
   * "% of US stocks above their N-day SMA" strip under a price chart,
   * ported from trading-dashboard's BreadthPane (same look and numbers; the
   * data comes from this app's own /api/breadth/history).
   *
   * A second chart rather than another series on the price chart:
   * lightweight-charts v4 has no panes. The two stay in step by
   * construction -- every series is built on the PRICE chart's own bar
   * times (whitespace where there's no reading), so a shared logical range
   * is also a shared time range, and the crosshair hops between them by bar
   * time. Follow-only: pan and zoom happen on the price chart.
   */
  import { onDestroy } from "svelte";
  import {
    createChart,
    CrosshairMode,
    LineStyle,
    type IChartApi,
    type ISeriesApi,
    type LogicalRange,
    type Time,
  } from "lightweight-charts";
  import type { BreadthPoint } from "$lib/api";
  import { loadBreadth } from "$lib/breadth";
  import { breadthProfile } from "$lib/breadthZones";
  import { fmtDayYear } from "$lib/format";

  interface Props {
    chart: IChartApi;
    candles: ISeriesApi<"Candlestick">;
    /** The price chart's bars -- the time grid this strip is drawn on. */
    bars: { time: string; close: number }[];
    ma?: number;
    /** Plot height, not counting the date axis. */
    height?: number;
    /** Draw the date axis under this strip -- for the bottom one, when the
     *  price chart above hides its own. */
    showTimeAxis?: boolean;
    /** Price-axis width shared with the price chart, so both plot areas are
     *  the same width and a bar sits at the same x in each. */
    axisWidth?: number;
    /** The user is hovering this strip: the bar's date, or null on leave --
     *  lets the price chart's own owner relay it to sibling charts, since a
     *  crosshair set from code doesn't fire the price chart's move event. */
    onHover?: (date: string | null) => void;
    /** Registers this strip's crosshair placer, so a crosshair the price
     *  chart was given from code (a sibling chart's hover) reaches it too.
     *  Returns the unregister. */
    register?: (show: (date: string | null) => void) => () => void;
  }
  let { chart, candles, bars, ma = 50, height = 96, showTimeAxis = false, axisWidth = 56, onHover, register }: Props =
    $props();

  const AXIS_H = 26;
  const NONE = "rgba(0,0,0,0)";
  const profile = $derived(breadthProfile(ma));
  const chartHeight = $derived(height + (showTimeAxis ? AXIS_H : 0));

  interface Reading extends BreadthPoint {
    /** Change vs 5 readings (sessions) ago, in points. */
    d5: number | null;
  }

  let container: HTMLDivElement | undefined = $state();
  let points = $state<BreadthPoint[] | null>(null);
  let error = $state("");
  let hover = $state<Reading | null>(null);

  $effect(() => {
    const want = ma;
    points = null;
    error = "";
    loadBreadth(want).then(
      (r) => {
        if (want !== ma) return;
        points = r.points;
        if (!r.ok) error = r.error || "unavailable";
      },
      () => {
        if (want === ma) error = "unavailable";
      },
    );
  });

  const byDate = $derived.by(() => {
    const pts = points ?? [];
    const m = new Map<string, Reading>();
    pts.forEach((p, i) => m.set(p.date, { ...p, d5: i >= 5 ? p.pct - pts[i - 5].pct : null }));
    return m;
  });
  // Last reading on a plotted bar, so the label agrees with the line's end.
  const latest = $derived.by(() => {
    for (let i = bars.length - 1; i >= 0; i--) {
      const r = byDate.get(bars[i].time);
      if (r) return r;
    }
    return null;
  });
  // The close data is refreshed by another project and can trail the
  // chart's own bars -- say so rather than imply the line is current.
  const stale = $derived(latest !== null && bars.length > 0 && latest.date !== bars[bars.length - 1].time);
  const shown = $derived(hover ?? latest);

  function key(t: Time): string {
    if (typeof t === "string") return t;
    if (typeof t === "number") return new Date(t * 1000).toISOString().slice(0, 10);
    return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
  }

  $effect(() => {
    if (!container || !points?.length) return;
    const readings = byDate;
    const p = profile;

    const sub = createChart(container, {
      width: container.clientWidth,
      height: chartHeight,
      layout: {
        background: { color: "#ffffff" },
        textColor: "rgba(12,13,16,0.55)",
        fontFamily: '"Inter Tight", "Inter", system-ui, sans-serif',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: "rgba(12,13,16,0.05)" }, horzLines: { visible: false } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "rgba(12,13,16,0.1)", minimumWidth: axisWidth },
      // The price chart owns the range, so resizing this strip must not shift it.
      timeScale: {
        visible: showTimeAxis,
        timeVisible: false,
        borderColor: "rgba(12,13,16,0.1)",
        lockVisibleTimeRangeOnResize: true,
      },
      handleScroll: false,
      handleScale: false,
    });

    const time = (b: { time: string }) => b.time as unknown as Time;
    // Fixed 0-100 on every series sharing the scale, so a level sits at the
    // same height whatever's on screen.
    const fixedRange = () => ({ priceRange: { minValue: p.min, maxValue: p.max } });
    // Tick labels and the crosshair tag format with the first series on the
    // scale, so every series carries this -- else the axis shows decimals.
    const whole = { type: "custom" as const, formatter: (v: number) => v.toFixed(0), minMove: 1 };
    sub.priceScale("right").applyOptions({ scaleMargins: { top: 0.1, bottom: 0.06 } });

    // Background wash, first so it paints behind everything: a constant
    // histogram on its own zero-margin scale fills the pane height.
    const wash = sub.addHistogramSeries({ priceScaleId: "wash", priceLineVisible: false, lastValueVisible: false });
    sub.priceScale("wash").applyOptions({ scaleMargins: { top: 0, bottom: 0 } });
    wash.setData(
      bars.map((b) => {
        const v = readings.get(b.time)?.pct;
        const color =
          v === undefined ? NONE : v >= p.washHigh ? "rgba(255,235,59,0.4)" : v <= p.washLow ? "rgba(10,250,18,0.2)" : NONE;
        return { time: time(b), value: 1, color };
      }),
    );

    // Fill anchored on 50: tinted above, grey below. Its own line is hidden.
    const fill = sub.addBaselineSeries({
      baseValue: { type: "price", price: 50 },
      topLineColor: NONE,
      bottomLineColor: NONE,
      topFillColor1: p.fillUp,
      topFillColor2: p.fillUp,
      bottomFillColor1: "rgba(100,110,130,0.14)",
      bottomFillColor2: "rgba(100,110,130,0.14)",
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      autoscaleInfoProvider: fixedRange,
      priceFormat: whole,
    });
    fill.setData(
      bars.map((b) => {
        const v = readings.get(b.time)?.pct;
        return v === undefined ? { time: time(b) } : { time: time(b), value: v };
      }),
    );

    // The reading, each segment coloured by the zone it ends in.
    const series = sub.addLineSeries({
      color: p.zone(50),
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerRadius: 3,
      autoscaleInfoProvider: fixedRange,
      priceFormat: whole,
    });
    series.setData(
      bars.map((b) => {
        const v = readings.get(b.time)?.pct;
        return v === undefined ? { time: time(b) } : { time: time(b), value: v, color: p.zone(v) };
      }),
    );

    for (const r of p.lines) {
      series.createPriceLine({
        price: r.price,
        color: r.color,
        lineWidth: r.width,
        lineStyle: r.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
        // Muted tag with coloured text -- a solid fill would shout over the
        // live crosshair and last-value tags.
        axisLabelColor: "#eceef2",
        axisLabelTextColor: r.color,
        title: "",
      });
    }

    // Time range: the price chart drives this one.
    const follow = (r: LogicalRange | null) => {
      if (r) sub.timeScale().setVisibleLogicalRange(r);
    };
    follow(chart.timeScale().getVisibleLogicalRange());
    chart.timeScale().subscribeVisibleLogicalRangeChange(follow);

    // Crosshair, both ways. setCrosshairPosition can fire the other chart's
    // handler, so `linking` stops the two bouncing a position back and forth.
    const closeByTime = new Map(bars.map((b) => [b.time, b.close]));
    let linking = false;
    const place = (k: string | null) => {
      const r = k ? readings.get(k) : undefined;
      hover = r ?? null;
      if (r && k) sub.setCrosshairPosition(r.pct, k as unknown as Time, series);
      else sub.clearCrosshairPosition();
    };
    const guarded = (fn: () => void) => {
      if (linking) return;
      linking = true;
      try {
        fn();
      } finally {
        linking = false;
      }
    };
    const priceMoved = (param: { time?: Time }) => guarded(() => place(param.time ? key(param.time) : null));
    const subMoved = (param: { time?: Time }) =>
      guarded(() => {
        const k = param.time ? key(param.time) : null;
        hover = k ? (readings.get(k) ?? null) : null;
        const close = k ? closeByTime.get(k) : undefined;
        if (k && close !== undefined) chart.setCrosshairPosition(close, k as unknown as Time, candles);
        else chart.clearCrosshairPosition();
        onHover?.(k);
      });
    chart.subscribeCrosshairMove(priceMoved);
    sub.subscribeCrosshairMove(subMoved);
    const unregister = register?.((k) => guarded(() => place(k)));

    const ro = new ResizeObserver(() => sub.applyOptions({ width: container!.clientWidth }));
    ro.observe(container);

    return () => {
      ro.disconnect();
      unregister?.();
      // The price chart can already be gone (rebuilt or unmounted), and
      // unsubscribing from a removed chart throws.
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(follow);
        chart.unsubscribeCrosshairMove(priceMoved);
      } catch {
        /* price chart already disposed */
      }
      sub.remove();
    };
  });

  onDestroy(() => {
    hover = null;
  });
</script>

<div class="pane" style="height:{chartHeight}px">
  <div class="label">
    <span class="code" style="color:{shown ? profile.zone(shown.pct) : 'rgba(12,13,16,0.55)'}">ABV/{ma}</span>
    {#if shown}
      <span class="val">{shown.pct.toFixed(1)}%</span>
      {#if shown.d5 !== null}
        <span class="delta" class:up={shown.d5 >= 0} class:dn={shown.d5 < 0}>
          {shown.d5 >= 0 ? "▲" : "▼"}
          {Math.abs(shown.d5).toFixed(1)} 5d
        </span>
      {/if}
      {#if hover}
        <span class="date">· {fmtDayYear(hover.date)}</span>
      {:else if stale}
        <span class="date">· as of {fmtDayYear(shown.date)}</span>
      {/if}
    {:else if error}
      <span class="sub" title={error}>Breadth data unavailable</span>
    {:else if points === null}
      <span class="sub">loading…</span>
    {:else}
      <span class="sub">no readings for this window</span>
    {/if}
  </div>
  <div bind:this={container} class="strip"></div>
</div>

<style>
  .pane {
    position: relative;
    border-top: 1px solid rgba(12, 13, 16, 0.08);
  }
  .strip {
    width: 100%;
    height: 100%;
  }
  .label {
    position: absolute;
    top: 4px;
    left: 10px;
    z-index: 2;
    display: flex;
    align-items: baseline;
    gap: 8px;
    pointer-events: none;
    font-size: var(--text-2xs);
  }
  .code {
    font-weight: var(--weight-semibold);
    letter-spacing: 0.04em;
  }
  .val {
    color: var(--ink);
    font-weight: var(--weight-semibold);
  }
  .sub {
    color: rgba(12, 13, 16, 0.55);
  }
  .delta {
    font-weight: var(--weight-semibold);
  }
  .delta.up {
    color: #16a34a;
  }
  .delta.dn {
    color: #dc2626;
  }
  .date {
    color: rgba(12, 13, 16, 0.45);
  }
</style>
