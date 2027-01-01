<script lang="ts" module>
  /** A visible window as the bars at its two edges ("YYYY-MM-DD") plus how
   *  far past each one it runs, in bars -- fractional, and beyond the data
   *  when the chart is panned into the empty space past either end. A
   *  sibling maps the dates onto its own bars and adds the offsets, so both
   *  show the same number of bars rather than squeezing a date range. */
  export interface VisibleRangeReport {
    from: string;
    to: string;
    fromOffset: number;
    toOffset: number;
  }
</script>

<script lang="ts">
  /**
   * Daily candlestick chart with the same indicator set as ui-reference's
   * TickerChart: EMA9/EMA20/MA50/MA200 lines, an Absolute Price Strength
   * band, and climax/parabolic markers. Trimmed from the original -- no
   * TradingView iframe fallback (this app never had one). Cross-chart
   * crosshair/pan sync (onCrosshairMove/syncCrosshairTime,
   * onVisibleRangeChange/syncVisibleRange below) was added for the position
   * detail page, which stacks an index chart above the position's own.
   */
  import { onDestroy, untrack } from "svelte";
  import {
    createChart,
    isBusinessDay,
    LineStyle,
    type IChartApi,
    type IPriceLine,
    type ISeriesApi,
    type MouseEventParams,
    type SeriesMarker,
    type Time,
    CrosshairMode,
  } from "lightweight-charts";
  import type { OHLCVBar } from "$lib/api";
  import BreadthPane from "./BreadthPane.svelte";
  import {
    calcEMA,
    calcSMA,
    absolutePriceStrength,
    APS_COLORS,
    PARABOLIC_COLORS,
  } from "$lib/indicators";
  import { fmtShortDate } from "$lib/format";
  import { EXTENDED_STEPS, climaxRule, extendedAbout, extendedMarks, fmtMultiple, readingText } from "$lib/extended";
  import { chartBackground, fmtMove, type BackgroundZone, type ChartBackgroundChoice } from "$lib/chartBackgrounds";

  /** A buy to draw as a short dashed line at its own price. */
  interface EntrySegment {
    /** "YYYY-MM-DD" of the fill; the line runs entryHalfBars bars either side. */
    date: string;
    price: number;
    /** Short tag for the axis label, e.g. "E1". */
    tag: string;
    /** Full label written on the line, e.g. "E1 $62.50". */
    text: string;
    color: string;
  }

  interface TradeMarker {
    time: string;
    label: string;
    color: string;
    shape?: "arrowUp" | "arrowDown";
    position?: "aboveBar" | "belowBar";
  }

  interface Props {
    history: OHLCVBar[];
    height?: number;
    visibleMonths?: number;
    /** Entry/exit fills to annotate on the chart. */
    tradeMarkers?: TradeMarker[];
    /** Initial visible window, e.g. the trade's own entry-to-exit span with
     *  some padding -- takes priority over visibleMonths/fitContent. */
    focusRange?: { from: string; to: string };
    /** A single fill to call out with a horizontal price line, e.g. the
     *  transaction row the user just clicked. */
    selectedMarker?: { price: number; label: string; color: string } | null;
    /** "YYYY-MM-DD" -- zooms to a window centered on this date (e.g. the
     *  same transaction row selectedMarker calls out), so an old fill on a
     *  trade with a wide default view isn't a sliver at the chart's edge.
     *  Reverts to the default view once cleared. */
    focusDate?: string | null;
    /** "YYYY-MM-DD" window to shade behind the candles and label, e.g. the
     *  Positions page's own date filter, so it's clear which part of the
     *  chart the page is currently looking at. Clamped to the bars that
     *  actually exist; unset draws nothing. */
    bandRange?: { from: string; to: string } | null;
    /** The pill drawn on bandRange's shaded window; null draws none. */
    bandLabel?: string | null;
    /** Draw bandRange over the candles as a multiply tint. Without it the
     *  band sits under the chart's own opaque canvases and doesn't show. */
    bandOnTop?: boolean;
    /** A fixed reference price drawn as a dashed line with its own axis
     *  label, e.g. a position's average entry price. Unlike selectedMarker
     *  it isn't tied to a clicked row, so the two can show at once. */
    referenceLine?: { price: number; label: string; color: string } | null;
    /** "YYYY-MM" -- dims every bar outside this calendar month, e.g. synced
     *  from a hovered month in a P&L chart elsewhere on the page. */
    highlightMonth?: string | null;
    /** What to paint behind the candles, one colour per day
     *  (lib/chartBackgrounds), e.g. the Index MA Trend; "none" paints
     *  nothing. The legend then gets a chip that opens its key, and
     *  hovering a day names its colour. */
    background?: ChartBackgroundChoice;
    /** The same prices as daily bars, when `history` is weekly: a daily
     *  background (Market Phases) is worked out on these. */
    dailyHistory?: OHLCVBar[];
    /** Absolute Price Strength columns along the bottom of the pane. */
    apsPane?: boolean;
    /** Climax ("C") and parabolic tier markers above the bars. The legend
     *  then gets an Extended chip that opens their key, and hovering a day
     *  says how stretched it was. */
    extendedAlerts?: boolean;
    /** Hide the bottom date axis -- for a chart stacked directly above
     *  another that shares its exact range (e.g. the position detail
     *  page's index chart above its daily chart), so the dates aren't
     *  printed twice. */
    showTimeAxis?: boolean;
    /** Fired with the hovered bar's "YYYY-MM-DD" date (or null once the
     *  cursor leaves the chart) -- lets a sibling chart mirror the same
     *  crosshair position. Returns the sequence number the caller stamped
     *  this report with, so this chart can remember it as its own
     *  high-water mark (see syncCrosshairTime below). */
    onCrosshairMove?: (date: string | null) => number;
    /** Drives this chart's crosshair from a sibling's own onCrosshairMove.
     *  Ignored while `seq` is at or behind the highest this chart has
     *  already reported or applied, so a slow round trip of the chart's
     *  own last move can never come back and re-fight a newer one, and the
     *  chart the user is actually hovering never fights its own cursor; a
     *  date with no bar here (the two symbols' trading calendars don't
     *  quite line up) just clears rather than guessing. */
    syncCrosshairTime?: { time: string | null; seq: number } | null;
    /** Fired whenever this chart's visible window changes (pan, zoom, or
     *  the initial default view), as {from, to} "YYYY-MM-DD" -- lets a
     *  sibling chart mirror the same horizontal range. Returns the sequence
     *  number stamped on this report, same reasoning as onCrosshairMove. */
    onVisibleRangeChange?: (range: VisibleRangeReport | null) => number;
    /** Drives this chart's visible range from a sibling's own
     *  onVisibleRangeChange, the same sequence-ordered echo-suppression as
     *  syncCrosshairTime. */
    syncVisibleRange?: (VisibleRangeReport & { seq: number }) | null;
    /** Market-breadth strips to stack under the chart, by SMA window, e.g.
     *  [50, 200] for ABV/50 then ABV/200. They follow this chart's pan, zoom
     *  and crosshair; with any shown, the date axis moves under the last
     *  strip (when showTimeAxis is on). */
    breadth?: number[];
    /** Plot height of each breadth strip, not counting a date axis. */
    breadthHeight?: number;
    /** Each buy as a short dashed line at its own price, a few bars either
     *  side of its date -- instead of one line across the whole chart. */
    entrySegments?: EntrySegment[];
    /** Where those lines' prices show: written on the end of each line, or
     *  as tags on the price axis. */
    entryLabels?: "line" | "axis";
    /** How many bars (trading days) each entry line runs either side of
     *  its buy. */
    entryHalfBars?: number;
  }
  let {
    history,
    height = 280,
    visibleMonths,
    tradeMarkers,
    focusRange,
    selectedMarker,
    focusDate = null,
    highlightMonth,
    bandRange = null,
    bandLabel = "Filtered range",
    bandOnTop = false,
    referenceLine = null,
    background = "none",
    dailyHistory,
    apsPane = true,
    extendedAlerts = true,
    showTimeAxis = true,
    onCrosshairMove,
    syncCrosshairTime = null,
    onVisibleRangeChange,
    syncVisibleRange = null,
    breadth = [],
    breadthHeight = 96,
    entrySegments = [],
    entryLabels = "line",
    entryHalfBars = 5,
  }: Props = $props();

  // By value, so a fresh but equal array from the parent isn't a rebuild.
  const breadthKey = $derived(breadth.join(","));
  const hasBreadth = $derived(breadthKey !== "");
  // With strips under it, this chart's own date axis would sit between the
  // candles and the strips, so the bottom strip draws it instead.
  const ownTimeAxis = $derived(showTimeAxis && !hasBreadth);
  // Breadth strips line up bar-for-bar only when both plot areas are the
  // same width, so they share one fixed price-axis width.
  const BREADTH_AXIS_WIDTH = 56;

  // Time values read back from the chart (crosshair moves, visible-range
  // changes) come as whatever representation the library normalized the
  // fed-in date strings to -- typically BusinessDay objects, not the
  // original strings -- so every read path goes through this to get back
  // to a plain "YYYY-MM-DD" comparable with history[].time and with what
  // a sibling chart reports.
  function timeToIso(t: Time): string {
    if (typeof t === "string") return t;
    if (isBusinessDay(t)) return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
    return new Date(t * 1000).toISOString().slice(0, 10);
  }

  // The Extended marks (lib/extended), or null when they're off.
  const ext = $derived(extendedAlerts && history?.length ? extendedMarks(history) : null);
  let extOpen = $state(false);

  // The background (lib/chartBackgrounds), worked out when the chart
  // builds. Per chart bar: its zone and, for a background made of
  // stretches (Market Phases), which stretch it's in and which day of it.
  interface SpanDay {
    zone: BackgroundZone;
    /** Day of the stretch (1 = its first) and its length, in days. */
    day: number;
    days: number;
    /** % from the close before the stretch began to this day's. */
    move: number;
    from: string;
    /** Still running: it reaches the last day loaded. */
    open: boolean;
  }
  interface DayPaint {
    zone: BackgroundZone | null;
    span: SpanDay | null;
  }
  const bg = $derived(chartBackground(background));
  let paintByTime = new Map<string, DayPaint>();
  /** The stretches long enough to be named: their first and last chart bar. */
  let spanNames: { key: string; first: number; last: number; zone: BackgroundZone; text: string }[] = [];
  let phaseLabels = $state<{ key: string; x: number; zone: BackgroundZone; text: string }[]>([]);
  /** The stretch running today, for the chip and the key. */
  let bgNow = $state.raw<SpanDay | null>(null);
  let keyCounts = $state.raw<Map<string, number> | null>(null);
  let keyNoun = $state("day");
  let hoverTime = $state<string | null>(null);
  let keyOpen = $state(false);
  const hoverPaint = $derived.by(() => {
    if (!bg || hoverTime === null) return null;
    const bar = history.find((b) => b.time === hoverTime);
    if (!bar) return null;
    return { bar, ...(paintByTime.get(hoverTime) ?? { zone: null, span: null }) };
  });
  $effect(() => {
    if (!bg) keyOpen = false;
    if (!ext) extOpen = false;
  });
  // The hovered day's Extended reading. Over a background, which has a line
  // of its own, only a day with a mark gets this second one.
  const hoverExt = $derived.by(() => {
    const d = hoverTime === null ? null : (ext?.byTime.get(hoverTime) ?? null);
    return d && (!bg || d.step || d.climax) ? d : null;
  });
  // The legend wraps to more rows in a narrow panel; what opens under it
  // starts below its last one.
  let legendH = $state(18);
  const underLegend = $derived(Math.max(26, legendH + 8));
  const noZoneDays = $derived(keyCounts?.get("") ?? 0);
  // Both keys open in the same place, so one at a time.
  const openKey = () => {
    keyOpen = !keyOpen;
    extOpen = false;
  };
  const openExt = () => {
    extOpen = !extOpen;
    keyOpen = false;
  };
  const fmtHoverDay = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const fmtShortDay = fmtShortDate;

  /** Paints `bg` for `bars`: fills paintByTime, spanNames, bgNow and the
   *  key's counts. A daily background on a weekly chart is worked out on
   *  dailyHistory, and each week takes its last day's (a weekly bar is
   *  dated by its week's last trading day). */
  function paintBackground(bars: OHLCVBar[]) {
    paintByTime = new Map();
    spanNames = [];
    bgNow = null;
    keyCounts = null;
    if (!bg) return;
    const src = bg.daily && dailyHistory?.length ? dailyHistory : bars;
    const weeklyChart = !!dailyHistory?.length && dailyHistory.length > bars.length * 1.5;
    keyNoun = src === bars && weeklyChart ? "week" : "day";
    const painted = bg.paint(src);
    const byKey = new Map(bg.zones.map((z) => [z.key, z]));
    const spanAt = new Array<number>(src.length).fill(-1);
    painted.spans?.forEach((sp, k) => {
      for (let i = sp.from; i <= sp.to; i++) spanAt[i] = k;
    });
    const bySrcTime = new Map<string, DayPaint>();
    const counts = new Map<string, number>();
    src.forEach((b, i) => {
      const key = painted.zones[i];
      const zone = key === undefined ? null : (byKey.get(key) ?? null);
      counts.set(zone?.key ?? "", (counts.get(zone?.key ?? "") ?? 0) + 1);
      let span: SpanDay | null = null;
      const k = spanAt[i];
      if (k >= 0 && zone) {
        const sp = painted.spans![k];
        const base = src[Math.max(0, sp.from - 1)].close;
        span = {
          zone,
          day: i - sp.from + 1,
          days: sp.to - sp.from + 1,
          move: (b.close / base - 1) * 100,
          from: src[sp.from].time,
          open: sp.to === src.length - 1,
        };
      }
      bySrcTime.set(b.time, { zone, span });
    });
    keyCounts = counts;
    for (const b of bars) paintByTime.set(b.time, bySrcTime.get(b.time) ?? { zone: null, span: null });
    const lastSrc = bySrcTime.get(src[src.length - 1].time);
    if (lastSrc?.span?.open) bgNow = lastSrc.span;

    // Names on the chart, for stretches of labelMinBars days or more.
    const minDays = bg.labelMinBars;
    if (!minDays || !painted.spans) return;
    painted.spans.forEach((sp, k) => {
      if (sp.to - sp.from + 1 < minDays) return;
      const zone = byKey.get(sp.zone);
      const fromT = src[sp.from].time;
      const toT = src[sp.to].time;
      const first = bars.findIndex((b) => b.time >= fromT);
      let last = -1;
      for (let j = bars.length - 1; j >= 0; j--) {
        if (bars[j].time <= toT) {
          last = j;
          break;
        }
      }
      if (!zone || first < 0 || last < first) return;
      const move = (src[sp.to].close / src[Math.max(0, sp.from - 1)].close - 1) * 100;
      spanNames.push({ key: `${k}`, first, last, zone, text: `${fmtMove(move)}, ${sp.to - sp.from + 1}d` });
    });
  }

  /** Places the stretch names on what's on screen: centred on each
   *  stretch's visible part, and only where that's wide enough to hold one. */
  const LABEL_MIN_WIDTH = 86;
  function updatePhaseLabels() {
    if (!chart || !spanNames.length) {
      phaseLabels = [];
      return;
    }
    const ts = chart.timeScale();
    const plotW = ts.width() || (container?.clientWidth ?? 0) - chart.priceScale("right").width();
    const out: typeof phaseLabels = [];
    for (const n of spanNames) {
      // Each bar's centre, widened by half a bar either side to its edges.
      const ca = ts.timeToCoordinate(history[n.first].time as unknown as Time);
      const cb = ts.timeToCoordinate(history[n.last].time as unknown as Time);
      if (ca === null || cb === null) continue;
      const half = (ts.options().barSpacing ?? 6) / 2;
      const a = Math.max(0, ca - half);
      const b = Math.min(plotW, cb + half);
      if (b - a < LABEL_MIN_WIDTH) continue;
      out.push({ key: n.key, x: (a + b) / 2, zone: n.zone, text: n.text });
    }
    phaseLabels = out;
  }
  function updateOverlays() {
    updateBand();
    updatePhaseLabels();
  }

  let container: HTMLDivElement | undefined = $state();
  let chart: IChartApi | null = null;
  let candles: ISeriesApi<"Candlestick"> | null = null;
  let spotlight: ISeriesApi<"Histogram"> | null = null;
  // Bumped once the chart (re)builds, so the price-line effect below re-runs
  // and re-attaches after a rebuild, not just when selectedMarker changes.
  // Written from a plain counter, never read-then-incremented in place --
  // `chartVersion++` inside the same effect that sets it would make that
  // effect both read and write its own dependency, looping forever.
  let chartVersionCounter = 0;
  let chartVersion = $state(0);
  let resizeObs: ResizeObserver | null = null;

  let restoreView: (() => void) | null = null;
  // Exposed the same way restoreView is, so the highlightMonth effect below
  // can put the view back once a hover-driven zoom clears -- without also
  // resetting viewMoved/interacted the way restoreView does, since zooming
  // to a highlighted month isn't the user panning the chart themselves.
  let applyDefaultViewRef: (() => void) | null = null;
  let interactAbort: AbortController | null = null;
  let viewMoved = $state(false);

  // The highest sequence number this chart has itself reported or applied
  // via onCrosshairMove/onVisibleRangeChange -- lets the sync-application
  // effects below ignore anything at or behind it, whether that's a sync
  // echoing this chart's own last move or one that's since been
  // superseded by a newer local move made while the echo was still in
  // flight. A last-value comparison isn't enough for this: a fast drag
  // fires many reports before each round trip through the parent
  // completes, so a stale echo of an earlier one can arrive after this
  // chart has already moved on -- comparing order rather than identity is
  // what keeps that stale echo from being reapplied and snapping the
  // chart backward mid-drag.
  let lastCrosshairSeq = 0;
  let lastRangeSeq = 0;

  // Whether the user is moving THIS chart right now (a pointer held on it,
  // or a wheel or release just now). Only then does it report its window to
  // its sibling: a window it was given by that sibling, or by its own
  // default view, isn't echoed back. Echoing it was what made a drag zoom --
  // each chart re-applied the other's slightly different window, and they
  // drifted apart from the one being dragged.
  let pointerHeld = false;
  let drivingUntil = 0;
  const DRIVE_GRACE_MS = 250;
  const isDriving = () => pointerHeld || performance.now() < drivingUntil;

  // Only the hovered month's own candles get recolored, to a deepened
  // version of whichever hue they'd already be -- every other candle gets
  // no color override at all, so it stays exactly the library's normal
  // up/down color whether or not a month is highlighted. The spotlight
  // scrim below is what mutes everything else; the candles outside the
  // selected month don't need their own separate treatment too.
  const MONTH_UP_COLOR = "#00796b";
  const MONTH_DOWN_COLOR = "#c62828";
  function candleData(bars: OHLCVBar[], month: string | null | undefined) {
    return bars.map((b) => {
      const base = { time: b.time as unknown as Time, open: b.open, high: b.high, low: b.low, close: b.close };
      if (!month || !b.time.startsWith(month)) return base;
      const color = b.close >= b.open ? MONTH_UP_COLOR : MONTH_DOWN_COLOR;
      return { ...base, color, wickColor: color, borderColor: color };
    });
  }

  // A hovered month gets a window this many days wider than the month
  // itself on each side, so there's context around it rather than the
  // month's own bars alone filling the whole plot edge to edge.
  const MONTH_ZOOM_PADDING_DAYS = 30;
  function zoomToMonth(monthKey: string) {
    if (!chart) return;
    const [y, m] = monthKey.split("-").map(Number);
    const from = new Date(y, m - 1, 1);
    from.setDate(from.getDate() - MONTH_ZOOM_PADDING_DAYS);
    const to = new Date(y, m, 1); // first of the following month
    to.setDate(to.getDate() + MONTH_ZOOM_PADDING_DAYS);
    chart.timeScale().setVisibleRange({
      from: Math.floor(from.getTime() / 1000) as unknown as Time,
      to: Math.floor(to.getTime() / 1000) as unknown as Time,
    });
  }

  // A selected trade date gets the same treatment as a hovered month above,
  // just centered on one day instead of a whole calendar month -- wider
  // padding than MONTH_ZOOM_PADDING_DAYS since a single day's own candle
  // needs more surrounding context to read as a shape rather than a dot.
  const FOCUS_DATE_PADDING_DAYS = 45;
  function zoomToDate(dateStr: string) {
    if (!chart) return;
    const from = new Date(dateStr);
    from.setDate(from.getDate() - FOCUS_DATE_PADDING_DAYS);
    const to = new Date(dateStr);
    to.setDate(to.getDate() + FOCUS_DATE_PADDING_DAYS);
    chart.timeScale().setVisibleRange({
      from: Math.floor(from.getTime() / 1000) as unknown as Time,
      to: Math.floor(to.getTime() / 1000) as unknown as Time,
    });
  }

  // Shaded window for bandRange, in container pixels -- recomputed on
  // every pan/zoom/resize, since the library only gives coordinates for
  // what's currently on screen.
  let band = $state<{ left: number; width: number } | null>(null);
  function updateBand() {
    if (!chart || !bandRange || !history?.length) {
      band = null;
      return;
    }
    const first = history.find((b) => b.time >= bandRange.from);
    const last = [...history].reverse().find((b) => b.time <= bandRange.to);
    if (!first || !last || first.time > last.time) {
      band = null;
      return;
    }
    const ts = chart.timeScale();
    const x1 = ts.timeToCoordinate(first.time as unknown as Time);
    const x2 = ts.timeToCoordinate(last.time as unknown as Time);
    // The time scale reports width 0 until the chart's first paint, which
    // would collapse the band to nothing -- fall back to the container
    // minus the price axis, and retry on the next frame (below).
    const plotW = ts.width() || (container?.clientWidth ?? 0) - chart.priceScale("right").width();
    // Off-screen on one side means the band runs to that edge.
    const left = Math.max(0, x1 ?? 0);
    const right = Math.min(plotW, x2 ?? plotW);
    band = right > left ? { left, width: Math.max(2, right - left) } : null;
  }

  $effect(() => {
    if (!container || !history?.length) return;
    const bars = history;

    viewMoved = false;

    if (chart) {
      chart.remove();
      chart = null;
      resizeObs?.disconnect();
      resizeObs = null;
    }

    chart = createChart(container, {
      width: container.clientWidth,
      // Read untracked: a height change (the resizable side panel switching
      // layouts) is applied by the ResizeObserver below, not by rebuilding
      // the chart.
      height: untrack(() => height),
      layout: {
        background: { color: "#ffffff" },
        textColor: "rgba(12,13,16,0.55)",
        fontFamily: '"Inter Tight", "Inter", system-ui, sans-serif',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(12,13,16,0.05)" },
        horzLines: { color: "rgba(12,13,16,0.05)" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: "rgba(12,13,16,0.1)",
        minimumWidth: hasBreadth ? BREADTH_AXIS_WIDTH : 0,
      },
      timeScale: {
        borderColor: "rgba(12,13,16,0.1)",
        timeVisible: true,
        visible: ownTimeAxis,
      },
    });

    paintBackground(bars);
    if (bg) {
      const series = chart.addHistogramSeries({
        priceScaleId: "background",
        priceLineVisible: false,
        lastValueVisible: false,
      });
      chart.priceScale("background").applyOptions({ scaleMargins: { top: 0, bottom: 0 } });
      series.setData(
        bars.map((b) => ({
          time: b.time as unknown as Time,
          value: 1,
          color: paintByTime.get(b.time)?.zone?.color ?? "rgba(0,0,0,0)",
        })),
      );
    }

    candles = chart.addCandlestickSeries({ priceLineVisible: false });
    candles.setData(candleData(bars, highlightMonth));

    const times = bars.map((b) => b.time as unknown as Time);
    const closes = bars.map((b) => b.close);

    const addMA = (values: (number | null)[], color: string) => {
      const series = chart!.addLineSeries({
        color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: "",
      });
      const data = values
        .map((v, i) => (v !== null ? { time: times[i], value: v } : null))
        .filter((d): d is { time: Time; value: number } => d !== null);
      series.setData(data);
      return series;
    };

    addMA(calcEMA(closes, 9), "#a855f7");
    addMA(calcEMA(closes, 20), "#22c55e");
    addMA(calcSMA(closes, 50), "#3b82f6");
    addMA(calcSMA(closes, 200), "#ef4444");

    if (apsPane) {
      const { up, down } = absolutePriceStrength(bars);

      const addAPS = (levels: number[]) => {
        const series = chart!.addHistogramSeries({
          priceScaleId: "aps",
          priceLineVisible: false,
          lastValueVisible: false,
          base: 0,
          autoscaleInfoProvider: () => ({ priceRange: { minValue: -4, maxValue: 4 } }),
        });
        series.setData(
          bars.map((b, i) => ({
            time: b.time as unknown as Time,
            value: levels[i],
            color: APS_COLORS[levels[i]] ?? "rgba(0,0,0,0)",
          })),
        );
      };

      addAPS(up);
      addAPS(down);

      const zero = chart.addLineSeries({
        priceScaleId: "aps",
        color: "rgba(12,13,16,0.12)",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      zero.setData(bars.map((b) => ({ time: b.time as unknown as Time, value: 0 })));

      chart.priceScale("aps").applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
    }

    const markers: SeriesMarker<Time>[] = [];

    if (ext) {
      const { climax, tier } = ext;
      bars.forEach((b, i) => {
        const time = b.time as unknown as Time;
        if (climax[i]) {
          markers.push({ time, position: "aboveBar", color: "#FF5252", shape: "arrowDown", text: "C" });
        }
        const t = tier[i];
        if (t !== null) {
          markers.push({ time, position: "aboveBar", color: PARABOLIC_COLORS[t], shape: "circle" });
        }
      });
    }

    if (tradeMarkers) {
      for (const m of tradeMarkers) {
        markers.push({
          time: m.time as unknown as Time,
          position: m.position ?? "aboveBar",
          color: m.color,
          shape: m.shape ?? "arrowDown",
          text: m.label,
        });
      }
    }

    if (markers.length) {
      markers.sort((a, z) => String(a.time).localeCompare(String(z.time)));
      candles.setMarkers(markers);
    }

    // Month-hover spotlight -- added last so it draws on top of the candles,
    // MAs and markers: a translucent white scrim over every bar outside
    // highlightMonth, which stays untouched. A tint drawn behind the candles
    // (tried first, on the background's scale) barely showed against the
    // background colours already there; dimming everything else reads unambiguously
    // regardless of what's underneath. Transparent (a no-op) when unset.
    spotlight = chart.addHistogramSeries({
      priceScaleId: "background",
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart.priceScale("background").applyOptions({ scaleMargins: { top: 0, bottom: 0 } });
    spotlight.setData(bars.map((b) => ({ time: b.time as unknown as Time, value: 1, color: "rgba(0,0,0,0)" })));

    const applyDefaultView = () => {
      if (!chart) return;
      if (focusRange) {
        chart.timeScale().setVisibleRange({
          from: Math.floor(new Date(focusRange.from).getTime() / 1000) as unknown as Time,
          to: Math.floor(new Date(focusRange.to).getTime() / 1000) as unknown as Time,
        });
      } else if (visibleMonths) {
        const to = new Date(bars[bars.length - 1].time);
        const from = new Date(bars[bars.length - 1].time);
        from.setMonth(from.getMonth() - visibleMonths);
        chart.timeScale().setVisibleRange({
          from: Math.floor(from.getTime() / 1000) as unknown as Time,
          to: Math.floor(to.getTime() / 1000) as unknown as Time,
        });
      } else {
        chart.timeScale().fitContent();
      }
    };

    applyDefaultView();
    applyDefaultViewRef = applyDefaultView;

    let interacted = false;
    let programmatic = false;
    const markInteracted = () => {
      interacted = true;
    };

    interactAbort?.abort();
    interactAbort = new AbortController();
    container.addEventListener("pointerdown", markInteracted, { capture: true, signal: interactAbort.signal });
    container.addEventListener("wheel", markInteracted, { capture: true, passive: true, signal: interactAbort.signal });
    container.addEventListener(
      "pointerdown",
      () => {
        pointerHeld = true;
      },
      { capture: true, signal: interactAbort.signal },
    );
    container.addEventListener(
      "wheel",
      () => {
        drivingUntil = performance.now() + DRIVE_GRACE_MS;
      },
      { capture: true, passive: true, signal: interactAbort.signal },
    );
    const release = () => {
      if (!pointerHeld) return;
      pointerHeld = false;
      drivingUntil = performance.now() + DRIVE_GRACE_MS;
    };
    window.addEventListener("pointerup", release, { signal: interactAbort.signal });
    // Dragging the price axis rescales it without any range event, so the
    // entry labels are re-placed on every move while a pointer is held.
    container.addEventListener(
      "pointermove",
      () => {
        if (pointerHeld && entryOverlay.length) requestAnimationFrame(updateEntryOverlay);
      },
      { signal: interactAbort.signal },
    );
    window.addEventListener("pointercancel", release, { signal: interactAbort.signal });

    restoreView = () => {
      programmatic = true;
      // Reset is the user's own move too, so the sibling follows it.
      drivingUntil = performance.now() + DRIVE_GRACE_MS;
      applyDefaultView();
      viewMoved = false;
      interacted = false;
      requestAnimationFrame(() => {
        programmatic = false;
      });
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      if (interacted && !programmatic) viewMoved = true;
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange(updateOverlays);
    // The entry labels follow the price scale too, which re-fits to the new
    // window when this paints -- so they're placed after that paint.
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(updateEntryOverlay));

    chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => {
      const t = param.time !== undefined ? timeToIso(param.time) : null;
      hoverTime = t;
      lastCrosshairSeq = onCrosshairMove?.(t) ?? lastCrosshairSeq;
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!isDriving()) return;
      if (!range) {
        onVisibleRangeChange?.(null);
        return;
      }
      const last = bars.length - 1;
      const i0 = Math.min(last, Math.max(0, Math.round(range.from)));
      const i1 = Math.min(last, Math.max(0, Math.round(range.to)));
      const r = { from: bars[i0].time, to: bars[i1].time, fromOffset: range.from - i0, toOffset: range.to - i1 };
      lastRangeSeq = onVisibleRangeChange?.(r) ?? lastRangeSeq;
    });

    resizeObs = new ResizeObserver(() => {
      if (container && chart) {
        chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
        updateOverlays();
        requestAnimationFrame(updateEntryOverlay);
      }
    });
    resizeObs.observe(container);

    chartVersionCounter += 1;
    chartVersion = chartVersionCounter;
    stripHandle = { chart, candles };
  });

  // ── Entry lines ──────────────────────────────────────────────────────
  // The dashed line itself is a line series spanning just those bars, so it
  // pans and zooms with the candles exactly and counts toward the price
  // scale's fit. Its end ticks and on-line label are an HTML overlay,
  // placed from the chart's coordinates (the library can't draw either).
  const entryKey = $derived(
    entrySegments.map((e) => `${e.date}|${e.price}|${e.tag}|${e.text}|${e.color}`).join(";") +
      `#${entryLabels}#${entryHalfBars}`,
  );
  let entrySeries: { chart: IChartApi; series: ISeriesApi<"Line">[] } | null = null;
  let entryResolved: (EntrySegment & { from: string; to: string })[] = [];
  let entryOverlay = $state<{ x1: number; x2: number; y: number; labelX: number; labelY: number; text: string; color: string }[]>(
    [],
  );

  function updateEntryOverlay() {
    const series = entrySeries?.series;
    if (!chart || !series || entrySeries?.chart !== chart || !entryResolved.length) {
      entryOverlay = [];
      return;
    }
    const ts = chart.timeScale();
    const plotW = ts.width();
    const plotH = (container?.clientHeight ?? height) - (ownTimeAxis ? 26 : 0);
    const out: typeof entryOverlay = [];
    entryResolved.forEach((e, i) => {
      const x1 = ts.timeToCoordinate(e.from as unknown as Time);
      const x2 = ts.timeToCoordinate(e.to as unknown as Time);
      const y = series[i]?.priceToCoordinate(e.price);
      if (x1 === null || x2 === null || y === null || y === undefined) return;
      if (x2 < 0 || x1 > plotW || y < 0 || y > plotH) return;
      out.push({ x1, x2, y, labelX: x2 + 6, labelY: y, text: e.text, color: e.color });
    });
    if (entryLabels === "line") {
      // Labels for buys at nearly the same price would overlap: stack them,
      // top to bottom, keeping each as close to its own line as it can.
      const LABEL_H = 17;
      const widthOf = (t: string) => 12 + t.length * 6;
      const placed: { x0: number; x1: number; y: number }[] = [];
      for (const o of [...out].sort((a, b) => a.y - b.y)) {
        const w = widthOf(o.text);
        o.labelX = Math.max(2, Math.min(o.labelX, plotW - w - 4));
        let y = o.y;
        for (const p of placed) {
          if (o.labelX < p.x1 && o.labelX + w > p.x0 && Math.abs(y - p.y) < LABEL_H) y = p.y + LABEL_H;
        }
        o.labelY = y;
        placed.push({ x0: o.labelX, x1: o.labelX + w, y });
      }
    }
    entryOverlay = out;
  }

  $effect(() => {
    chartVersion;
    entryKey;
    const segs = untrack(() => entrySegments);
    const mode = untrack(() => entryLabels);
    const half = untrack(() => entryHalfBars);
    const bars = untrack(() => history) ?? [];
    if (!chart) return;
    if (entrySeries?.chart === chart) {
      for (const s of entrySeries.series) chart.removeSeries(s);
    }
    entrySeries = null;
    entryResolved = [];
    if (!segs.length || !bars.length) {
      entryOverlay = [];
      return;
    }
    const last = bars.length - 1;
    const series: ISeriesApi<"Line">[] = [];
    for (const e of segs) {
      // The fill's own bar: the first on or after its date.
      let i = bars.findIndex((b) => b.time >= e.date);
      if (i < 0) continue;
      const i0 = Math.max(0, i - half);
      const i1 = Math.min(last, i + half);
      const line = chart.addLineSeries({
        color: e.color,
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      line.setData(bars.slice(i0, i1 + 1).map((b) => ({ time: b.time as unknown as Time, value: e.price })));
      if (mode === "axis") {
        line.createPriceLine({
          price: e.price,
          color: e.color,
          lineVisible: false,
          lineWidth: 1,
          axisLabelVisible: true,
          title: e.tag,
        });
      }
      series.push(line);
      entryResolved.push({ ...e, from: bars[i0].time, to: bars[i1].time });
    }
    entrySeries = { chart, series };
    updateEntryOverlay();
    const raf = requestAnimationFrame(() => requestAnimationFrame(updateEntryOverlay));
    return () => cancelAnimationFrame(raf);
  });

  // What the breadth strips attach to -- reactive, unlike `chart` itself,
  // so they rebuild onto a rebuilt chart.
  let stripHandle = $state.raw<{ chart: IChartApi; candles: ISeriesApi<"Candlestick"> } | null>(null);
  // Each strip's crosshair placer. A crosshair set on this chart from code
  // (a sibling chart's hover) doesn't fire this chart's move event, so the
  // strips are told directly.
  const stripShows = new Set<(date: string | null) => void>();
  const registerStrip = (show: (date: string | null) => void) => {
    stripShows.add(show);
    return () => {
      stripShows.delete(show);
    };
  };
  // Hovering a strip moves this chart's crosshair from code, which this
  // chart won't report itself -- so report it for it, and tell the other
  // strips (the hovered one ignores its own echo).
  const stripHover = (date: string | null) => {
    lastCrosshairSeq = onCrosshairMove?.(date) ?? lastCrosshairSeq;
    for (const show of stripShows) show(date);
  };

  $effect(() => {
    chartVersion;
    bandRange;
    updateOverlays();
    // Coordinates aren't valid until the chart has painted once, and no
    // range-change event fires for that first layout.
    const raf = requestAnimationFrame(() => requestAnimationFrame(updateOverlays));
    return () => cancelAnimationFrame(raf);
  });

  let priceLine: IPriceLine | null = null;
  $effect(() => {
    chartVersion;
    const marker = selectedMarker;
    if (!candles) return;
    if (priceLine) {
      candles.removePriceLine(priceLine);
      priceLine = null;
    }
    if (marker) {
      priceLine = candles.createPriceLine({
        price: marker.price,
        color: marker.color,
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: marker.label,
      });
    }
  });

  let referencePriceLine: IPriceLine | null = null;
  $effect(() => {
    chartVersion;
    const ref = referenceLine;
    if (!candles) return;
    if (referencePriceLine) {
      candles.removePriceLine(referencePriceLine);
      referencePriceLine = null;
    }
    if (ref) {
      referencePriceLine = candles.createPriceLine({
        price: ref.price,
        color: ref.color,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: ref.label,
      });
    }
  });

  $effect(() => {
    chartVersion;
    const date = focusDate;
    if (!chart) return;
    // Only zoom if the fetched history actually covers this date -- a trade
    // older than the lookback window would otherwise zoom to an empty pane
    // with a stale price scale, same reasoning as highlightMonth's own
    // hasBarsForMonth check below.
    const covered = date && history?.length && date >= history[0].time && date <= history[history.length - 1].time;
    if (covered) {
      zoomToDate(date!);
    } else {
      applyDefaultViewRef?.();
    }
  });

  $effect(() => {
    chartVersion;
    const month = highlightMonth;
    if (!spotlight || !history?.length) return;
    spotlight.setData(
      history.map((b) => ({
        time: b.time as unknown as Time,
        value: 1,
        color: !month || b.time.startsWith(month) ? "rgba(0,0,0,0)" : "rgba(255,255,255,0.68)",
      })),
    );
    candles?.setData(candleData(history, month));
    // Zoom into the highlighted month's own window rather than leaving the
    // chart at its wider default view, where one month can be a sliver a
    // few px wide -- then put the view back once the hover clears. A month
    // older than this symbol's own fetched history (an account can cover
    // more years than the index chart's own lookback) has no bars to zoom
    // to at all; zooming there anyway would show an empty pane with a
    // stale/bogus price scale, so it falls back to the default view -- the
    // spotlight dim above still applies (everything gets dimmed, since
    // nothing matches), just without a broken zoom.
    const hasBarsForMonth = month ? history.some((b) => b.time.startsWith(month)) : false;
    if (hasBarsForMonth) {
      zoomToMonth(month!);
    } else {
      applyDefaultViewRef?.();
    }
  });

  // Mirror a sibling chart's crosshair -- skipped once its seq is at or
  // behind what this chart has already reported or applied (the user is
  // hovering this one directly, or this is a stale echo of an earlier
  // move; either way its own real crosshair wins), and cleared rather
  // than guessed when this chart has no bar on that date at all.
  $effect(() => {
    chartVersion;
    const sync = syncCrosshairTime;
    if (!chart || !candles || !sync || sync.seq <= lastCrosshairSeq) return;
    lastCrosshairSeq = sync.seq;
    const t = sync.time;
    for (const show of stripShows) show(t);
    if (t === null) {
      chart.clearCrosshairPosition();
      return;
    }
    const bar = history.find((b) => b.time === t);
    if (bar) {
      chart.setCrosshairPosition(bar.close, t as unknown as Time, candles);
    } else {
      chart.clearCrosshairPosition();
    }
  });

  // Mirror a sibling chart's visible window -- same seq-ordered
  // echo-suppression as the crosshair sync above.
  $effect(() => {
    chartVersion;
    const range = syncVisibleRange;
    if (!chart || !range || range.seq <= lastRangeSeq) return;
    lastRangeSeq = range.seq;
    const bars = untrack(() => history) ?? [];
    if (!bars.length) return;
    // This chart's own bar for a date: the first on or after it (the two
    // symbols' calendars can differ by a holiday), clamped to the data.
    const indexOf = (date: string) => {
      let lo = 0;
      let hi = bars.length - 1;
      if (date >= bars[hi].time) return hi;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].time < date) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    chart.timeScale().setVisibleLogicalRange({
      from: indexOf(range.from) + range.fromOffset,
      to: indexOf(range.to) + range.toOffset,
    });
  });

  onDestroy(() => {
    resizeObs?.disconnect();
    stripHandle = null;
    chart?.remove();
    interactAbort?.abort();
    restoreView = null;
    applyDefaultViewRef = null;
  });
</script>

<div class="chart-wrap">
  <div class="legend" class:with-reset={viewMoved} bind:clientHeight={legendH}>
    <span class="leg" style="color:#a855f7">── EMA 9</span>
    <span class="leg" style="color:#22c55e">── EMA 20</span>
    <span class="leg" style="color:#3b82f6">── MA 50</span>
    <span class="leg" style="color:#ef4444">── MA 200</span>
    {#if apsPane}
      <span class="leg" style="color:#39ff14">▮ APS</span>
    {/if}
    {#if ext}
      <button class="bg-chip" class:on={extOpen} aria-expanded={extOpen} title="What the dots and the C mean" onclick={openExt}>
        <span class="ext-dots" aria-hidden="true">
          {#each EXTENDED_STEPS as s (s.min)}<i style:background={s.color}></i>{/each}
        </span>
        Extended
        {#if ext.now}
          <span class="bg-now ext-now"
            >Now {#if ext.now.step}<i style:background={ext.now.step.color}></i>{/if}<b>{fmtMultiple(ext.now.reading)}</b></span
          >
        {/if}
        <span class="bg-i" aria-hidden="true">ⓘ</span>
      </button>
    {/if}
    {#if bg}
      <button class="bg-chip" class:on={keyOpen} aria-expanded={keyOpen} title="What the background colours mean" onclick={openKey}>
        <span class="bg-stripes" aria-hidden="true">
          {#each bg.zones as z (z.key)}<i style:background={z.swatch}></i>{/each}
        </span>
        {bg.name}
        {#if bgNow}<span class="bg-now">Now <b style:color={bgNow.zone.ink}>{bgNow.zone.label}</b></span>{/if}
        <span class="bg-i" aria-hidden="true">ⓘ</span>
      </button>
    {/if}
  </div>
  {#if phaseLabels.length}
    <div class="phase-labels" style="top:{height - (ownTimeAxis ? 26 : 0) - 34}px" aria-hidden="true">
      {#each phaseLabels as l (l.key)}
        <span style:left="{l.x}px" style:color={l.zone.ink}><b>{l.zone.label}</b>{l.text}</span>
      {/each}
    </div>
  {/if}
  {#if bg && hoverPaint && !keyOpen && !extOpen}
    <div class="bg-readout" style:top="{underLegend}px" aria-live="polite">
      <em>{fmtHoverDay(hoverPaint.bar.time)} · {hoverPaint.bar.close.toFixed(2)}</em>
      <span class="bg-name">{bg.name} ·</span>
      {#if hoverPaint.span}
        {@const sp = hoverPaint.span}
        <i style:background={sp.zone.swatch}></i><b>{sp.zone.label}</b><span
          >day {sp.day} of {sp.days}{sp.open ? " so far" : ""} · {fmtMove(sp.move)} since it began {fmtShortDay(sp.from)}</span
        >
      {:else if hoverPaint.zone}
        <i style:background={hoverPaint.zone.swatch}></i><b>{hoverPaint.zone.label}</b><span>{hoverPaint.zone.rule}</span>
      {:else}
        <i class="none"></i><b>{bg.noZone.label}</b><span>{bg.noZone.rule}</span>
      {/if}
    </div>
  {/if}
  {#if ext && hoverExt && !keyOpen && !extOpen}
    <div class="bg-readout ext-readout" style:top="{underLegend + (bg ? 24 : 0)}px" aria-live="polite">
      {#if !bg}<em>{fmtHoverDay(hoverExt.time)} · {hoverExt.close.toFixed(2)}</em>{/if}
      <span class="bg-name">Extended ·</span>
      <i class:none={!hoverExt.step} style:background={hoverExt.step?.color}></i><b>{fmtMultiple(hoverExt.reading)}</b>
      {#if hoverExt.climax}<span class="ext-c"><b>C</b> climax {ext.noun}</span>{/if}
      <span>{readingText(hoverExt.reading, ext.noun)}</span>
    </div>
  {/if}
  {#if ext && extOpen}
    <div class="bg-key ext-key" style:top="{underLegend}px" style:max-height="calc(100% - {underLegend + 8}px)" role="dialog" aria-label="Extended key">
      <div class="bg-key-head">
        <b>Extended</b>
        <button class="bg-key-x" aria-label="Close" onclick={() => (extOpen = false)}>×</button>
      </div>
      <p>{extendedAbout(ext.noun)}</p>
      {#if ext.now}
        <div class="bg-key-now ext-key-now">
          <i class:none={!ext.now.step} style:background={ext.now.step?.color}></i>
          Now: {fmtMultiple(ext.now.reading)}{ext.now.step ? `, in the ${ext.now.step.label} step` : ", not extended"}
        </div>
      {/if}
      {#each EXTENDED_STEPS as s (s.min)}
        {@const n = ext.counts.get(s.min) ?? 0}
        <div class="bg-key-row">
          <i style:background={s.color}></i>
          <div class="ext-step"><b>{s.label}</b><span>{s.rule}</span></div>
          <em>{n} {ext.noun}{n === 1 ? "" : "s"}</em>
        </div>
      {/each}
      <div class="bg-key-row">
        <strong class="ext-mark" aria-hidden="true">C</strong>
        <div><b>C with a red arrow</b><span>{climaxRule(ext.noun)}</span></div>
        <em>{ext.climaxes} {ext.noun}{ext.climaxes === 1 ? "" : "s"}</em>
      </div>
      <div class="bg-key-foot">No dot: under 7×. Counted over the {ext.bars} {ext.noun}s loaded.</div>
    </div>
  {/if}
  {#if bg && keyOpen}
    <div class="bg-key" style:top="{underLegend}px" style:max-height="calc(100% - {underLegend + 8}px)" role="dialog" aria-label="{bg.name} key">
      <div class="bg-key-head">
        <b>{bg.name}</b>
        <button class="bg-key-x" aria-label="Close" onclick={() => (keyOpen = false)}>×</button>
      </div>
      <p>{bg.about}</p>
      {#if bgNow}
        <div class="bg-key-now" style:background={bgNow.zone.ink}>
          Now: {bgNow.zone.label}, day {bgNow.day}, {fmtMove(bgNow.move)}
        </div>
      {/if}
      {#each bg.zones as z (z.key)}
        {@const n = keyCounts?.get(z.key) ?? 0}
        <div class="bg-key-row">
          <i style:background={z.swatch}></i>
          <div><b>{z.label}</b><span>{z.rule}</span></div>
          <em>{n} {keyNoun}{n === 1 ? "" : "s"}</em>
        </div>
      {/each}
      <div class="bg-key-row">
        <i class="none"></i>
        <div><b>{bg.noZone.label}</b><span>{bg.noZone.rule}</span></div>
        <em>{noZoneDays} {keyNoun}{noZoneDays === 1 ? "" : "s"}</em>
      </div>
      <div class="bg-key-foot">{keyNoun === "week" ? "Weeks" : "Days"} of the {keyCounts ? [...keyCounts.values()].reduce((a, v) => a + v, 0) : 0} loaded. Change or turn off the background from the Background menu.</div>
    </div>
  {/if}
  {#if viewMoved}
    <button class="reset" onclick={() => restoreView?.()} title="Reset to the default view">
      <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" /><path d="M2.5 2v3h3" />
      </svg>
      Reset
    </button>
  {/if}
  {#if band}
    <div class="band" class:on-top={bandOnTop} style="left:{band.left}px;width:{band.width}px;height:{height - (ownTimeAxis ? 26 : 0)}px">
      {#if bandLabel}<span class="band-label">{bandLabel}</span>{/if}
    </div>
  {/if}
  <div bind:this={container} class="chart" style="height:{height}px"></div>
  {#if entryOverlay.length}
    <div class="entry-overlay" aria-hidden="true" style="height:{height - (ownTimeAxis ? 26 : 0)}px">
      {#each entryOverlay as o, i (i)}
        <span class="entry-tick" style="left:{o.x1}px;top:{o.y}px;background:{o.color}"></span>
        <span class="entry-tick" style="left:{o.x2}px;top:{o.y}px;background:{o.color}"></span>
        {#if entryLabels === "line"}
          {#if Math.abs(o.labelY - o.y) > 1}
            <span
              class="entry-leader"
              style="left:{o.labelX - 5}px;top:{Math.min(o.y, o.labelY)}px;height:{Math.abs(o.labelY - o.y)}px;background:{o.color}"
            ></span>
          {/if}
          <span class="entry-label" style="left:{o.labelX}px;top:{o.labelY}px;color:{o.color};border-color:{o.color}">{o.text}</span>
        {/if}
      {/each}
    </div>
  {/if}
  {#if stripHandle && hasBreadth}
    {#each breadth as ma, i (ma)}
      <BreadthPane
        chart={stripHandle.chart}
        candles={stripHandle.candles}
        bars={history}
        {ma}
        height={breadthHeight}
        showTimeAxis={showTimeAxis && i === breadth.length - 1}
        axisWidth={BREADTH_AXIS_WIDTH}
        onHover={stripHover}
        register={registerStrip}
      />
    {/each}
  {/if}
</div>

<style>
  .chart-wrap {
    position: relative;
  }
  /* Above the chart's canvases (z-index 1-2) and the on-top band (3), so the
     background chip in it takes a click; the legend itself ignores the
     pointer, so hover and drag still reach the chart around the chip. */
  .legend {
    position: absolute;
    top: 6px;
    left: 10px;
    right: 56px;
    z-index: 4;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    pointer-events: none;
  }
  .legend.with-reset {
    right: 124px;
  }
  /* The background's chip: the legend ignores the pointer, this doesn't. */
  .bg-chip {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 6px 0 4px;
    border: 1px solid rgba(12, 13, 16, 0.14);
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.9);
    color: rgba(12, 13, 16, 0.65);
    font-family: var(--font-sans);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.02em;
    line-height: 16px;
    cursor: pointer;
  }
  .bg-chip:hover,
  .bg-chip.on {
    border-color: #5b6cff;
    color: #3644d9;
  }
  .bg-stripes {
    display: inline-flex;
    width: 18px;
    height: 10px;
    border-radius: 2px;
    overflow: hidden;
  }
  .bg-stripes i {
    flex: 1;
  }
  .bg-i {
    font-size: 10px;
    color: rgba(12, 13, 16, 0.4);
  }
  .bg-now {
    display: inline-flex;
    gap: 3px;
    margin-left: 2px;
    padding-left: 6px;
    border-left: 1px solid rgba(12, 13, 16, 0.14);
    color: rgba(12, 13, 16, 0.55);
    font-weight: var(--weight-medium);
  }
  .bg-now b {
    font-weight: var(--weight-bold, 700);
  }
  .bg-key-now {
    margin: 0 0 6px;
    padding: 5px 9px;
    border-radius: 7px;
    color: #fff;
    font-weight: var(--weight-semibold);
  }
  /* Stretch names along the bottom of the plot: above the canvases, under
     the legend and key; never takes the pointer. */
  .phase-labels {
    position: absolute;
    left: 0;
    right: 0;
    height: 30px;
    z-index: 3;
    pointer-events: none;
  }
  .phase-labels span {
    position: absolute;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    font-size: var(--text-2xs);
    line-height: 1.25;
    white-space: nowrap;
    text-shadow:
      0 0 3px #fff,
      0 0 3px #fff;
  }
  .phase-labels b {
    font-weight: var(--weight-bold, 700);
  }
  .bg-readout {
    position: absolute;
    left: 10px;
    right: 70px;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 3px 8px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.92);
    font-size: var(--text-2xs);
    white-space: nowrap;
    overflow: hidden;
    pointer-events: none;
  }
  .bg-readout em {
    font-style: normal;
    color: rgba(12, 13, 16, 0.5);
  }
  .bg-readout .bg-name {
    color: rgba(12, 13, 16, 0.45);
  }
  .bg-readout span:last-child {
    color: rgba(12, 13, 16, 0.6);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bg-readout i,
  .bg-key-row i {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: 3px;
    border: 1px solid rgba(12, 13, 16, 0.08);
  }
  .bg-readout i.none,
  .bg-key-row i.none {
    background: #fff;
    border: 1px dashed rgba(12, 13, 16, 0.3);
  }
  .bg-key {
    position: absolute;
    left: 10px;
    z-index: 6;
    width: min(440px, calc(100% - 80px));
    overflow-y: auto;
    padding: 10px 12px 8px;
    background: #fff;
    border: 1px solid rgba(12, 13, 16, 0.12);
    border-radius: 10px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
    font-size: var(--text-xs);
    color: var(--text);
  }
  .bg-key-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .bg-key-x {
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: rgba(12, 13, 16, 0.06);
    color: rgba(12, 13, 16, 0.55);
    font-size: 13px;
    line-height: 20px;
    cursor: pointer;
  }
  .bg-key p {
    margin: 3px 0 6px;
    font-size: var(--text-2xs);
    color: rgba(12, 13, 16, 0.55);
    line-height: 1.45;
  }
  .bg-key-row {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 5px 0;
    border-top: 1px solid rgba(12, 13, 16, 0.06);
  }
  .bg-key-row i {
    margin-top: 2px;
  }
  .bg-key-row div {
    flex: 1;
  }
  .bg-key-row b {
    display: block;
    font-weight: var(--weight-semibold);
  }
  .bg-key-row span {
    color: rgba(12, 13, 16, 0.6);
    font-size: var(--text-2xs);
    line-height: 1.4;
  }
  .bg-key-row em {
    font-style: normal;
    font-size: var(--text-2xs);
    color: rgba(12, 13, 16, 0.5);
    white-space: nowrap;
  }
  .bg-key-foot {
    margin-top: 4px;
    font-size: var(--text-2xs);
    color: rgba(12, 13, 16, 0.45);
  }
  /* The Extended marks' chip, hover line and key: the background's, with
     round swatches like the dots themselves. */
  .ext-dots {
    display: inline-flex;
    gap: 2px;
    margin-left: 2px;
  }
  .ext-dots i,
  .ext-now i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .ext-now {
    align-items: center;
  }
  .ext-now b {
    color: var(--text);
  }
  .ext-readout i,
  .ext-key i {
    border-radius: 50%;
  }
  /* Only as wide as its text: marks can sit right under it. */
  .ext-readout {
    right: auto;
    max-width: calc(100% - 80px);
  }
  .ext-readout span {
    flex: none;
  }
  .ext-readout span:last-child {
    flex: 0 1 auto;
  }
  .ext-c b,
  .ext-mark {
    color: #d92d2d;
    font-weight: var(--weight-bold, 700);
  }
  .ext-mark {
    flex: none;
    width: 12px;
    text-align: center;
  }
  .ext-key-now {
    display: flex;
    align-items: center;
    gap: 7px;
    background: rgba(12, 13, 16, 0.05);
    color: var(--text);
  }
  .ext-key-now i {
    flex: none;
    width: 10px;
    height: 10px;
  }
  .ext-key-now i.none {
    border: 1px dashed rgba(12, 13, 16, 0.3);
  }
  .bg-key-row .ext-step {
    display: flex;
    gap: 8px;
  }
  .bg-key-row .ext-step b {
    flex: none;
    width: 76px;
  }
  .leg {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.02em;
    opacity: 0.85;
  }
  .reset {
    position: absolute;
    top: 4px;
    right: 58px;
    z-index: 3;
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px;
    border: 1px solid rgba(12, 13, 16, 0.12);
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.92);
    color: rgba(12, 13, 16, 0.6);
    font-family: var(--font-sans);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.04em;
    cursor: pointer;
    transition:
      color 0.15s,
      border-color 0.15s,
      background 0.15s;
  }
  .reset:hover {
    border-color: rgba(12, 13, 16, 0.24);
    color: var(--ink);
    background: #fff;
  }
  .chart {
    width: 100%;
  }
  .band {
    position: absolute;
    top: 0;
    z-index: 1;
    pointer-events: none;
    background: rgba(91, 108, 255, 0.09);
    border-inline: 1px dashed rgba(91, 108, 255, 0.55);
    mix-blend-mode: multiply;
  }
  /* Above the chart's canvases (z-index 1-2), below the legend's reset
     button (3). */
  .band.on-top {
    z-index: 3;
  }
  /* Above the canvases, below the legend's reset button; never takes the
     pointer, so hover and drag still reach the chart. */
  .entry-overlay {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 2;
    pointer-events: none;
    overflow: hidden;
  }
  .entry-tick {
    position: absolute;
    width: 1.5px;
    height: 8px;
    transform: translate(-50%, -50%);
  }
  .entry-leader {
    position: absolute;
    width: 1px;
  }
  .entry-label {
    position: absolute;
    transform: translateY(-50%);
    padding: 1px 6px;
    border: 1px solid;
    border-radius: 99px;
    background: #fff;
    font-size: 10px;
    font-weight: var(--weight-bold);
    line-height: 13px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .band-label {
    position: absolute;
    top: 24px;
    left: 6px;
    padding: 2px 8px;
    border-radius: 99px;
    background: #fff;
    border: 1px solid rgba(12, 13, 16, 0.1);
    color: #5b6cff;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    white-space: nowrap;
    mix-blend-mode: normal;
  }
</style>
