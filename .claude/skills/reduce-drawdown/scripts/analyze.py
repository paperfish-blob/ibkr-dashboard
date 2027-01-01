#!/usr/bin/env python3
"""What would have made the drawdown smaller: tests sizing and skipping rules
on the closed positions of this project's own API. Read-only.

    uv run python analyze.py                      every downloaded year
    uv run python analyze.py 2025-2026            trades opened in those years
    uv run python analyze.py 2026-06-01..2026-10-31
    uv run python analyze.py 2026 --capital 20000   drawdown as % of the account too

Rules only use what was known when each trade was opened. P&L is booked on
the day of each exit fill; Positions Simulate books a whole position on one
day, so the page's own figures are given beside each link.
"""
import argparse
import json
import re
import statistics
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from itertools import combinations
from pathlib import Path
from typing import Callable

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
MIN_TRADES = 20  # fewer in a year say nothing about that year
MIN_CHANGED = 10  # fewer trades changed say nothing about a rule
MIN_GAIN = 3  # points of drawdown an extra rule has to cut
DOWN = ("pullback", "correction", "downtrend", "crash", "rallyBelow200")


# ── Loading ───────────────────────────────────────────────────────────────

def get(base: str, path: str, timeout: int = 90):
    with urllib.request.urlopen(base + path, timeout=timeout) as r:
        return json.load(r)


def load_positions(base: str) -> tuple[dict, list[int]]:
    """Every downloaded year's positions, and the years whose statement holds
    another year's trades. Early in January IBKR can still answer "year to
    date" with last year, and "all" then counts last year twice; so those
    years are left out and the positions rebuilt from the others' trades, with
    the app's own code."""
    data = get(base, "/api/positions?period=all&carry_in=exclude")
    wrong = []
    newest = max(data["years_covered"], default=0)
    if newest:
        days = [l["trade_date"] for p in get(base, f"/api/positions?period={newest}")["positions"] for l in p["entry_legs"] + p["exit_legs"]]
        if any(d[:4] != str(newest) for d in days):
            wrong = [newest]
            sys.path.insert(0, str(ROOT / "src"))
            from ibkr_pnl.models import FlexResult
            from ibkr_pnl.positions import build_positions, filter_carry_in

            trades = [t for y in sorted(data["years_covered"], reverse=True) if y != newest for t in get(base, f"/api/history/{y}/raw")["trades"]]
            built = build_positions(FlexResult(ok=True, trades=trades))
            data["positions"] = [p.model_dump(mode="json") for p in filter_carry_in(built, "exclude")]
    return data, wrong


def num(x) -> float:
    return float(x or 0)


@dataclass(eq=False)
class Trade:
    symbol: str
    long: bool
    closed: bool
    day: str  # opened
    at: str  # "2026-06-01 09:31:00"
    exit_day: str
    exit_at: str
    pnl: float
    cost: float
    legs: list  # (day, realized P&L)
    ema: dict = field(default_factory=dict)  # n: QQQ above its n-day EMA
    breadth: dict = field(default_factory=dict)  # 50/200: % of stocks
    phase: str | None = None


def read_trade(p: dict) -> Trade:
    exits = [f"{l['trade_date']} {l['trade_time'] or '99'}" for l in p["exit_legs"]]
    return Trade(
        symbol=p["symbol"],
        long=p["direction"] == "long",
        closed=not p["is_open"] and bool(p["exit_date"]) and p["realized_pnl"] is not None,
        day=p["open_date"],
        at=f"{p['open_date']} {p['open_time'] or ''}",
        exit_day=p["exit_date"] or "",
        exit_at=max(exits, default=f"{p['exit_date']} 99"),
        pnl=num(p["realized_pnl"]),
        cost=sum(num(l["price"]) * abs(num(l["quantity"])) for l in p["entry_legs"]),
        legs=[(l["trade_date"], num(l["realized_pnl"])) for l in p["entry_legs"] + p["exit_legs"]],
    )


