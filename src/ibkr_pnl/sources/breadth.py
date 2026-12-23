"""Market breadth: the daily share of US stocks closing above their 50- and
200-day simple moving averages (ABV/50, ABV/200).

Source data is the stock-close parquet the sibling trading-dashboard project
maintains (one column per ticker, one row per session, ~5.6k tickers back to
the 1960s). It's read in place -- never written, copied or refreshed from
here; see `Settings.breadth_close_path`. The calculation, its cache and the
endpoint are this project's own.

The formula matches trading-dashboard's, so the two agree on any shared date:
a stock counts on a session when it has a close and a full N-session SMA
(pandas `rolling(N, min_periods=N)`, so a gap in the window voids it), and
it's "above" when that close is strictly greater than the SMA.

Memory: the whole frame is ~730 MB as float64, so it's read 100 tickers at a
time and cut to the rows from `breadth_start` (plus warm-up) before any
rolling math. That adds about 120 MB at peak, for well under a second.

The universe is today's listings, so delisted names are missing from older
dates and older readings skew a little high (survivorship). `total` on each
point says how many names backed it.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import settings
from ..models import BreadthHistoryResponse, BreadthPoint, BreadthStatus

logger = logging.getLogger(__name__)

MAS: tuple[int, ...] = (50, 200)
BATCH_COLUMNS = 100
# Bump when the stored JSON's shape or the math changes, so an old cache
# file is recomputed rather than trusted.
CACHE_VERSION = 1


@dataclass
class _Computed:
    key: dict  # identifies the source file + settings this was computed from
    series: dict[int, list[BreadthPoint]]
    as_of: date | None
    tickers: int
    computed_at: datetime


_lock = threading.Lock()
_memo: _Computed | None = None
_last_error = ""


def _cache_path() -> Path:
    return settings.cache_dir / "breadth_history.json"


def _source_key(path: Path, start: date) -> dict:
    st = path.stat()
    return {
        "version": CACHE_VERSION,
        "path": str(path),
        "mtime_ns": st.st_mtime_ns,
        "size": st.st_size,
        "start": start.isoformat(),
        "mas": list(MAS),
    }


def compute(path: Path, start: date, mas: tuple[int, ...] = MAS, batch_columns: int = BATCH_COLUMNS):
    """Reads the parquet at `path` and returns ({ma: [BreadthPoint]}, as_of,
    ticker count). Blocking -- run it off the event loop."""
    import pyarrow.parquet as pq

    pf = pq.ParquetFile(path)
    names = pf.schema_arrow.names
    date_col = "Date" if "Date" in names else "__index_level_0__"
    if date_col not in names:
        raise ValueError(f"{path.name} has no Date column")
    tickers = [n for n in names if n not in (date_col, "__index_level_0__")]

    raw_dates = pf.read(columns=[date_col]).column(0).to_numpy()
    dates = pd.to_datetime(raw_dates).normalize()
    order = np.argsort(dates.values, kind="stable")
    dates = dates[order]
    if len(dates) == 0:
        return {ma: [] for ma in mas}, None, len(tickers)

    first = int(dates.searchsorted(pd.Timestamp(start)))
    lo = max(0, first - (max(mas) - 1))
    rows = order[lo:]
    window_dates = dates[lo:]

    above = {ma: np.zeros(len(rows), dtype=np.int64) for ma in mas}
    total = {ma: np.zeros(len(rows), dtype=np.int64) for ma in mas}
    for i in range(0, len(tickers), batch_columns):
        cols = tickers[i : i + batch_columns]
        # Cut to the window in Arrow, before pandas makes its own copy.
        table = pf.read(columns=cols).take(rows)
        frame = table.to_pandas().astype("float64")
        del table
        notna = frame.notna()
        for ma in mas:
            sma = frame.rolling(ma, min_periods=ma).mean()
            valid = sma.notna() & notna
            above[ma] += ((frame > sma) & valid).sum(axis=1).to_numpy()
            total[ma] += valid.sum(axis=1).to_numpy()
        del frame, notna

    keep = (first - lo)  # first row on or after `start`
    out: dict[int, list[BreadthPoint]] = {}
    for ma in mas:
        out[ma] = [
            BreadthPoint(
                date=d.date(),
                pct=round(float(a) / float(t) * 100, 1),
                above=int(a),
                total=int(t),
            )
            for d, a, t in zip(window_dates[keep:], above[ma][keep:], total[ma][keep:])
            if t > 0
        ]
    return out, dates[-1].date(), len(tickers)


def _load_disk(key: dict) -> _Computed | None:
    path = _cache_path()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if data.get("key") != key:
        return None
    try:
        return _Computed(
            key=key,
            series={int(ma): [BreadthPoint(**p) for p in pts] for ma, pts in data["series"].items()},
            as_of=date.fromisoformat(data["as_of"]) if data.get("as_of") else None,
            tickers=int(data["tickers"]),
            computed_at=datetime.fromisoformat(data["computed_at"]),
        )
    except (KeyError, TypeError, ValueError):
        return None


def _save_disk(c: _Computed) -> None:
    path = _cache_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "key": c.key,
        "as_of": c.as_of.isoformat() if c.as_of else None,
        "tickers": c.tickers,
        "computed_at": c.computed_at.isoformat(),
        "series": {
            str(ma): [p.model_dump(mode="json") for p in pts] for ma, pts in c.series.items()
        },
    }
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, path)


def ensure() -> _Computed | None:
    """The current series, recomputed only when the parquet has changed
    since the last run (in memory, then on disk). Blocking; serialised so
    concurrent callers share one computation. None, with `_last_error` set,
    when the parquet is missing or unreadable."""
    global _memo, _last_error
    with _lock:
        path = settings.breadth_close_path
        start = settings.breadth_start
        try:
            key = _source_key(path, start)
        except OSError:
            _last_error = f"Close data not found at {path}"
            return None
        if _memo is not None and _memo.key == key:
            return _memo
        cached = _load_disk(key)
        if cached is not None:
            _memo, _last_error = cached, ""
            return cached
        try:
            series, as_of, n = compute(path, start, MAS)
        except Exception as exc:  # unreadable/corrupt/mid-write parquet
            logger.warning("Breadth: failed to compute from %s: %s", path, exc)
            _last_error = f"Couldn't read close data: {exc}"
            return None
        _memo = _Computed(key, series, as_of, n, datetime.now(timezone.utc))
        _last_error = ""
        try:
            _save_disk(_memo)
        except OSError as exc:
            logger.warning("Breadth: couldn't write cache: %s", exc)
        return _memo


async def history(ma: int) -> BreadthHistoryResponse:
    c = await asyncio.to_thread(ensure)
    if c is None:
        return BreadthHistoryResponse(ok=False, ma=ma, error=_last_error)
    return BreadthHistoryResponse(ok=True, ma=ma, as_of=c.as_of, points=c.series.get(ma, []))


async def status() -> BreadthStatus:
    c = await asyncio.to_thread(ensure)
    path = settings.breadth_close_path
    return BreadthStatus(
        source_path=str(path),
        found=path.exists(),
        start=settings.breadth_start,
        as_of=c.as_of if c else None,
        tickers=c.tickers if c else 0,
        computed_at=c.computed_at if c else None,
        error="" if c else _last_error,
    )


def reset_for_tests() -> None:
    global _memo, _last_error
    _memo, _last_error = None, ""
