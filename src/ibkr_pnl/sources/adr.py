"""ADR% (average daily range %) for the Positions table.

TradingView's formula, as the user's own indicator has it: the 20-day simple
average of high / low, less 1, as a percentage. For a position it covers the
20 trading days up to the close before its entry -- the same "close before
the buy" rule breadth at entry uses, since the entry day's own range isn't
known when the buy is made.

Highs and lows come from Yahoo Finance (market_data); the close parquet has
only closes. high / low is the same whether or not prices are adjusted for
splits and dividends, so a value never changes later: once an entry is a few
days old it's written to `cache_dir`/adr_entry.json and Yahoo isn't asked
again. Answers without a value (a ticker Yahoo doesn't have, or too little
history) are only remembered in memory for an hour, and a lookup that failed
isn't remembered at all. One request per ticker, however many entries it has.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from ..config import settings
from ..models import AdrItem, AdrNowResponse, AdrResponse, OHLCVBar
from . import market_data
from .market_data import HistoryFetcher, plain_ticker

logger = logging.getLogger(__name__)

DAYS = 20
# Calendar days that always hold DAYS sessions, holidays included.
LOOKBACK_DAYS = 45
# The last session before an entry is at most this far back. Further, and
# the prices aren't of the stock that was bought: it had stopped trading.
MAX_GAP_DAYS = 7
# Yahoo can still be filling in the last session or two; older is settled.
SETTLED_AFTER_DAYS = 5
MEMORY_TTL_SECONDS = 3600
NEW_YORK = ZoneInfo("America/New_York")

Key = tuple[str, date]

_lock = threading.Lock()
# What's on disk, by the file it was read from (None: not read yet).
_saved: tuple[Path, dict[str, float]] | None = None
# Everything not on disk: value (or None) and when it was worked out.
_recent: dict[Key, tuple[float, float | None]] = {}
# Few enough at once that Yahoo doesn't refuse them.
_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="adr")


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


def _path() -> Path:
    return settings.cache_dir / "adr_entry.json"


def _load() -> dict[str, float]:
    global _saved
    path = _path()
    if _saved is None or _saved[0] != path:
        values: dict[str, float] = {}
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if raw.get("days") == DAYS:
                values = {k: float(v) for k, v in raw["values"].items()}
        except FileNotFoundError:
            pass
        except Exception as exc:  # a broken cache is only worked out again
            logger.warning("ADR: couldn't read %s: %s", path, exc)
        _saved = (path, values)
    return _saved[1]


def _write(values: dict[str, float]) -> None:
    path = _path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"days": DAYS, "values": values}, sort_keys=True), encoding="utf-8")
        os.replace(tmp, path)
    except OSError as exc:
        logger.warning("ADR: couldn't write %s: %s", path, exc)


def _file_key(key: Key) -> str:
    return f"{key[0]}|{key[1].isoformat()}"


def _measure(ticker: str, entries: list[date], today: date, fetcher: HistoryFetcher) -> dict[Key, tuple[float | None, bool]]:
    """Each entry's value and whether it can be kept for good. Blocking."""
    bars = fetcher(ticker, (today - min(entries)).days + LOOKBACK_DAYS)
    out: dict[Key, tuple[float | None, bool]] = {}
    for entry in entries:
        value, whole = before_entry(bars, entry)
        out[(ticker, entry)] = (value, value is not None and whole and (today - entry).days >= SETTLED_AFTER_DAYS)
    return out


async def at_entry(
    items: list[AdrItem], *, history_fetcher: HistoryFetcher | None = None, today: date | None = None
) -> AdrResponse:
    """ADR% before each item's entry, in order. `history_fetcher` exists
    only so tests can substitute a fake instead of hitting Yahoo Finance."""
    fetcher = history_fetcher or market_data._fetch_history
    today = today or date.today()
    keys: list[Key] = [(plain_ticker(i.symbol), i.date) for i in items]
    known: dict[Key, float | None] = {}
    todo: dict[str, set[date]] = {}
    with _lock:
        saved = _load()
        now = time.monotonic()
        for key in keys:
            if (value := saved.get(_file_key(key))) is not None:
                known[key] = value
            elif (hit := _recent.get(key)) is not None and now - hit[0] < MEMORY_TTL_SECONDS:
                known[key] = hit[1]
            else:
                todo.setdefault(key[0], set()).add(key[1])

    loop = asyncio.get_running_loop()
    tickers = list(todo)
    results = await asyncio.gather(
        *(loop.run_in_executor(_pool, _measure, t, sorted(todo[t]), today, fetcher) for t in tickers),
        return_exceptions=True,
    )
    failed: set[str] = set()
    with _lock:
        saved = _load()
        keep = 0
        for ticker, result in zip(tickers, results):
            if isinstance(result, BaseException):
                logger.warning("ADR: Yahoo lookup failed for %s: %s", ticker, result)
                failed.add(ticker)
                continue
            for key, (value, final) in result.items():
                known[key] = value
                if final and value is not None:
                    saved[_file_key(key)] = value
                    keep += 1
                else:
                    _recent[key] = (time.monotonic(), value)
        if keep:
            _write(saved)
    return AdrResponse(
        days=DAYS,
        values=[known.get(k) for k in keys],
        failed=sorted({i.symbol for i, k in zip(items, keys) if k[0] in failed}),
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
    global _saved
    _saved = None
    _recent.clear()