def before(keys: list[str], day: str) -> str | None:
    """The last session strictly before a day: what was known at entry. None
    past the end of the data, unless only a weekend sits in between."""
    i = bisect_left(keys, day) - 1
    if i < 0:
        return None
    if i == len(keys) - 1:
        last, d = date.fromisoformat(keys[i]), date.fromisoformat(day)
        if any((last + timedelta(n)).weekday() < 5 for n in range(1, (d - last).days)):
            return None
    return keys[i]


def add_market(base: str, trades: list[Trade]) -> list[str]:
    """Puts the market at entry on each trade; says what couldn't be had."""
    missing = []
    try:
        q = get(base, "/api/market-data/ohlcv?symbol=QQQ&lookback_days=3650")
        bars = q["bars"] if q.get("ok") else []
    except (urllib.error.URLError, TimeoutError) as e:
        bars, q = [], {"error": str(e)}
    if bars:
        keys = [b["time"] for b in bars]
        above: dict[int, dict] = {}
        for n in (10, 20, 50):
            e, above[n] = bars[0]["close"], {}
            for b in bars:
                e += (b["close"] - e) * 2 / (n + 1)
                above[n][b["time"]] = b["close"] > e
        prior = {t.day: before(keys, t.day) for t in trades}
        phases, why = read_phases(bars, sorted({d for d in prior.values() if d}))
        if why:
            missing.append(f"QQQ market phase ({why})")
        for t in trades:
            d = prior[t.day]
            if d:
                t.ema = {n: above[n][d] for n in above}
                t.phase = phases.get(d)
    else:
        missing.append(f"QQQ prices ({q.get('error') or 'none returned'})")
    for ma in (50, 200):
        try:
            b = get(base, f"/api/breadth/history?ma={ma}")
            points = {p["date"]: p["pct"] for p in b["points"]} if b.get("ok") else {}
        except (urllib.error.URLError, TimeoutError):
            points = {}
        if not points:
            missing.append(f"ABV/{ma} breadth")
        keys = sorted(points)
        for t in trades:
            d = before(keys, t.day)
            if d:
                t.breadth[ma] = points[d]
    return missing


def read_phases(bars: list, days: list[str]) -> tuple[dict, str]:
    front = ROOT / "frontend"
    esbuild = front / "node_modules/.bin/esbuild"
    if not esbuild.exists():
        return {}, "run npm install in frontend/"
    try:
        js = subprocess.run(
            [esbuild, HERE / "phases.ts", "--bundle", "--platform=node", "--format=cjs", f"--alias:$lib={front}/src/lib", "--log-level=error"],
            cwd=front, capture_output=True, text=True, check=True, timeout=30,
        ).stdout
        out = subprocess.run(["node", "-e", js], input=json.dumps({"bars": bars, "days": days}), capture_output=True, text=True, check=True, timeout=90).stdout
        return json.loads(out), ""
    except (subprocess.SubprocessError, OSError, ValueError) as e:
        return {}, str(getattr(e, "stderr", "") or e).strip()[:120]


# ── Rules ─────────────────────────────────────────────────────────────────

@dataclass
class Rule:
    family: str
    label: str
    skip: Callable[[Trade], bool] | None = None
    daily: tuple[int, float] | None = None  # (most a day, size of the rest)
    cold: tuple[int, int, float] | None = None  # (wins or fewer, of last n, size)
    link: str | None = None  # its rules= part; None: the page can't do it
    near: list[str] = field(default_factory=list)  # labels one setting away


