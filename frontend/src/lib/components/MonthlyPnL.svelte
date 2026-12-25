<script lang="ts">
  /**
   * Monthly realized P&L, paired with a monthly trade-count chart directly
   * below it sharing the same month columns -- so a tall bar in one lines
   * up with its counterpart in the other. Two separate single-axis charts,
   * not one chart with two y-axes (P&L and trade count have unrelated
   * scales; a shared axis would mislead). A tile grid with both numbers per
   * month sits below that. All three read from the same daily `series` the
   * Overview page's cumulative chart already fetches -- bucketed by month
   * client side, the way the position detail page's period tiles bucket by
   * trading-day offset.
   */
  import { fmtMoney, num, toneOf, EM_DASH } from "$lib/format";
  import type { CumulativePoint } from "$lib/api";
  import type { Snippet } from "svelte";
  import SegToggle from "./SegToggle.svelte";

  interface Props {
    series: CumulativePoint[];
    currency?: string;
    /** Singular noun for what series[].trade_count actually counts --
     *  "trade" (default, Overview's daily P&L series) or "position" (the
     *  Positions Overview page's closed round-trips). Pluralized with a
     *  trailing "s". */
    unit?: string;
    /** Overrides the panel's caption line under the title. */
    caption?: string;
    /** Builds the URL a clicked month opens (new tab) -- defaults to the
     *  Transactions ledger, filtered to that month's opening trades.
     *  Positions Overview passes one pointing at the Positions page instead,
     *  since its months are round-trips, not executions. */
    monthLink?: (monthKey: string) => string;
    /** "YYYY-MM" -> { wins, total } among that month's closed positions --
     *  when given, adds a third "win rate" chart row and a win-rate line on
     *  each tile. Positions Overview only; omitted (the default) on the
     *  plain Overview page, where a single trade isn't naturally a
     *  win/loss the same way a closed round-trip is. */
    winRates?: Map<string, { wins: number; total: number }>;
    /** "YYYY-MM" -> aggregate win/loss dollars among that month's closed
     *  positions -- when given, adds a fourth "avg R:R" chart row (that
     *  month's average winning position divided by its average losing
     *  position) and an R:R line on each tile. Positions Overview only,
     *  same as winRates. */
    rrStats?: Map<string, { winSum: number; winCount: number; lossSum: number; lossCount: number }>;
    /** "YYYY-MM" -> the longest run of consecutive winning positions and the
     *  longest run of consecutive losing positions within that month, in
     *  the order they actually closed -- when given, adds a max-streak pair
     *  to the table view's columns and the tile grid. Positions Overview
     *  only, same as winRates/rrStats. Not its own chart row: unlike win
     *  rate/R:R, a streak is not naturally a bar height (it's a count of
     *  events, not a rate or a ratio), and this panel already grew one row
     *  per new metric long enough that Table view exists specifically to
     *  stop that. */
    streaks?: Map<string, { maxWinStreak: number; maxLossStreak: number }>;
    /** Fired with the hovered month's "YYYY-MM" key (or null on clear) --
     *  lets a sibling chart elsewhere on the page (e.g. an index benchmark)
     *  sync its own highlight to the same month. */
    onHoverMonth?: (monthKey: string | null) => void;
    /** "charts" (default) renders the stacked bar charts below; "table"
     *  renders a dense scorecard instead -- same month data, no chart axes
     *  to get illegibly thin once a period has many months. Owned by the
     *  caller (backed by a persisted store) rather than internal state, so
     *  the choice can be shared across every page that embeds this panel. */
    view?: "charts" | "table";
    onViewChange?: (view: "charts" | "table") => void;
    /** The same data before a filter (Positions Overview's Filters
     *  popover) -- when given, every month of it keeps its place on the axis,
     *  each chart draws it as a faint bar behind the filtered one on one
     *  shared scale, a month whose P&L changes sign is marked, and the
     *  headline reads "+$X of +$Y". Leave it out while nothing filters. */
    compare?: {
      series: CumulativePoint[];
      winRates?: Map<string, { wins: number; total: number }>;
      rrStats?: Map<string, { winSum: number; winCount: number; lossSum: number; lossCount: number }>;
    };
    /** Extra controls in the header, before Charts | Table. */
    controls?: Snippet;
    /** A row under the header, given how many months change sign. */
    banner?: Snippet<[{ flips: number }]>;
  }
  let {
    series,
    currency = "USD",
    unit = "trade",
    caption = "Gross, before commission · Flex trades only, bucketed from the daily series above",
    monthLink = (key) => `/transactions?year=${key.slice(0, 4)}&filter=opening&months=${key}&group=1`,
    winRates,
    rrStats,
    streaks,
    onHoverMonth,
    view = "charts",
    onViewChange,
    compare,
    controls,
    banner,
  }: Props = $props();
  const unitPlural = $derived(`${unit}s`);
  const unitCountLabel = $derived(`${unit[0].toUpperCase()}${unit.slice(1)} count`);

  interface MonthBucket {
    key: string; // "2026-06", sorts chronologically as a string
    label: string; // "Jun 2026"
    total: number;
    trades: number;
    winRate: number | null; // 0-100, null when winRates has nothing for this month
    rr: number | null; // avg win / avg loss, null when there's no loss (or no win) to divide by
    maxWinStreak: number | null; // null when streaks has nothing for this month, 0 is a real value
    maxLossStreak: number | null;
    /** Total won and total lost (both positive) and how many of each --
     *  null without rrStats. */
    won: number | null;
    lost: number | null;
    winN: number | null;
    lossN: number | null;
  }

  function monthLabel(key: string): string {
    const [y, m] = key.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
  }

  function bucketMonths(
    daily: CumulativePoint[],
    wr: Props["winRates"],
    rs: Props["rrStats"],
    st: Props["streaks"],
  ): MonthBucket[] {
    const buckets = new Map<string, MonthBucket>();
    for (const p of daily) {
      const key = p.date.slice(0, 7);
      let b = buckets.get(key);
      if (!b) {
        const w = wr?.get(key);
        const r = rs?.get(key);
        const rr = r && r.winCount > 0 && r.lossCount > 0 ? (r.winSum / r.winCount) / (r.lossSum / r.lossCount) : null;
        const s = st?.get(key);
        b = {
          key,
          label: monthLabel(key),
          total: 0,
          trades: 0,
          winRate: w && w.total > 0 ? (w.wins / w.total) * 100 : null,
          rr,
          maxWinStreak: st ? (s?.maxWinStreak ?? 0) : null,
          maxLossStreak: st ? (s?.maxLossStreak ?? 0) : null,
          won: rs ? (r?.winSum ?? 0) : null,
          lost: rs ? (r?.lossSum ?? 0) : null,
          winN: rs ? (r?.winCount ?? 0) : null,
          lossN: rs ? (r?.lossCount ?? 0) : null,
        };
        buckets.set(key, b);
      }
      b.total += num(p.realized_pnl);
      b.trades += p.trade_count;
    }
    return [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
  }

  /** The unfiltered months, one per month on the axis, or null when
   *  nothing filters. Same order (and so the same index) as `months`. */
  const ghosts = $derived(compare ? bucketMonths(compare.series, compare.winRates, compare.rrStats, undefined) : null);

  const months = $derived.by((): MonthBucket[] => {
    const own = bucketMonths(series, winRates, rrStats, streaks);
    if (!ghosts) return own;
    // A month with nothing left after the filter still keeps its column.
    const byKey = new Map(own.map((m) => [m.key, m]));
    return ghosts.map(
      (g) =>
        byKey.get(g.key) ?? {
          key: g.key,
          label: g.label,
          total: 0,
          trades: 0,
          winRate: null,
          rr: null,
          maxWinStreak: streaks ? 0 : null,
          maxLossStreak: streaks ? 0 : null,
          won: rrStats ? 0 : null,
          lost: rrStats ? 0 : null,
          winN: rrStats ? 0 : null,
          lossN: rrStats ? 0 : null,
        },
    );
  });

  /** Per month: the filtered P&L's sign differs from the whole month's. */
  const flipAt = $derived(
    months.map((m, i) => {
      const g = ghosts?.[i];
      return !!g && m.trades > 0 && g.total !== 0 && m.total > 0 !== g.total > 0;
    }),
  );
  const flipCount = $derived(flipAt.filter(Boolean).length);

  /** A month's x-axis tick: ▲/▼ where the filter turns it positive/negative. */
  function monthTick(i: number): string {
    const name = months[i].label.split(" ")[0];
    return flipAt[i] ? `${name} ${months[i].total > 0 ? "▲" : "▼"}` : name;
  }

  /** Filtered values that are really empty read as a dash, not $0.00. */
  const isEmpty = (m: MonthBucket) => !!ghosts && m.trades === 0;

  // Table view lists months latest-first, unlike the charts (which read
  // left-to-right as a timeline) and the mini-strip above the table (which
  // stays in that same chart order) -- an index list rather than a
  // reversed copy of `months` itself, so hoveredIndex and the mini-strip's
  // own bars (both keyed to the original ascending order) don't need a
  // second, table-only notion of "which month is index i".
  const monthOrderDesc = $derived(months.map((_, i) => i).reverse());

  const grandTotal = $derived(months.reduce((sum, m) => sum + m.total, 0));
  const totalTrades = $derived(months.reduce((sum, m) => sum + m.trades, 0));
  const ghostTotal = $derived(ghosts?.reduce((sum, m) => sum + m.total, 0) ?? 0);
  const ghostTrades = $derived(ghosts?.reduce((sum, m) => sum + m.trades, 0) ?? 0);
  /** The bars' scale covers both the filtered and the unfiltered months. */
  const scaleMonths = $derived(ghosts ? [...months, ...ghosts] : months);

  // Weighted across every closed position, not an average of the per-month
  // percentages -- a 100%-of-1 month and a 40%-of-50 month shouldn't count
  // the same.
  const overallWinRate = $derived.by(() => {
    if (!winRates || winRates.size === 0) return null;
    let wins = 0;
    let total = 0;
    for (const v of winRates.values()) {
      wins += v.wins;
      total += v.total;
    }
    return total > 0 ? (wins / total) * 100 : null;
  });

  // Same weighted-not-averaged reasoning as overallWinRate -- total winning
  // dollars / total win count, over total losing dollars / total loss
  // count, so one outsized single-position month can't dominate the
  // headline the way averaging the monthly ratios would let it.
  const overallRR = $derived.by(() => {
    if (!rrStats || rrStats.size === 0) return null;
    let winSum = 0, winCount = 0, lossSum = 0, lossCount = 0;
    for (const v of rrStats.values()) {
      winSum += v.winSum;
      winCount += v.winCount;
      lossSum += v.lossSum;
      lossCount += v.lossCount;
    }
    if (winCount === 0 || lossCount === 0) return null;
    return (winSum / winCount) / (lossSum / lossCount);
  });

  // ---- shared bar geometry -- both charts use the same x/width per month
  // so their columns line up exactly. ----
  const CHART_W = 860;
  const PAD_L = 6;
  const PAD_R = 6;
  const BAR_GAP = 10;

  const barLayout = $derived.by(() => {
    if (!months.length) return null;
    const plotW = CHART_W - PAD_L - PAD_R;
    const n = months.length;
    const barW = Math.max(2, (plotW - BAR_GAP * (n - 1)) / n);
    const xs = months.map((_, i) => PAD_L + i * (barW + BAR_GAP));
    // A "+$1,234.56" label needs roughly 60px of clear width either side of
    // its bar; below that they start overlapping their neighbors (this is
    // what happens across a multi-year "All" view with 40+ months), so drop
    // to hover-only rather than render illegible overlapping text.
    const showValueLabels = barW >= 50;
    // Cap visible month ticks the same way CumulativeChart caps its x-axis
    // (maxTicksLimit), so month labels don't crowd either at high counts.
    const monthLabelEvery = Math.max(1, Math.ceil(n / 24));
    return { barW, xs, showValueLabels, monthLabelEvery };
  });

  // ---- table view's headline sparkline -- a plain (non-rounded, no hover)
  // strip since the table rows below already carry the per-month detail. ----
  const MINI_H = 46;
  interface MiniBar {
    x: number;
    y: number;
    w: number;
    h: number;
    up: boolean;
  }
  const maxAbsTotal = $derived(Math.max(1, ...months.map((m) => Math.abs(m.total))));

  const miniBars = $derived.by((): MiniBar[] | null => {
    if (!months.length || !barLayout) return null;
    const { barW, xs } = barLayout;
    const plotH = MINI_H - 8;
    const zeroY = MINI_H / 2;
    const scale = (plotH * 0.48) / maxAbsTotal;
    return months.map((m, i) => {
      const up = m.total >= 0;
      const h = isEmpty(m) ? 0 : Math.max(1, Math.abs(m.total) * scale);
      return { x: xs[i], y: up ? zeroY - h : zeroY, w: barW, h, up };
    });
  });

  function barPath(x: number, y: number, w: number, h: number, up: boolean, r: number): string {
    if (h <= 0.5) return "";
    return up
      ? `M${x},${y + r} a${r},${r} 0 0 1 ${r},${-r} h${w - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${h - r} h${-w} Z`
      : `M${x},${y} h${w} v${h - r} a${r},${r} 0 0 1 ${-r},${r} h${-(w - 2 * r)} a${r},${r} 0 0 1 ${-r},${-r} Z`;
  }

  /** The unfiltered month's bar, for the charts that rise from a baseline. */
  function ghostPath(i: number, x: number, baseY: number, height: (g: MonthBucket) => number): string {
    const g = ghosts?.[i];
    if (!g || !barLayout) return "";
    const h = height(g);
    return barPath(x, baseY - h, barLayout.barW, h, true, Math.min(4, barLayout.barW / 2, h));
  }

  // ---- P&L bars (diverging around zero) ----
  const PNL_H = 190;
  const PNL_PAD_TOP = 24;
  const PNL_PAD_BOTTOM = 34;

  interface PnlBar extends MonthBucket {
    x: number;
    y: number;
    w: number;
    h: number;
    up: boolean;
    path: string;
    labelY: number;
    ghost: string;
    ghostLabelY: number;
  }

  /** At least this tall when the scale is set by the unfiltered months, so a
   *  small in-range month still shows next to a large one. */
  const MIN_COMPARE_BAR = 3;

  const pnlBars = $derived.by((): { bars: PnlBar[]; zeroY: number } | null => {
    if (!months.length || !barLayout) return null;
    const { barW, xs } = barLayout;
    const plotH = PNL_H - PNL_PAD_TOP - PNL_PAD_BOTTOM;
    const zeroY = PNL_PAD_TOP + plotH * 0.6;
    const maxUp = Math.max(0, ...scaleMonths.map((m) => Math.max(m.total, 0)));
    const maxDown = Math.max(0, ...scaleMonths.map((m) => Math.max(-m.total, 0)));
    const upScale = (plotH * 0.6) / (maxUp || 1);
    const downScale = (plotH * 0.4) / (maxDown || 1);

    const out: PnlBar[] = months.map((m, i) => {
      const x = xs[i];
      const up = m.total >= 0;
      let h = Math.abs(up ? m.total * upScale : m.total * downScale);
      if (ghosts && m.total !== 0) h = Math.max(MIN_COMPARE_BAR, h);
      const y = up ? zeroY - h : zeroY;
      const r = Math.min(4, barW / 2, h);
      const g = ghosts?.[i];
      const gUp = (g?.total ?? 0) >= 0;
      const gh = g ? Math.abs(gUp ? g.total * upScale : g.total * downScale) : 0;
      const gy = gUp ? zeroY - gh : zeroY;
      return {
        ...m,
        x,
        y,
        w: barW,
        h,
        up,
        path: barPath(x, y, barW, h, up, r),
        labelY: m.trades === 0 && ghosts ? zeroY - 6 : up ? y - 6 : y + h + 12,
        ghost: g ? barPath(x, gy, barW, gh, gUp, Math.min(4, barW / 2, gh)) : "",
        ghostLabelY: gUp ? gy - 6 : gy + gh + 12,
      };
    });
    return { bars: out, zeroY };
  });

  // ---- trade-count bars (magnitude only, single hue, rise from a
  // baseline of 0 -- never negative) ----
  const TRADES_H = 130;
  const TRADES_PAD_TOP = 22;
  const TRADES_PAD_BOTTOM = 22;

  interface TradesBar extends MonthBucket {
    x: number;
    y: number;
    w: number;
    h: number;
    path: string;
    ghost: string;
  }

  const tradesBars = $derived.by((): { bars: TradesBar[]; baseY: number } | null => {
    if (!months.length || !barLayout) return null;
    const { barW, xs } = barLayout;
    const plotH = TRADES_H - TRADES_PAD_TOP - TRADES_PAD_BOTTOM;
    const baseY = TRADES_H - TRADES_PAD_BOTTOM;
    const maxTrades = Math.max(1, ...scaleMonths.map((m) => m.trades));
    const scale = plotH / maxTrades;

    const out: TradesBar[] = months.map((m, i) => {
      const x = xs[i];
      const h = m.trades * scale;
      const y = baseY - h;
      const r = Math.min(4, barW / 2, h);
      return { ...m, x, y, w: barW, h, path: barPath(x, y, barW, h, true, r), ghost: ghostPath(i, x, baseY, (g) => g.trades * scale) };
    });
    return { bars: out, baseY };
  });

  // ---- wins & losses: each month's winners added up above the zero line,
  // its losers below, on one scale, with a dot at the net (the same figure
  // as the P&L chart). Each side is only as tall as its biggest month. ----
  const WL_H = 210;
  const WL_PAD_TOP = 24;
  const WL_PAD_BOTTOM = 52;

  interface WLBar extends MonthBucket {
    x: number;
    w: number;
    upPath: string;
    downPath: string;
    upY: number;
    downEnd: number;
    netY: number;
    ghostUp: string;
    ghostDown: string;
  }

  const wlBars = $derived.by((): { bars: WLBar[]; zeroY: number } | null => {
    if (!months.length || !barLayout || !rrStats) return null;
    const { barW, xs } = barLayout;
    const plotH = WL_H - WL_PAD_TOP - WL_PAD_BOTTOM;
    const maxWon = Math.max(0, ...scaleMonths.map((m) => m.won ?? 0));
    const maxLost = Math.max(0, ...scaleMonths.map((m) => m.lost ?? 0));
    const scale = plotH / (maxWon + maxLost || 1);
    const zeroY = WL_PAD_TOP + maxWon * scale;
    const r = (h: number) => Math.min(4, barW / 2, h);
    const out: WLBar[] = months.map((m, i) => {
      const x = xs[i];
      const hu = (m.won ?? 0) * scale;
      const hd = (m.lost ?? 0) * scale;
      const g = ghosts?.[i];
      const gu = (g?.won ?? 0) * scale;
      const gd = (g?.lost ?? 0) * scale;
      return {
        ...m,
        x,
        w: barW,
        upPath: barPath(x, zeroY - hu, barW, hu, true, r(hu)),
        downPath: barPath(x, zeroY, barW, hd, false, r(hd)),
        upY: zeroY - hu,
        downEnd: zeroY + hd,
        netY: zeroY - ((m.won ?? 0) - (m.lost ?? 0)) * scale,
        ghostUp: g ? barPath(x, zeroY - gu, barW, gu, true, r(gu)) : "",
        ghostDown: g ? barPath(x, zeroY, barW, gd, false, r(gd)) : "",
      };
    });
    return { bars: out, zeroY };
  });
  const totalWon = $derived(months.reduce((a, m) => a + (m.won ?? 0), 0));
  const totalLost = $derived(months.reduce((a, m) => a + (m.lost ?? 0), 0));
  const totalWinN = $derived(months.reduce((a, m) => a + (m.winN ?? 0), 0));
  const totalLossN = $derived(months.reduce((a, m) => a + (m.lossN ?? 0), 0));

  // ---- win-rate bars (always 0-100%, a fixed scale rather than one that
  // floats with the data -- a 60% month should always read the same height
  // whichever months happen to be in view) ----
  const WIN_H = 130;
  const WIN_PAD_TOP = 22;
  const WIN_PAD_BOTTOM = 22;
  // The reference line and the green/red split both sit at this rate, not
  // 50% -- a lower bar with a solid overall edge (big winners, frequent
  // small losers) is still "winning" by this book, not just literally
  // batting above half.
  const WIN_RATE_THRESHOLD = 30;

  interface WinBar extends MonthBucket {
    x: number;
    y: number;
    w: number;
    h: number;
    up: boolean;
    path: string;
    ghost: string;
  }

  const winBars = $derived.by((): { bars: WinBar[]; refY: number } | null => {
    if (!months.length || !barLayout || !winRates) return null;
    const { barW, xs } = barLayout;
    const plotH = WIN_H - WIN_PAD_TOP - WIN_PAD_BOTTOM;
    const baseY = WIN_H - WIN_PAD_BOTTOM;
    const refY = WIN_PAD_TOP + plotH * (1 - WIN_RATE_THRESHOLD / 100);

    const out: WinBar[] = months.map((m, i) => {
      const x = xs[i];
      const rate = m.winRate ?? 0;
      const up = rate >= WIN_RATE_THRESHOLD;
      const h = (rate / 100) * plotH;
      const y = baseY - h;
      const r = Math.min(4, barW / 2, h);
      const ghost = ghostPath(i, x, baseY, (g) => ((g.winRate ?? 0) / 100) * plotH);
      return { ...m, x, y, w: barW, h, up, path: barPath(x, y, barW, h, true, r), ghost };
    });
    return { bars: out, refY };
  });

  // ---- avg R:R bars (avg win / avg loss has no natural cap the way a
  // percentage does, so the scale floats to the tallest month with some
  // headroom rather than a fixed 0-100 -- the reference line stays pinned
  // at 1.0x, i.e. avg win == avg loss, regardless of where that puts it) ----
  const RR_H = 130;
  const RR_PAD_TOP = 22;
  const RR_PAD_BOTTOM = 22;
  const RR_REF = 1;

  interface RRBar extends MonthBucket {
    x: number;
    y: number;
    w: number;
    h: number;
    up: boolean;
    path: string;
    ghost: string;
  }

  const rrBars = $derived.by((): { bars: RRBar[]; refY: number } | null => {
    if (!months.length || !barLayout || !rrStats) return null;
    const { barW, xs } = barLayout;
    const plotH = RR_H - RR_PAD_TOP - RR_PAD_BOTTOM;
    const baseY = RR_H - RR_PAD_BOTTOM;
    const maxRR = Math.max(RR_REF, ...scaleMonths.map((m) => m.rr ?? 0));
    const scale = plotH / (maxRR * 1.18);
    const refY = baseY - RR_REF * scale;

    const out: RRBar[] = months.map((m, i) => {
      const x = xs[i];
      const rr = m.rr ?? 0;
      const up = m.rr !== null && m.rr >= RR_REF;
      const h = rr * scale;
      const y = baseY - h;
      const r = Math.min(4, barW / 2, h);
      const ghost = ghostPath(i, x, baseY, (g) => (g.rr ?? 0) * scale);
      return { ...m, x, y, w: barW, h, up, path: barPath(x, y, barW, h, true, r), ghost };
    });
    return { bars: out, refY };
  });

  // Hovering a month bar in either chart highlights that month in BOTH
  // (dims the rest) and shows both tooltips -- comparing P&L to trade count
  // for one month then needs a single hover, not two. Keyed by index into
  // `months` rather than by bar object, since that's the one thing both
  // charts' bars share.
  let hoveredIndex = $state<number | null>(null);

  // Switching between Charts and Table swaps out whichever element was
  // hovered without a mouseleave necessarily firing on it first (its row
  // or bar just vanishes), which would otherwise leave a stale highlight
  // pinned on both this panel and the synced index chart.
  $effect(() => {
    view;
    hoveredIndex = null;
    onHoverMonth?.(null);
  });

  let pnlBox: HTMLDivElement | undefined = $state();
  let tradesBox: HTMLDivElement | undefined = $state();
  let winBox: HTMLDivElement | undefined = $state();
  let wlBox: HTMLDivElement | undefined = $state();
  let rrBox: HTMLDivElement | undefined = $state();
  let miniBox: HTMLDivElement | undefined = $state();
  let pnlBarEls: (SVGPathElement | undefined)[] = [];
  let tradesBarEls: (SVGPathElement | undefined)[] = [];
  let winBarEls: (SVGPathElement | undefined)[] = [];
  let wlBarEls: (SVGPathElement | undefined)[] = [];
  let rrBarEls: (SVGPathElement | undefined)[] = [];
  let miniBarEls: (SVGRectElement | undefined)[] = [];

  function barOpacity(i: number): number {
    return hoveredIndex === null || hoveredIndex === i ? 1 : 0.32;
  }

  function setHoveredIndex(i: number | null) {
    hoveredIndex = i;
    onHoverMonth?.(i === null ? null : months[i].key);
  }

  // Clicking a month drills into it on whichever page monthLink points at --
  // Transactions by default, or wherever the caller passed instead. New tab
  // so this page (and its current hover state) stays put behind it.
  function openMonth(key: string) {
    window.open(monthLink(key), "_blank");
  }

  function tooltipPos(box: HTMLDivElement | undefined, bar: SVGGraphicsElement | undefined) {
    if (!box || !bar) return null;
    const barRect = bar.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    return { x: barRect.left + barRect.width / 2 - boxRect.left, y: barRect.top - boxRect.top - 10 };
  }

  const pnlTooltip = $derived(hoveredIndex === null ? null : tooltipPos(pnlBox, pnlBarEls[hoveredIndex]));
  const tradesTooltip = $derived(hoveredIndex === null ? null : tooltipPos(tradesBox, tradesBarEls[hoveredIndex]));
  const winTooltip = $derived(hoveredIndex === null ? null : tooltipPos(winBox, winBarEls[hoveredIndex]));
  const wlTooltip = $derived(hoveredIndex === null ? null : tooltipPos(wlBox, wlBarEls[hoveredIndex]));
  const rrTooltip = $derived(hoveredIndex === null ? null : tooltipPos(rrBox, rrBarEls[hoveredIndex]));
  const miniTooltip = $derived(hoveredIndex === null ? null : tooltipPos(miniBox, miniBarEls[hoveredIndex]));
</script>

{#snippet hoverBands(height: number)}
  <!-- One column per month, the whole chart's height: hovering it lights
       that month in every chart, clicking opens it. -->
  {#each months as m, i (m.key)}
    <rect
      class="hover-band"
      class:active={hoveredIndex === i}
      class:flip={flipAt[i]}
      x={barLayout!.xs[i] - BAR_GAP / 2}
      y={0}
      width={barLayout!.barW + BAR_GAP}
      {height}
      onmousemove={() => setHoveredIndex(i)}
      onclick={() => openMonth(m.key)}
    ><title>Open {m.label} in Transactions</title></rect>
  {/each}
{/snippet}

<div class="panel">
  <div class="hd">
    <div class="hd-left">
      <div class="eyebrow">By month</div>
      <div class="title">Monthly P&amp;L &amp; {unit} count</div>
      <div class="caption">{caption}</div>
    </div>
    <div class="hd-mid">
      {@render controls?.()}
      <SegToggle
        options={[
          { label: "Charts", value: "charts" },
          { label: "Table", value: "table" },
        ]}
        active={view}
        onChange={(v) => onViewChange?.(v as "charts" | "table")}
      />
    </div>
    <div class="hd-right">
      <div class="val {toneOf(grandTotal)}">
        {fmtMoney(grandTotal, currency)}{#if ghosts}<span class="of">{` of ${fmtMoney(ghostTotal, currency)}`}</span>{/if}
      </div>
      <div class="sub">
        {totalTrades}{ghosts ? ` of ${ghostTrades}` : ""} {totalTrades === 1 && !ghosts ? unit : unitPlural}{overallWinRate !== null
          ? ` · ${overallWinRate.toFixed(0)}% win rate`
          : ""}{overallRR !== null ? ` · ${overallRR.toFixed(1)}R avg R:R` : ""}
      </div>
    </div>
  </div>

  {@render banner?.({ flips: flipCount })}
  {#if ghosts && view === "charts"}
    <div class="legend">
      <span class="swatch in"></span>Kept<span class="swatch all"></span>All {unitPlural}
    </div>
  {/if}

  {#if !pnlBars || !tradesBars || !barLayout}
    <div class="empty">No realizing trades in this statement period.</div>
  {:else if view === "table"}
    <div class="mini-strip" bind:this={miniBox} onmouseleave={() => setHoveredIndex(null)}>
      <svg class="bars-svg" viewBox="0 0 {CHART_W} {MINI_H}" preserveAspectRatio="xMidYMid meet">
        {@render hoverBands(MINI_H)}
        <line class="base-line" x1={PAD_L} y1={MINI_H / 2} x2={CHART_W - PAD_R} y2={MINI_H / 2} />
        {#if miniBars}
          {#each miniBars as bar, i (months[i].key)}
            <rect
              x={bar.x}
              y={bar.y}
              width={bar.w}
              height={bar.h}
              rx="1.5"
              fill={bar.up ? "var(--up)" : "var(--dn)"}
              style="opacity:{barOpacity(i)}; pointer-events:none"
              bind:this={miniBarEls[i]}
            />
          {/each}
        {/if}
      </svg>
      {#if hoveredIndex !== null && miniTooltip}
        <div class="tooltip show" style="left:{miniTooltip.x}px; top:{miniTooltip.y}px">
          <div class="t-month">{months[hoveredIndex].label}</div>
          <div class="t-val {toneOf(months[hoveredIndex].total)}">{fmtMoney(months[hoveredIndex].total, currency)}</div>
        </div>
      {/if}
    </div>
    <div class="body table-body">
      <table class="score-table">
        <thead>
          <tr>
            <th>Month</th>
            <th class="num">P&amp;L</th>
            <th class="num">{unitCountLabel}</th>
            {#if winRates}<th class="num">Win rate</th>{/if}
            {#if rrStats}<th class="num">Won</th><th class="num">Lost</th><th class="num">Avg R:R</th>{/if}
            {#if streaks}
              <th class="num">Max win streak</th>
              <th class="num">Max loss streak</th>
            {/if}
          </tr>
        </thead>
        <tbody>
          {#each monthOrderDesc as i (months[i].key)}
            {@const m = months[i]}
            <tr
              onclick={() => openMonth(m.key)}
              onmouseenter={() => setHoveredIndex(i)}
              onmouseleave={() => setHoveredIndex(null)}
              title="Open {m.label} in Transactions"
            >
              <td class="month-cell">{m.label}</td>
              <td class="num">
                <div class="pnl-cell">
                  <div class="pnl-bar-track">
                    <div
                      class="pnl-bar-fill {m.total >= 0 ? 'pos' : 'neg'}"
                      style="width:{(Math.min(1, Math.abs(m.total) / maxAbsTotal) * 50).toFixed(1)}%"
                    ></div>
                  </div>
                  <span class="pnl-val {toneOf(m.total)}">{isEmpty(m) ? EM_DASH : fmtMoney(m.total, currency)}</span>
                </div>
              </td>
              <td class="num tabular">{m.trades}</td>
              {#if winRates}
                <td class="num">
                  <div class="win-cell">
                    <div class="win-dot-track">
                      <div
                        class="win-dot-fill"
                        style="width:{m.winRate ?? 0}%; background:{m.winRate === null
                          ? 'var(--dim-35)'
                          : m.winRate >= WIN_RATE_THRESHOLD
                            ? 'var(--up)'
                            : 'var(--dn)'}"
                      ></div>
                    </div>
                    <span>{m.winRate === null ? EM_DASH : `${m.winRate.toFixed(0)}%`}</span>
                  </div>
                </td>
              {/if}
              {#if rrStats}
                <td class="num tabular">
                  {#if m.winN}<span class="pos">{fmtMoney(m.won ?? 0, currency)}</span> <span class="wl-n">{m.winN}</span>{:else}{EM_DASH}{/if}
                </td>
                <td class="num tabular">
                  {#if m.lossN}<span class="neg">{fmtMoney(-(m.lost ?? 0), currency)}</span> <span class="wl-n">{m.lossN}</span>{:else}{EM_DASH}{/if}
                </td>
                <td class="num">
                  <span class="rr-chip {m.rr === null ? 'none' : m.rr >= RR_REF ? 'hi' : 'lo'}">
                    {m.rr === null ? EM_DASH : `${m.rr.toFixed(1)}R`}
                  </span>
                </td>
              {/if}
              {#if streaks}
                <td class="num">
                  <span class="rr-chip {m.maxWinStreak ? 'hi' : 'none'}">
                    {m.maxWinStreak ? `${m.maxWinStreak}W` : EM_DASH}
                  </span>
                </td>
                <td class="num">
                  <span class="rr-chip {m.maxLossStreak ? 'lo' : 'none'}">
                    {m.maxLossStreak ? `${m.maxLossStreak}L` : EM_DASH}
                  </span>
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <div class="body">
      <div class="sub-title">Realized P&amp;L</div>
      <div class="bars-box" bind:this={pnlBox} onmouseleave={() => setHoveredIndex(null)}>
        <svg class="bars-svg" viewBox="0 0 {CHART_W} {PNL_H}" preserveAspectRatio="xMidYMid meet">
          {@render hoverBands(PNL_H)}
          <line class="zero-line" x1={PAD_L} y1={pnlBars.zeroY} x2={CHART_W - PAD_R} y2={pnlBars.zeroY} />
          {#each pnlBars.bars as bar, i (bar.key)}
            {#if bar.ghost}<path class="ghost" d={bar.ghost} style="opacity:{barOpacity(i)}" />{/if}
            <path
              class="bar-rect"
              d={bar.path}
              fill={bar.up ? "var(--up)" : "var(--dn)"}
              style="opacity:{barOpacity(i)}"
              bind:this={pnlBarEls[i]}
            />
            {#if barLayout.showValueLabels}
              <text class="bar-label" x={bar.x + bar.w / 2} y={bar.labelY} text-anchor="middle">
                {isEmpty(bar) ? EM_DASH : fmtMoney(bar.total, currency)}
              </text>
              {#if flipAt[i] && ghosts}
                <text class="bar-label muted" x={bar.x + bar.w / 2} y={bar.ghostLabelY} text-anchor="middle">
                  all {fmtMoney(ghosts[i].total, currency)}
                </text>
              {/if}
            {/if}
            {#if i % barLayout.monthLabelEvery === 0}
              <text class="bar-month" class:flip={flipAt[i]} x={bar.x + bar.w / 2} y={PNL_H - 6} text-anchor="middle">
                {monthTick(i)}
              </text>
            {/if}
          {/each}
        </svg>
        {#if hoveredIndex !== null && pnlTooltip}
          <div class="tooltip show" style="left:{pnlTooltip.x}px; top:{pnlTooltip.y}px">
            <div class="t-month">{months[hoveredIndex].label}</div>
            <div class="t-val {toneOf(months[hoveredIndex].total)}">{fmtMoney(months[hoveredIndex].total, currency)}</div>
            <div class="t-sub">
              {months[hoveredIndex].trades} {months[hoveredIndex].trades === 1 ? unit : unitPlural}{ghosts ? " kept" : ""}
            </div>
            {#if ghosts}
              {@const g = ghosts[hoveredIndex]}
              {@const outside = g.total - months[hoveredIndex].total}
              <div class="t-row t-sep"><span>All of {g.label.split(" ")[0]}</span><b class={toneOf(g.total)}>{fmtMoney(g.total, currency)}</b></div>
              <div class="t-sub">{g.trades} {g.trades === 1 ? unit : unitPlural}</div>
              <div class="t-row"><span>Filtered out</span><b class={toneOf(outside)}>{fmtMoney(outside, currency)}</b></div>
              <div class="t-sub">{g.trades - months[hoveredIndex].trades} {g.trades - months[hoveredIndex].trades === 1 ? unit : unitPlural}</div>
            {/if}
          </div>
        {/if}
      </div>
    </div>

    <div class="divider"></div>

    <div class="body">
      <div class="sub-title">{unitCountLabel}</div>
      <div class="bars-box" bind:this={tradesBox} onmouseleave={() => setHoveredIndex(null)}>
        <svg class="bars-svg" viewBox="0 0 {CHART_W} {TRADES_H}" preserveAspectRatio="xMidYMid meet">
          {@render hoverBands(TRADES_H)}
          <line class="base-line" x1={PAD_L} y1={tradesBars.baseY} x2={CHART_W - PAD_R} y2={tradesBars.baseY} />
          {#each tradesBars.bars as bar, i (bar.key)}
            {#if bar.ghost}<path class="ghost" d={bar.ghost} style="opacity:{barOpacity(i)}" />{/if}
            <path
              class="bar-rect"
              d={bar.path}
              fill="var(--accent)"
              style="opacity:{barOpacity(i)}"
              bind:this={tradesBarEls[i]}
            />
            {#if barLayout.showValueLabels}
              <text class="bar-label muted" x={bar.x + bar.w / 2} y={bar.y - 6} text-anchor="middle">
                {bar.trades}
              </text>
            {/if}
            {#if i % barLayout.monthLabelEvery === 0}
              <text class="bar-month" class:flip={flipAt[i]} x={bar.x + bar.w / 2} y={TRADES_H - 6} text-anchor="middle">
                {monthTick(i)}
              </text>
            {/if}
          {/each}
        </svg>
        {#if hoveredIndex !== null && tradesTooltip}
          <div class="tooltip show" style="left:{tradesTooltip.x}px; top:{tradesTooltip.y}px">
            <div class="t-month">{months[hoveredIndex].label}</div>
            <div class="t-val neutral">
              {months[hoveredIndex].trades} {months[hoveredIndex].trades === 1 ? unit : unitPlural}
            </div>
          </div>
        {/if}
      </div>
    </div>

    {#if wlBars}
      <div class="divider"></div>

      <div class="body">
        <div class="sub-title wl-title">
          <span>Wins &amp; losses <span class="agg">— total won above the line, total lost below; the dot is the net</span></span>
          <span class="wl-legend">
            <span class="wl-key"><span class="wl-sw up"></span>Won {fmtMoney(totalWon, currency)} · {totalWinN}</span>
            <span class="wl-key"><span class="wl-sw dn"></span>Lost {fmtMoney(-totalLost, currency)} · {totalLossN}</span>
            <span class="wl-key"><span class="wl-dot"></span>Net</span>
          </span>
        </div>
        <div class="bars-box" bind:this={wlBox} onmouseleave={() => setHoveredIndex(null)}>
          <svg class="bars-svg" viewBox="0 0 {CHART_W} {WL_H}" preserveAspectRatio="xMidYMid meet">
            {@render hoverBands(WL_H)}
            {#each wlBars.bars as bar, i (bar.key)}
              {#if bar.ghostUp}<path class="ghost" d={bar.ghostUp} style="opacity:{barOpacity(i)}" />{/if}
              {#if bar.ghostDown}<path class="ghost" d={bar.ghostDown} style="opacity:{barOpacity(i)}" />{/if}
              <path class="bar-rect" d={bar.upPath} fill="var(--up)" style="opacity:{barOpacity(i)}" bind:this={wlBarEls[i]} />
              <path class="bar-rect" d={bar.downPath} fill="var(--dn)" style="opacity:{barOpacity(i)}" />
            {/each}
            <line class="zero-line" x1={PAD_L} y1={wlBars.zeroY} x2={CHART_W - PAD_R} y2={wlBars.zeroY} />
            {#each wlBars.bars as bar, i (bar.key)}
              {#if bar.winN || bar.lossN}
                <circle class="wl-net" cx={bar.x + bar.w / 2} cy={bar.netY} r="4" style="opacity:{barOpacity(i)}" />
              {/if}
              {#if barLayout.showValueLabels && !isEmpty(bar)}
                <text class="bar-label" x={bar.x + bar.w / 2} y={bar.upY - 9} text-anchor="middle">
                  {bar.winN ? fmtMoney(bar.won ?? 0, currency) : "$0"}
                </text>
                <text class="bar-label" x={bar.x + bar.w / 2} y={bar.downEnd + 16} text-anchor="middle">
                  {bar.lossN ? fmtMoney(-(bar.lost ?? 0), currency) : "$0"}
                </text>
              {/if}
              {#if i % barLayout.monthLabelEvery === 0}
                <text class="bar-month" class:flip={flipAt[i]} x={bar.x + bar.w / 2} y={WL_H - 22} text-anchor="middle">
                  {monthTick(i)}
                </text>
                {#if barLayout.showValueLabels}
                  <text class="wl-count" x={bar.x + bar.w / 2} y={WL_H - 6} text-anchor="middle"
                    ><tspan class="up">{bar.winN}W</tspan> · <tspan class="dn">{bar.lossN}L</tspan></text
                  >
                {/if}
              {/if}
            {/each}
          </svg>
          {#if hoveredIndex !== null && wlTooltip}
            {@const m = months[hoveredIndex]}
            <div class="tooltip show" style="left:{wlTooltip.x}px; top:{wlTooltip.y}px">
              <div class="t-month">{m.label}</div>
              <div class="t-row"><span>Won · {m.winN} {m.winN === 1 ? unit : unitPlural}</span><b class="pos">{fmtMoney(m.won ?? 0, currency)}</b></div>
              <div class="t-row"><span>Lost · {m.lossN} {m.lossN === 1 ? unit : unitPlural}</span><b class="neg">{fmtMoney(-(m.lost ?? 0), currency)}</b></div>
              <div class="t-row t-sep"><span>Net</span><b class={toneOf(m.total)}>{fmtMoney(m.total, currency)}</b></div>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    {#if winBars}
      <div class="divider"></div>

      <div class="body">
        <div class="sub-title">
          Win rate <span class="agg">— share of that month's {unitPlural} closed profitably</span>
        </div>
        <div class="bars-box" bind:this={winBox} onmouseleave={() => setHoveredIndex(null)}>
          <svg class="bars-svg" viewBox="0 0 {CHART_W} {WIN_H}" preserveAspectRatio="xMidYMid meet">
            {@render hoverBands(WIN_H)}
            <line class="ref-line" x1={PAD_L} y1={winBars.refY} x2={CHART_W - PAD_R} y2={winBars.refY} />
            {#each winBars.bars as bar, i (bar.key)}
              {#if bar.ghost}<path class="ghost" d={bar.ghost} style="opacity:{barOpacity(i)}" />{/if}
              <path
                class="bar-rect"
                d={bar.path}
                fill={bar.winRate === null ? "var(--dim-35)" : bar.up ? "var(--up)" : "var(--dn)"}
                style="opacity:{barOpacity(i)}"
                bind:this={winBarEls[i]}
              />
              {#if barLayout.showValueLabels}
                <text
                  class="bar-label"
                  x={bar.x + bar.w / 2}
                  y={bar.y - 6}
                  text-anchor="middle"
                  fill={bar.winRate === null ? "var(--dim-45)" : bar.up ? "var(--up)" : "var(--dn)"}
                >
                  {bar.winRate === null ? EM_DASH : `${bar.winRate.toFixed(0)}%`}
                </text>
              {/if}
              {#if i % barLayout.monthLabelEvery === 0}
                <text class="bar-month" class:flip={flipAt[i]} x={bar.x + bar.w / 2} y={WIN_H - 6} text-anchor="middle">
                {monthTick(i)}
                </text>
              {/if}
            {/each}
            <text class="ref-label" x={CHART_W - PAD_R} y={winBars.refY - 4} text-anchor="end">
              {WIN_RATE_THRESHOLD}% line
            </text>
          </svg>
          {#if hoveredIndex !== null && winTooltip}
            <div class="tooltip show" style="left:{winTooltip.x}px; top:{winTooltip.y}px">
              <div class="t-month">{months[hoveredIndex].label}</div>
              <div class="t-val {months[hoveredIndex].winRate === null ? '' : months[hoveredIndex].winRate! >= WIN_RATE_THRESHOLD ? 'pos' : 'neg'}">
                {months[hoveredIndex].winRate === null ? EM_DASH : `${months[hoveredIndex].winRate!.toFixed(0)}%`}
              </div>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    {#if rrBars}
      <div class="divider"></div>

      <div class="body">
        <div class="sub-title">
          Avg R:R <span class="agg">— that month's average winning {unit} ÷ average losing {unit}</span>
        </div>
        <div class="bars-box" bind:this={rrBox} onmouseleave={() => setHoveredIndex(null)}>
          <svg class="bars-svg" viewBox="0 0 {CHART_W} {RR_H}" preserveAspectRatio="xMidYMid meet">
            {@render hoverBands(RR_H)}
            <line class="ref-line" x1={PAD_L} y1={rrBars.refY} x2={CHART_W - PAD_R} y2={rrBars.refY} />
            {#each rrBars.bars as bar, i (bar.key)}
              {#if bar.ghost}<path class="ghost" d={bar.ghost} style="opacity:{barOpacity(i)}" />{/if}
              <path
                class="bar-rect"
                d={bar.path}
                fill={bar.rr === null ? "var(--dim-35)" : bar.up ? "var(--up)" : "var(--dn)"}
                style="opacity:{barOpacity(i)}"
                bind:this={rrBarEls[i]}
              />
              {#if barLayout.showValueLabels}
                <text
                  class="bar-label"
                  x={bar.x + bar.w / 2}
                  y={bar.y - 6}
                  text-anchor="middle"
                  fill={bar.rr === null ? "var(--dim-45)" : bar.up ? "var(--up)" : "var(--dn)"}
                >
                  {bar.rr === null ? EM_DASH : `${bar.rr.toFixed(1)}R`}
                </text>
              {/if}
              {#if i % barLayout.monthLabelEvery === 0}
                <text class="bar-month" class:flip={flipAt[i]} x={bar.x + bar.w / 2} y={RR_H - 6} text-anchor="middle">
                {monthTick(i)}
                </text>
              {/if}
            {/each}
            <text class="ref-label" x={CHART_W - PAD_R} y={rrBars.refY - 4} text-anchor="end">
              1.0R line
            </text>
          </svg>
          {#if hoveredIndex !== null && rrTooltip}
            <div class="tooltip show" style="left:{rrTooltip.x}px; top:{rrTooltip.y}px">
              <div class="t-month">{months[hoveredIndex].label}</div>
              <div class="t-val {months[hoveredIndex].rr === null ? '' : months[hoveredIndex].rr! >= RR_REF ? 'pos' : 'neg'}">
                {months[hoveredIndex].rr === null ? EM_DASH : `${months[hoveredIndex].rr!.toFixed(1)}R`}
              </div>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    <div class="divider"></div>

    <div class="body">
      <div class="tiles">
        {#each months as m (m.key)}
          <button class="tile" onclick={() => openMonth(m.key)} title="Open {m.label} in Transactions">
            <div class="tile-month">{m.label}</div>
            <div class="tile-val {toneOf(m.total)}">{isEmpty(m) ? EM_DASH : fmtMoney(m.total, currency)}</div>
            <div class="tile-trades">{m.trades} {m.trades === 1 ? unit : unitPlural}</div>
            {#if m.winRate !== null || m.rr !== null || m.maxWinStreak || m.maxLossStreak}
              <div class="tile-stats">
                {#if m.winRate !== null}
                  <div class="tile-win {m.winRate >= WIN_RATE_THRESHOLD ? 'hi' : 'lo'}" title="Win rate">
                    <span class="dot"></span>{m.winRate.toFixed(0)}% win
                  </div>
                {/if}
                {#if m.rr !== null}
                  <div class="tile-rr {m.rr >= RR_REF ? 'hi' : 'lo'}" title="Avg R:R">
                    <span class="dot"></span>{m.rr.toFixed(1)}R avg
                  </div>
                {/if}
                {#if m.maxWinStreak}
                  <div class="tile-win hi" title="Max consecutive wins">
                    <span class="dot"></span>{m.maxWinStreak}W streak
                  </div>
                {/if}
                {#if m.maxLossStreak}
                  <div class="tile-rr lo" title="Max consecutive losses">
                    <span class="dot"></span>{m.maxLossStreak}L streak
                  </div>
                {/if}
              </div>
            {/if}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
  }
  .hd {
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px 22px;
    border-bottom: 1px solid var(--border-05);
  }
  .hd-mid {
    margin-left: auto;
    padding-top: 1px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .hd-left {
    /* Shrinks (the caption wraps) before the total drops to its own row. */
    flex: 1 1 220px;
    min-width: 0;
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
  .caption {
    font-size: var(--text-2xs);
    color: var(--dim-45);
    letter-spacing: 0.01em;
    margin-top: 2px;
  }
  .hd-right {
    text-align: right;
    flex: none;
  }
  .hd-right .val {
    font-size: var(--text-2lg);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
  }
  .hd-right .val.pos {
    color: var(--up);
  }
  .hd-right .val.neg {
    color: var(--dn);
  }
  .hd-right .val .of {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    color: var(--dim-45);
  }
  .hd-right .sub {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }

  .mini-strip {
    position: relative;
    padding: 10px 22px 2px;
  }

  .table-body {
    padding-top: 8px;
    overflow-x: auto;
  }
  .score-table {
    width: 100%;
    border-collapse: collapse;
  }
  .score-table th {
    text-align: left;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--dim-45);
    padding: 6px 10px;
    border-bottom: 1px solid var(--border-08);
    white-space: nowrap;
  }
  .score-table th.num,
  .score-table td.num {
    text-align: right;
  }
  .score-table td {
    padding: 7px 10px;
    font-size: var(--text-sm);
    border-bottom: 1px solid var(--border-05);
    vertical-align: middle;
  }
  .score-table td.tabular {
    font-variant-numeric: tabular-nums;
  }
  .score-table tbody tr {
    cursor: pointer;
  }
  .score-table tbody tr:hover td {
    background: var(--surface-02);
  }
  .score-table .month-cell {
    font-weight: var(--weight-semibold);
    white-space: nowrap;
  }
  .pnl-cell {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .pnl-bar-track {
    width: 64px;
    height: 6px;
    border-radius: 3px;
    background: var(--surface-06);
    position: relative;
    overflow: hidden;
    flex: none;
  }
  .pnl-bar-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 3px;
  }
  .pnl-bar-fill.pos {
    background: var(--up);
    left: 50%;
  }
  .pnl-bar-fill.neg {
    background: var(--dn);
    right: 50%;
  }
  .pnl-val {
    font-variant-numeric: tabular-nums;
    font-weight: var(--weight-semibold);
    width: 74px;
    text-align: right;
  }
  .pnl-val.pos {
    color: var(--up);
  }
  .pnl-val.neg {
    color: var(--dn);
  }
  .win-cell {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }
  .win-dot-track {
    width: 30px;
    height: 5px;
    border-radius: 3px;
    background: var(--surface-06);
    overflow: hidden;
  }
  .win-dot-fill {
    height: 100%;
    border-radius: 3px;
  }
  .rr-chip {
    display: inline-block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
    padding: 2px 7px;
    border-radius: var(--radius-pill);
  }
  .rr-chip.hi {
    color: var(--up);
    background: var(--up-bg);
  }
  .rr-chip.lo {
    color: var(--dn);
    background: var(--dn-bg);
  }
  .rr-chip.none {
    color: var(--dim-45);
    background: var(--surface-04);
  }

  .body {
    padding: 14px 22px 18px;
  }
  .sub-title {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
    margin-bottom: 4px;
  }
  .wl-title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .wl-legend {
    display: inline-flex;
    gap: 12px;
    font-weight: var(--weight-medium);
    letter-spacing: normal;
    text-transform: none;
    color: var(--dim-70);
  }
  .wl-key {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-variant-numeric: tabular-nums;
  }
  .wl-sw {
    width: 10px;
    height: 10px;
    border-radius: 3px;
  }
  .wl-sw.up {
    background: var(--up);
  }
  .wl-sw.dn {
    background: var(--dn);
  }
  .wl-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--text);
    box-shadow: 0 0 0 1.5px var(--surface);
  }
  .wl-net {
    fill: var(--text);
    stroke: var(--surface);
    stroke-width: 2;
    pointer-events: none;
  }
  .wl-count {
    font-size: 10px;
    font-weight: var(--weight-semibold);
    fill: var(--dim-55);
  }
  .wl-count .up {
    fill: var(--up);
  }
  .wl-count .dn {
    fill: var(--dn);
  }
  .score-table .pos {
    color: var(--up);
  }
  .score-table .neg {
    color: var(--dn);
  }
  .wl-n {
    font-size: 10px;
    color: var(--dim-55);
  }
  .sub-title .agg {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    text-transform: none;
    letter-spacing: 0;
    color: var(--dim-45);
  }
  .divider {
    height: 1px;
    margin: 0 22px;
    background: var(--border-05);
  }

  .bars-box {
    position: relative;
  }
  .bars-svg {
    width: 100%;
    height: auto;
    display: block;
    overflow: visible;
  }
  .bar-label,
  .bar-month,
  .ref-label {
    pointer-events: none;
  }
  .bar-label {
    font-size: 10px;
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
    fill: var(--text);
  }
  .bar-label.muted {
    fill: var(--dim-55);
    font-weight: var(--weight-medium);
  }
  .bar-month {
    font-size: 10px;
    font-weight: var(--weight-medium);
    fill: var(--dim-45);
  }
  .bar-rect {
    transition: opacity 0.12s;
    pointer-events: none;
  }
  .hover-band {
    fill: transparent;
    cursor: pointer;
    transition: fill 0.12s;
  }
  .hover-band.flip {
    fill: color-mix(in srgb, var(--accent) 6%, transparent);
  }
  .hover-band.active {
    fill: var(--accent-bg);
  }
  .bar-month.flip {
    fill: var(--accent);
    font-weight: var(--weight-bold);
  }
  .ghost {
    fill: var(--surface-06);
    stroke: var(--border-18);
    stroke-width: 1;
    stroke-dasharray: 3 2;
    pointer-events: none;
    transition: opacity 0.12s;
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 10px 22px 0;
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .legend .swatch {
    width: 12px;
    height: 9px;
    border-radius: 2px;
  }
  .legend .swatch.in {
    background: var(--up);
  }
  .legend .swatch.all {
    margin-left: 10px;
    background: var(--surface-06);
    border: 1px dashed var(--border-18);
  }
  .zero-line {
    stroke: var(--border-12);
    stroke-width: 1;
  }
  .base-line {
    stroke: var(--border-05);
    stroke-width: 1;
  }
  .ref-line {
    stroke: var(--border-12);
    stroke-width: 1;
    stroke-dasharray: 3 3;
  }
  .ref-label {
    font-size: 9px;
    font-weight: var(--weight-medium);
    fill: var(--dim-45);
  }

  .tooltip {
    position: absolute;
    pointer-events: none;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 7px 10px;
    font-size: var(--text-xs);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
    transform: translate(-50%, -100%);
    white-space: nowrap;
    z-index: 5;
  }
  .tooltip .t-month {
    font-weight: var(--weight-semibold);
    color: var(--text);
    margin-bottom: 2px;
  }
  .tooltip .t-val {
    font-variant-numeric: tabular-nums;
    font-weight: var(--weight-semibold);
  }
  .tooltip .t-val.pos {
    color: var(--up);
  }
  .tooltip .t-val.neg {
    color: var(--dn);
  }
  .tooltip .t-val.neutral {
    color: var(--accent);
  }
  .tooltip .t-row {
    display: flex;
    justify-content: space-between;
    gap: 14px;
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
    margin-top: 4px;
  }
  .tooltip .t-row b.pos {
    color: var(--up);
  }
  .tooltip .t-row b.neg {
    color: var(--dn);
  }
  .tooltip .t-sep {
    border-top: 1px solid var(--border-08);
    padding-top: 5px;
    margin-top: 6px;
  }
  .tooltip .t-sub {
    color: var(--dim-45);
    font-size: var(--text-2xs);
    margin-top: 1px;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 8px;
  }
  .tile {
    padding: 12px 10px 11px;
    border-radius: var(--radius-md);
    background: var(--surface-02);
    border: 1px solid var(--border-05);
    font: inherit;
    text-align: left;
    cursor: pointer;
    width: 100%;
  }
  .tile:hover {
    background: var(--surface-04);
    border-color: var(--border-12);
  }
  .tile-month {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .tile-val {
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
    margin-top: 4px;
  }
  .tile-val.pos {
    color: var(--up);
  }
  .tile-val.neg {
    color: var(--dn);
  }
  .tile-trades {
    font-size: var(--text-2xs);
    color: var(--accent);
    font-weight: var(--weight-semibold);
    margin-top: 3px;
    font-variant-numeric: tabular-nums;
  }
  .tile-stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    margin-top: 2px;
  }
  .tile-win,
  .tile-rr {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  .tile-win .dot,
  .tile-rr .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex: none;
  }
  .tile-win.hi,
  .tile-rr.hi {
    color: var(--up);
  }
  .tile-win.hi .dot,
  .tile-rr.hi .dot {
    background: var(--up);
  }
  .tile-win.lo,
  .tile-rr.lo {
    color: var(--dn);
  }
  .tile-win.lo .dot,
  .tile-rr.lo .dot {
    background: var(--dn);
  }

  .empty {
    color: var(--dim-55);
    text-align: center;
    padding: 40px 0;
    font-size: var(--text-sm);
  }
</style>
