"""A stock's % change over the N trading days before a position's entry, for
the Positions page's "price change before entry" filter.

The change runs from N sessions back up to the close before the entry day --
the same "close before the buy" rule breadth at entry uses, since the entry
day's own close isn't known when the buy is made. Sessions are the ticker's
own closes in the file, so a missing day in its history doesn't count as a
session.

Source data is the same stock-close parquet breadth reads (trading-dashboard's,
read in place, never written or copied; see `Settings.breadth_close_path`).
Only the tickers asked about are read, kept in memory per file version, and
cut to the rows from `breadth_start` (less a year of look-back), so a few
hundred symbols cost a few tens of MB. A CFD symbol is matched as its plain
ticker (AMATn -> AMAT).
"""

from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import settings
from ..models import PriceChangeItem, PriceChangeResponse
from .market_data import plain_ticker

logger = logging.getLogger(__name__)

MAX_DAYS = 252
# Rows kept before `breadth_start`, so the longest look-back still has history.
LOOKBACK_ROWS = MAX_DAYS + 10


@dataclass
class _Closes:
    key: tuple
    dates: np.ndarray  # datetime64[D], ascending
    date_col: str
    names: set[str]
    rows: np.ndarray  # row positions in the file to keep, in date order
    as_of: date | None
    # ticker -> (session dates, closes), NaNs dropped; None: not in the file
    series: dict[str, tuple[np.ndarray, np.ndarray] | None] = field(default_factory=dict)


_lock = threading.Lock()
_memo: _Closes | None = None


def _source_key(path: Path) -> tuple:
    st = path.stat()
    return (str(path), st.st_mtime_ns, st.st_size, settings.breadth_start.isoformat())


def _open(path: Path) -> _Closes:
    import pyarrow.parquet as pq

    pf = pq.ParquetFile(path)
    names = pf.schema_arrow.names
    date_col = "Date" if "Date" in names else "__index_level_0__"
    if date_col not in names:
        raise ValueError(f"{path.name} has no Date column")
    raw = pd.to_datetime(pf.read(columns=[date_col]).column(0).to_numpy()).normalize()
    order = np.argsort(raw.values, kind="stable")
    dates = raw.values[order].astype("datetime64[D]")
    first = int(np.searchsorted(dates, np.datetime64(settings.breadth_start, "D")))
    lo = max(0, first - LOOKBACK_ROWS)
    return _Closes(
        key=_source_key(path),
        dates=dates[lo:],
        date_col=date_col,
        names={n for n in names if n not in (date_col, "__index_level_0__")},
        rows=order[lo:],
        as_of=dates[-1].astype(object) if len(dates) else None,
    )


def _load(c: _Closes, path: Path, tickers: set[str]) -> None:
    """Reads the tickers `c` hasn't seen yet, in one pass over the file."""
    import pyarrow.parquet as pq

    missing = [t for t in tickers if t not in c.series]
    present = [t for t in missing if t in c.names]
    for t in missing:
        if t not in c.names:
            c.series[t] = None
    if not present:
        return
    table = pq.ParquetFile(path).read(columns=present).take(c.rows)
    for t in present:
        closes = table.column(t).to_numpy(zero_copy_only=False).astype("float64")
        ok = np.isfinite(closes) & (closes > 0)
        c.series[t] = (c.dates[ok], closes[ok])


def compute(items: list[tuple[str, date]], days: list[int], path: Path | None = None):
    """[[% change or None per days] per item], plus the file's last session.
    Blocking -- run it off the event loop."""
    global _memo
    path = path or settings.breadth_close_path
    with _lock:
        key = _source_key(path)
        if _memo is None or _memo.key != key:
            _memo = _open(path)
        c = _memo
        tickers = {plain_ticker(sym) for sym, _ in items}
        _load(c, path, tickers)

        out: list[list[float | None]] = []
        for sym, entry in items:
            s = c.series.get(plain_ticker(sym))
            if s is None:
                out.append([None] * len(days))
                continue
            when, closes = s
            # Sessions strictly before the entry day: the last is the close
            # before the buy.
            n = int(np.searchsorted(when, np.datetime64(entry, "D"), side="left"))
            row: list[float | None] = []
            for d in days:
                if n - 1 - d < 0:
                    row.append(None)
                else:
                    row.append(round((closes[n - 1] / closes[n - 1 - d] - 1) * 100, 1))
            out.append(row)
        return out, c.as_of


async def changes(items: list[PriceChangeItem], days: list[int]) -> PriceChangeResponse:
    pairs = [(i.symbol, i.date) for i in items]
    try:
        values, as_of = await asyncio.to_thread(compute, pairs, days)
    except OSError:
        return PriceChangeResponse(ok=False, days=days, error=f"Close data not found at {settings.breadth_close_path}")
    except Exception as exc:  # unreadable/corrupt/mid-write parquet
        logger.warning("Price change: failed to read %s: %s", settings.breadth_close_path, exc)
        return PriceChangeResponse(ok=False, days=days, error=f"Couldn't read close data: {exc}")
    return PriceChangeResponse(ok=True, days=days, as_of=as_of, values=values)


def reset_for_tests() -> None:
    global _memo
    _memo = None