def all_rules(trades: list[Trade]) -> list[Rule]:
    out = []
    dl = lambda n, s: f"Max {n} new a day, {'skip the rest' if s == 0 else f'rest at {s}×'}"
    for s in (0, 0.5):
        for n in range(1, 6):
            out.append(Rule("Daily limit", dl(n, s), daily=(n, s), link="", near=[dl(m, s) for m in (n - 1, n + 1) if 1 <= m <= 5]))
    cl = lambda k, n: f"Half size when {'0' if k == 0 else f'0–{k}'} of last {n} won"
    ns = (5, 8, 10, 12, 15, 20)
    grid = {(k, n) for n in ns for k in range(4) if 0.05 <= (k + 0.5) / n <= 0.3}
    for k, n in sorted(grid, key=lambda x: (x[1], x[0])):
        i = ns.index(n)
        near = [(k, m) for m in ns[max(0, i - 1):i + 2] if m != n] + [(k - 1, n), (k + 1, n)]
        out.append(Rule("Cold streak", cl(k, n), cold=(k, n, 0.5), link="", near=[cl(*x) for x in near if x in grid]))
    if any(not t.long for t in trades):
        out.append(Rule("Side", "No shorts", skip=lambda t: not t.long, link="e=2&side=short"))
    if any(t.ema for t in trades):
        el = lambda n: f"Longs only with QQQ above its {n}-day EMA"
        for n in (10, 20, 50):
            out.append(Rule("Market", el(n), skip=lambda t, n=n: t.long and t.ema.get(n) is False, near=[el(m) for m in (10, 20, 50) if m != n]))
    for ma in (50, 200):
        if any(ma in t.breadth for t in trades):
            bl = lambda x: f"No longs with ABV/{ma} at {x}% or less"
            for x in (20, 30, 40, 50):
                out.append(Rule("Market", bl(x), skip=lambda t, ma=ma, x=x: t.long and t.breadth.get(ma, 101) <= x,
                                link=f"e=2&side=long&abv{ma}=0-{x}", near=[bl(y) for y in (x - 10, x + 10) if 20 <= y <= 50]))
    if any(t.phase for t in trades):
        for name, keys in (("sideways", ("sideways",)), ("falling", DOWN), ("sideways or falling", ("sideways", *DOWN))):
            out.append(Rule("Market", f"No longs in a {name} QQQ phase", skip=lambda t, keys=keys: t.long and t.phase in keys,
                            link=f"e=2&side=long&qqqPhase={','.join(keys)}"))
    return out


def sizes(hist: list[Trade], rules: list[Rule]) -> dict[Trade, float]:
    """Every trade's size under the rules, in Positions Simulate's order:
    the page's own rules, the daily limit, then the cold streak, each only
    looking at trades still taken. `hist` is every trade by entry time."""
    w = {t: 0.0 if any(r.skip and r.skip(t) for r in rules) else 1.0 for t in hist}
    for r in rules:
        if r.daily:
            most, size = r.daily
            n: dict[str, int] = defaultdict(int)
            for t in hist:
                if w[t]:
                    n[t.day] += 1
                    if n[t.day] > most:
                        w[t] *= size
    for r in rules:
        if r.cold:
            wins, last, size = r.cold
            done = sorted((t for t in hist if t.closed and w[t]), key=lambda t: t.exit_at)
            ats = [t.exit_at for t in done]
            won = [0]
            for t in done:
                won.append(won[-1] + (t.pnl > 0))
            for t in hist:
                i = bisect_right(ats, t.at)
                if w[t] and i >= last and won[i] - won[i - last] <= wins:
                    w[t] *= size
    return w


# ── Measuring ─────────────────────────────────────────────────────────────

def curve(trades: list[Trade], w=None, by_entry=False) -> list[tuple[str, float]]:
    """Running realized P&L, a point a day."""
    days: dict[str, float] = defaultdict(float)
    for t in trades:
        k = 1.0 if w is None else w[t]
        if by_entry:
            days[t.day] += k * t.pnl
        else:
            for d, v in t.legs:
                days[d] += k * v
    total, out = 0.0, []
    for d in sorted(days):
        total += days[d]
        out.append((d, total))
    return out


def drawdown(points, capital: float = 0) -> float:
    """Largest fall from a high, in dollars; with `capital`, as a % of the
    account at that high."""
    peak = worst = 0.0
    for _, v in points:
        peak = max(peak, v)
        worst = max(worst, (peak - v) / (capital + peak) * 100 if capital else peak - v)
    return worst


