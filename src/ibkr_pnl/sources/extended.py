"""How extended a stock was around a position, for the Positions table: how
far it had run above its 50-day average, counted in its own normal daily
swings.

The same sums as the chart's Extended marks (parabolicAlerts in the
frontend's lib/indicators.ts, a port of the "Overlay Extended / Parabolic
Alert" TradingView script), so a position's figure is the one its chart shows
for that day: % above MA 50, over ATR(14, Wilder's) as a % of price, both
from the day's high -- or the last price, for a day still trading. Change one
and the other has to follow.

A position gets the day before its entry, which is what could be known when
buying (the rule ADR% and breadth follow too), and the highest day from entry
to exit. Every part is a ratio of prices, so later splits don't change it:
once a trade has been closed for a few days it's kept in
`cache_dir`/extended_entry.json (entry_store).
"""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone
from typing import Any

from ..models import ExtendedDay, ExtendedItem, ExtendedNowResponse, ExtendedResponse, OHLCVBar
from . import market_data
from .entry_store import MAX_GAP_DAYS, SETTLED_AFTER_DAYS, EntryStore, Key
from .market_data import HistoryFetcher, plain_ticker

MA_DAYS = 50
ATR_DAYS = 14
RANGE_DAYS = 20
CLIMAX_MULTIPLE = 5
# Wilder's ATR never quite forgets where it started, so it starts as far
# back as the position's own chart does (MA 200's warm-up).
LOOKBACK_DAYS = 400


def _valid(b: OHLCVBar) -> bool:
    return all(math.isfinite(v) for v in (b.open, b.high, b.low, b.close)) and b.low > 0 and b.high >= b.low


def readings(bars: list[OHLCVBar], today: date) -> list[ExtendedDay | None]:
    """One per bar; None until MA 50 exists."""
    out: list[ExtendedDay | None] = []
    atr = 0.0
    first_ranges: list[float] = []
    for i, b in enumerate(bars):
        prev = bars[i - 1].close if i else None
        tr = b.high - b.low if prev is None else max(b.high - b.low, abs(b.high - prev), abs(b.low - prev))
        if i < ATR_DAYS:
            first_ranges.append(tr)
            atr = sum(first_ranges) / len(first_ranges)
        else:
            atr = (atr * (ATR_DAYS - 1) + tr) / ATR_DAYS
        if i < MA_DAYS - 1 or atr <= 0:
            out.append(None)
            continue
        ma = sum(x.close for x in bars[i - MA_DAYS + 1 : i + 1]) / MA_DAYS
        price = b.close if b.time == today else b.high
        above = (price - ma) / ma * 100
        atr_pct = atr / price * 100
        usual = sum(x.high - x.low for x in bars[i - RANGE_DAYS + 1 : i + 1]) / RANGE_DAYS
        multiple = above / atr_pct
        out.append(
            ExtendedDay(
                day=b.time,
                multiple=round(multiple, 6),
                above_pct=round(above, 4),
                atr_pct=round(atr_pct, 4),
                climax=multiple >= CLIMAX_MULTIPLE and abs(b.open - b.close) > usual and b.close > bars[i - 1].close,
            )
        )
    return out


def _measure(bars: list[OHLCVBar], key: Key, today: date) -> tuple[dict[str, Any] | None, bool]:
    good = [b for b in bars if _valid(b)]
    found = readings(good, today)
    before = next((i for i in range(len(good) - 1, -1, -1) if good[i].time < key.entry), None)
    if before is None or found[before] is None or (key.entry - good[before].time).days > MAX_GAP_DAYS:
        return None, False
    until = key.exit or today
    held = [r for r in found if r is not None and key.entry <= r.day <= until]
    peak = max(held, key=lambda r: r.multiple, default=None)
    # A bar Yahoo left blank in between may be filled in later.
    whole = all(_valid(b) for b in bars if good[before - MA_DAYS + 1].time <= b.time <= until)
    final = whole and key.exit is not None and (today - key.exit).days >= SETTLED_AFTER_DAYS
    value = {"before": found[before].model_dump(mode="json"), "peak": peak and peak.model_dump(mode="json")}
    return value, final


_store = EntryStore(
    "Extended",
    "extended_entry.json",
    {"ma": MA_DAYS, "atr": ATR_DAYS, "range": RANGE_DAYS},
    LOOKBACK_DAYS,
    _measure,
)


def _today() -> date:
    """The chart's "today": UTC's, which is New York's while it trades."""
    return datetime.now(timezone.utc).date()


async def at_entry(
    items: list[ExtendedItem], *, history_fetcher: HistoryFetcher | None = None, today: date | None = None
) -> ExtendedResponse:
    """Each item's day before entry and highest day held, in order."""
    keys = [Key(plain_ticker(i.symbol), i.date, i.exit) for i in items]
    known, failed = await _store.lookup(keys, today or _today(), history_fetcher)
    return ExtendedResponse(
        values=[known.get(k) for k in keys],
        failed=sorted({i.symbol for i, k in zip(items, keys) if k.ticker in failed}),
    )


async def latest(
    symbol: str, *, history_fetcher: HistoryFetcher | None = None, today: date | None = None
) -> ExtendedNowResponse:
    """The last day's reading, today's included, as the chart's chip has it."""
    result = await market_data.fetch_ohlcv(symbol, lookback_days=LOOKBACK_DAYS, history_fetcher=history_fetcher)
    if not result.ok:
        return ExtendedNowResponse(ok=False, error=result.error)
    today = today or _today()
    bars = [b for b in result.bars if _valid(b)]
    found = readings(bars, today)
    if not found or found[-1] is None or (today - bars[-1].time) > timedelta(days=MAX_GAP_DAYS):
        return ExtendedNowResponse(ok=False, error="Not enough recent prices")
    return ExtendedNowResponse(ok=True, value=found[-1])


def reset_for_tests() -> None:
    _store.reset_for_tests()
