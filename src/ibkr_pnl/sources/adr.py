"""ADR% (average daily range %) for the Positions table.

TradingView's formula, as the user's own indicator has it: the 20-day simple
average of high / low, less 1, as a percentage. For a position it covers the
20 trading days up to the close before its entry -- the same "close before
the buy" rule breadth at entry uses, since the entry day's own range isn't
known when the buy is made.

Highs and lows come from Yahoo Finance (market_data); the close parquet has
only closes. high / low is the same whether or not prices are adjusted for
splits and dividends, so a value never changes later: once an entry is a few
days old it's kept in `cache_dir`/adr_entry.json (entry_store).
"""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from ..models import AdrItem, AdrNowResponse, AdrResponse, OHLCVBar
from . import market_data
from .entry_store import MAX_GAP_DAYS, SETTLED_AFTER_DAYS, EntryStore, Key
from .market_data import HistoryFetcher, plain_ticker

DAYS = 20
# Calendar days that always hold DAYS sessions, holidays included.
LOOKBACK_DAYS = 45
NEW_YORK = ZoneInfo("America/New_York")


def _valid(b: OHLCVBar) -> bool:
    return math.isfinite(b.high) and math.isfinite(b.low) and b.low > 0 and b.high >= b.low


def adr_pct(bars: list[OHLCVBar]) -> float | None:
    """100 * (average of high / low - 1) over the last DAYS bars; None with
    fewer than that."""
    last = bars[-DAYS:]
    if len(last) < DAYS:
        return None
    return round(100 * (sum(b.high / b.low for b in last) / DAYS - 1), 2)


def before_entry(bars: list[OHLCVBar], entry: date) -> tuple[float | None, bool]:
    """ADR% over the sessions before `entry`, and whether the window was
    whole: a bar Yahoo left blank in it may be filled in later."""
    prior = [b for b in bars if b.time < entry]
    good = [b for b in prior if _valid(b)]
    if not good or (entry - good[-1].time).days > MAX_GAP_DAYS:
        return None, True
    value = adr_pct(good)
    return value, value is None or all(_valid(b) for b in prior if b.time >= good[-DAYS].time)


def _measure(bars: list[OHLCVBar], key: Key, today: date) -> tuple[float | None, bool]:
    value, whole = before_entry(bars, key.entry)
    return value, whole and (today - key.entry).days >= SETTLED_AFTER_DAYS


_store = EntryStore("ADR", "adr_entry.json", {"days": DAYS}, LOOKBACK_DAYS, _measure)


async def at_entry(
    items: list[AdrItem], *, history_fetcher: HistoryFetcher | None = None, today: date | None = None
) -> AdrResponse:
    """ADR% before each item's entry, in order. `history_fetcher` exists
    only so tests can substitute a fake instead of hitting Yahoo Finance."""
    keys = [Key(plain_ticker(i.symbol), i.date) for i in items]
    known, failed = await _store.lookup(keys, today or date.today(), history_fetcher)
    return AdrResponse(
        days=DAYS,
        values=[known.get(k) for k in keys],
        failed=sorted({i.symbol for i, k in zip(items, keys) if k.ticker in failed}),
    )


async def latest(
    symbol: str, *, history_fetcher: HistoryFetcher | None = None, today: date | None = None
) -> AdrNowResponse:
    """ADR% over the last DAYS finished sessions: today's range is still
    growing while the market is open, so today's bar is left out."""
    result = await market_data.fetch_ohlcv(symbol, lookback_days=LOOKBACK_DAYS, history_fetcher=history_fetcher)
    if not result.ok:
        return AdrNowResponse(ok=False, error=result.error)
    today = today or datetime.now(NEW_YORK).date()
    bars = [b for b in result.bars if b.time < today and _valid(b)]
    value = adr_pct(bars)
    if value is None or (today - bars[-1].time) > timedelta(days=MAX_GAP_DAYS):
        return AdrNowResponse(ok=False, error="Not enough recent prices")
    return AdrNowResponse(ok=True, value=value, as_of=bars[-1].time)


def reset_for_tests() -> None:
    _store.reset_for_tests()