def episodes(points) -> list[tuple[float, str, str, bool]]:
    """(depth, high day, low day, recovered) of each fall, deepest first."""
    out, peak, peak_day, low, low_day = [], 0.0, points[0][0] if points else "", 0.0, ""
    for d, v in points:
        if v >= peak:
            if low_day:
                out.append((peak - low, peak_day, low_day, True))
            peak, peak_day, low, low_day = v, d, v, ""
        elif v < low or not low_day:
            low, low_day = v, d
    if low_day:
        out.append((peak - low, peak_day, low_day, False))
    return sorted(out, reverse=True)


@dataclass
class Result:
    rules: list[Rule]
    changed: int
    dd: float
    pnl: float
    dd_pct: float
    w: dict
    checks: dict = field(default_factory=dict)

    @property
    def label(self) -> str:
        return " + ".join(r.label for r in self.rules)

    @property
    def solid(self) -> bool:
        return bool(self.checks) and all(v is not False for v, _ in self.checks.values())


class Study:
    def __init__(self, hist, scope, capital):
        self.hist, self.scope, self.capital = hist, scope, capital
        self.base = self.measure([])
        self.base_entry = drawdown(curve(scope, by_entry=True))
        years = defaultdict(list)
        for t in hist:
            if t.closed:
                years[t.day[:4]].append(t)
        self.years = {y: ts for y, ts in sorted(years.items()) if len(ts) >= MIN_TRADES}

    def measure(self, rules) -> Result:
        w = sizes(self.hist, rules)
        c = curve(self.scope, w)
        return Result(rules, sum(w[t] != 1 for t in self.scope), drawdown(c), c[-1][1] if c else 0.0,
                      drawdown(c, self.capital) if self.capital else 0.0, w)

    def cut(self, r: Result) -> float:
        return 100 * (1 - r.dd / self.base.dd) if self.base.dd else 0.0

    def keeps(self, r: Result) -> bool:
        """At most a tenth of the profit given up."""
        return r.pnl >= self.base.pnl - 0.1 * abs(self.base.pnl)

    def luck(self, r: Result) -> float:
        """The same sizes moved along to other trades, kept in their runs:
        how often (%) that cuts the drawdown at least as much."""
        ws = [r.w[t] for t in self.scope]
        n = len(ws)
        step = max(1, n // 300)
        hits = tries = 0
        for s in range(step, n, step):
            moved = dict(zip(self.scope, ws[s:] + ws[:s]))
            hits += drawdown(curve(self.scope, moved)) <= r.dd + 1e-9
            tries += 1
        return 100 * hits / tries if tries else 100.0

    def check(self, r: Result, by_label: dict[str, Result]) -> None:
        r.checks["trades"] = (r.changed >= MIN_CHANGED, f"{r.changed} changed")
        held = [y for y, ts in self.years.items() if drawdown(curve(ts, r.w)) <= drawdown(curve(ts)) * 1.02]
        r.checks["years"] = (len(held) == len(self.years) if len(self.years) > 1 else None, f"{len(held)} of {len(self.years)} years")
        # One rule at a time moved one setting along, the others as they are.
        near = [self.cut(self.measure([*r.rules[:i], by_label[x].rules[0], *r.rules[i + 1:]]))
                for i, rule in enumerate(r.rules) for x in rule.near if x in by_label]
        r.checks["nearby"] = (min(near) > 0 and statistics.mean(near) >= self.cut(r) / 2 if near else None,
                              f"{min(near):.0f}% to {max(near):.0f}%" if near else "–")
        e = 100 * (1 - drawdown(curve(self.scope, r.w, by_entry=True)) / self.base_entry) if self.base_entry else 0.0
        r.checks["entry day"] = (e > 0.5, f"{e:.0f}%")
        l = self.luck(r)
        r.checks["luck"] = (l <= 10, f"{l:.0f}%")


# ── Output ────────────────────────────────────────────────────────────────

def usd(v: float) -> str:
    return f"{'-' if round(v) < 0 else ''}${abs(round(v)):,}"


def page_usd(v: float) -> str:
    """Like the page, which drops the cents rather than rounding."""
    return usd(int(v))


def table(head: list[str], rows: list[list[str]]) -> None:
    print("| " + " | ".join(head) + " |\n|" + "---|" * len(head))
    for r in rows:
        print("| " + " | ".join(str(c) for c in r) + " |")
    print()


def page_link(base: str, rules: list[Rule], year: str) -> str:
    own = [r.link for r in rules if r.link]
    # Without rules= the page would add the ones it has stored; ×1 is none.
    q = [f"year={year}", "filter=closed", "groupBy=entry", "comm=scale", "rules=" + urllib.parse.quote(";".join(own) or "x=1", safe="")]
    for r in rules:
        if r.daily:
            q.append(f"daily={r.daily[0]}" + (f",{r.daily[1]}" if r.daily[1] else ""))
        if r.cold:
            q.append(f"cold={r.cold[2]},{r.cold[0]},{r.cold[1]}")
    return f"{base}/positions/simulate?{'&'.join(q)}"


def describe(st: Study, label: str, missing: list[str]) -> None:
    ts, base = st.scope, st.base
    c = curve(ts)
    print(f"## What happened: {label}\n")
    losses = [t.pnl for t in ts if t.pnl < 0]
    print(f"- {len(ts)} closed trades, opened {ts[0].day} to {ts[-1].day}; {100 * sum(t.pnl > 0 for t in ts) / len(ts):.0f}% won; realized P&L {usd(base.pnl)}")
    pct = f", {base.dd_pct:.1f}% of the account at its high (start {usd(st.capital)}, deposits and withdrawals ignored)" if st.capital else ""
    print(f"- Max drawdown {usd(base.dd)}{pct}")
    peak = max([v for _, v in c] + [0.0])
    print(f"- Now {usd(peak - c[-1][1])} below the high of {usd(peak)}")
    top = sorted(ts, key=lambda t: -t.pnl)[:5]
    print(f"- P&L without the 5 best trades: {usd(base.pnl - sum(t.pnl for t in top))}")
    if losses:
        print(f"- Median loss {usd(statistics.median(losses))}; by year: " + ", ".join(
            f"{y} {usd(statistics.median(ls))}" for y in sorted({t.day[:4] for t in ts}) if (ls := [t.pnl for t in ts if t.pnl < 0 and t.day[:4] == y])))
    if missing:
        print("- Not tested, no data: " + "; ".join(missing))
    print("\n### Deepest falls\n")
    rows = []
    for depth, hi, lo, back in episodes(c)[:3]:
        inside = [t for t in ts if hi < t.exit_day <= lo]
        run = worst = 0
        for t in sorted(inside, key=lambda t: t.exit_at):
            run = 0 if t.pnl > 0 else run + 1
            worst = max(worst, run)
        bad = sorted(inside, key=lambda t: t.pnl)[:3]
        rows.append([f"{hi} → {lo}", usd(depth), "yes" if back else "no", len(inside), f"{100 * sum(t.pnl > 0 for t in inside) / max(1, len(inside)):.0f}%",
                     worst, ", ".join(f"{t.symbol} {usd(t.pnl)}" for t in bad)])
    table(["High → low", "Fall", "Recovered", "Trades closed", "Won", "Longest losing run", "Worst trades"], rows)
    print("### By group\n")
    nth: dict[Trade, int] = {}
    seen: dict[str, int] = defaultdict(int)
    for t in st.hist:
        seen[t.day] += 1
        nth[t] = seen[t.day]
    groups = [("Longs", lambda t: t.long), ("Shorts", lambda t: not t.long), ("1st new trade of the day", lambda t: nth[t] == 1), ("2nd", lambda t: nth[t] == 2), ("3rd and later", lambda t: nth[t] > 2),
              ("QQQ above 20-day EMA", lambda t: t.ema.get(20) is True), ("QQQ below it", lambda t: t.ema.get(20) is False)]
    rows = []
    for name, f in groups:
        g = [t for t in ts if f(t)]
        if g:
            rows.append([name, len(g), f"{100 * sum(t.pnl > 0 for t in g) / len(g):.0f}%", usd(sum(t.pnl for t in g))])
    table(["Trades", "Count", "Won", "P&L"], rows)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("period", nargs="?", default="all", help="all, 2026, 2025-2026 or 2026-01-01..2026-06-30, by entry date")
    ap.add_argument("--capital", type=float, default=0, help="account size at the start, for drawdown in %%")
    ap.add_argument("--base", default="http://localhost:9001", help="where this project's server runs")
    a = ap.parse_args()
    base = a.base.rstrip("/")
    if a.capital < 0:
        ap.error("--capital must be above 0")

    if a.period == "all":
        lo, hi = "0000", "9999"
    elif m := re.fullmatch(r"(\d{4})(?:-(\d{4}))?", a.period):
        lo, hi = f"{m[1]}-01-01", f"{m[2] or m[1]}-12-31"
    elif m := re.fullmatch(r"(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)", a.period):
        lo, hi = m[1], m[2]
    else:
        ap.error("period: all, 2026, 2025-2026 or 2026-01-01..2026-06-30")
    if lo > hi:
        ap.error("the period ends before it starts")

    try:
        data, wrong = load_positions(base)
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        print(f"Can't reach {base}: {e}. Start it from the project folder: uv run uvicorn ibkr_pnl.server:app --port 9001", file=sys.stderr)
        return 1
    if not data["flex_ok"]:
        print(f"Warning: the current year couldn't be refreshed ({data['flex_error']}); results use what's downloaded.\n")
    if wrong:
        print(f"Warning: the {wrong[0]} statement holds another year's trades, so the app counts them twice under All. It's left out here. "
              "In the app, look at single years, not All.\n")
    raw = [p for p in data["positions"] if p["asset_category"] != "CASH" and not p["is_carry_in"] and p["open_date"]]
    currencies = {p["currency"] for p in raw if lo <= p["open_date"] <= hi}
    if len(currencies) > 1:
        print(f"Warning: {', '.join(sorted(currencies))} are added up without conversion.\n")
    hist = sorted((read_trade(p) for p in raw), key=lambda t: t.at)
    scope = [t for t in hist if t.closed and lo <= t.day <= hi]
    if len(scope) < MIN_TRADES:
        years = ", ".join(str(y) for y in sorted(data["years_covered"]))
        print(f"Only {len(scope)} closed trades in {a.period}: too few to test rules on. Downloaded years: {years}.", file=sys.stderr)
        return 1
    missing = add_market(base, hist)

    st = Study(hist, scope, a.capital)
    describe(st, a.period, missing)
    if st.base.dd <= 0:
        print("No drawdown to reduce.")
        return 0

    tested = [st.measure([r]) for r in all_rules(scope)]
    by_label = {r.label: r for r in tested}
    for r in tested:
        if st.cut(r) > 0:
            st.check(r, by_label)

    def rank(r: Result):
        return (r.solid and st.keeps(r), st.keeps(r), sum(v is not False for v, _ in r.checks.values()), st.cut(r))

    families = list(dict.fromkeys(r.rules[0].family for r in tested))
    best = [max(rs, key=rank) for f in families if (rs := [r for r in tested if r.rules[0].family == f and r.checks])]
    # Together: every mix of the best of each kind, and each market rule with
    # them, since one can do nothing alone yet help once other losses are gone.
    # A mix must beat every smaller one in it, or the extra rule isn't worth it.
    picks = [b.rules[0] for b in best if b.rules[0].family != "Market" and st.keeps(b) and b.changed >= MIN_CHANGED]
    market = [r.rules[0] for r in tested if r.rules[0].family == "Market" and r.changed >= MIN_CHANGED]
    cuts = {frozenset([r.label]): st.cut(r) for r in tested}
    combos = []
    for n in range(1, len(picks) + 1):
        for some in combinations(picks, n):
            mixes = [list(some)] if n > 1 else []
            for rules in mixes + [[*some, m] for m in market]:
                r = st.measure(rules)
                key = frozenset(x.label for x in rules)
                cuts[key] = st.cut(r)
                smaller = max(v for k, v in cuts.items() if k < key)
                if cuts[key] >= smaller + MIN_GAIN and st.keeps(r):
                    combos.append(r)
    combos.sort(key=lambda r: -st.cut(r))
    combos = combos[:6]
    for r in combos:
        st.check(r, by_label)
    combos.sort(key=lambda r: (not r.solid, -st.cut(r)))

    head = ["Rule", "Max drawdown", *(["% of account"] if a.capital else []), "Cut", "P&L", "Trades changed", "Smaller in", "Nearby settings cut", "Cut by entry day", "By luck", "Passes"]
    def row(r: Result) -> list[str]:
        acc = [f"{r.dd_pct:.1f}%"] if a.capital else []
        c = r.checks
        fails = [k for k, (v, _) in c.items() if v is False] + ([] if st.keeps(r) else ["profit"])
        return [r.label, usd(r.dd), *acc, f"{st.cut(r):.0f}%", usd(r.pnl), r.changed, c["years"][1], c["nearby"][1], c["entry day"][1], c["luck"][1], "yes" if not fails else "no: " + ", ".join(fails)]
    b = st.base
    plain = ["What you did", usd(b.dd), *([f"{b.dd_pct:.1f}%"] if a.capital else []), "", usd(b.pnl), 0, "", "", "", "", ""]
    half_curve = curve(scope, {t: 0.5 for t in scope})
    half = ["Half size on everything", usd(b.dd / 2), *([f"{drawdown(half_curve, a.capital):.1f}%"] if a.capital else []), "50%", usd(b.pnl / 2), len(scope), "", "", "50%", "", "certain"]

    print(f"## Best of each kind ({len(tested)} settings tested, {len(cuts) - len(tested)} mixes)\n")
    table(head, [plain, half] + [row(r) for r in best])
    if combos:
        print("## Together\n")
        table(head, [row(r) for r in combos])
    runners = sorted((r for r in tested if r.checks and r not in best and st.keeps(r)), key=rank, reverse=True)[:8]
    if runners:
        print("## Next best\n")
        table(head, [row(r) for r in runners])
    worse = [r.label for r in tested if not r.checks]
    if worse:
        print("Didn't cut the drawdown: " + "; ".join(worse) + ".\n")
    print("""How to read the checks:
- Trades: at least 10 changed.
- Smaller in: years with 20+ trades, inside the period or not, where the drawdown didn't grow.
- Nearby settings cut: one rule moved one setting along. Passes when all cut it, by at least half as much on average; "–" has none.
- Cut by entry day: with each trade's whole P&L booked on its entry day, like the page. Passes when it still cuts.
- By luck: how often the same sizes, moved along to other trades, cut it at least as much. Passes at 10% or less.
- Profit: gives up at most a tenth of the P&L.
""")

    years = [y for y in sorted({t.day[:4] for t in scope}) if sum(t.day[:4] == y and t.exit_day[:4] == y for t in scope) >= MIN_TRADES]
    whole = a.period == "all" and not wrong
    print("## Positions Simulate links\n")
    shown = best + [r for r in combos[:3]]
    for r in shown:
        if any(x.link is None for x in r.rules):
            print(f"- {r.label}: the page has no EMA rule, so no link.")
            continue
        print(f"- {r.label}")
        for y in ["all"] if whole else years:
            inside = [t for t in hist if t.closed and (whole or t.day[:4] == t.exit_day[:4] == y)]
            dd = [drawdown(curve(inside, w, by_entry=True)) for w in (None, r.w)]
            pl = [sum((w[t] if w else 1) * t.pnl for t in inside) for w in (None, r.w)]
            print(f"  - {y}: page should show drawdown {page_usd(dd[0])} → {page_usd(dd[1])}, P&L {page_usd(pl[0])} → {page_usd(pl[1])}: {page_link(base, r.rules, y)}")
    print("\nThe page books each trade's whole P&L on its entry day, so its drawdowns differ from the tables. Phase rules can differ by a few trades: the page reads the phase at the entry day's close, this at the close before.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
