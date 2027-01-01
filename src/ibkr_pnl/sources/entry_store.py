"""Values worked out from a stock's daily bars around each position's entry
(ADR%, Extended): one Yahoo request per ticker however many entries it has,
and a value that can't change any more is written to a file in `cache_dir`, so
Yahoo isn't asked for it again.

Answers without a value (a ticker Yahoo doesn't have, or too little history)
and ones that can still change are only remembered in memory for an hour, and
a lookup that failed isn't remembered at all.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from typing import Any, NamedTuple

from ..config import settings
from ..models import OHLCVBar
from . import market_data
from .market_data import HistoryFetcher

logger = logging.getLogger(__name__)

# The last session before an entry is at most this far back. Further, and
# the prices aren't of the stock that was bought: it had stopped trading.
MAX_GAP_DAYS = 7
# Yahoo can still be filling in the last session or two; older is settled.
SETTLED_AFTER_DAYS = 5
MEMORY_TTL_SECONDS = 3600

# Few enough at once that Yahoo doesn't refuse them; shared by every store.
_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="at-entry")


class Key(NamedTuple):
    ticker: str
    entry: date
    # Only for values that also depend on it; None while the position is open.
    exit: date | None = None

    def text(self) -> str:
        days = [self.entry] if self.exit is None else [self.entry, self.exit]
        return "|".join([self.ticker, *(d.isoformat() for d in days)])


# The bars, oldest first, the key and today -> the value (anything JSON can
# hold, None for none) and whether it's final.
Measure = Callable[[list[OHLCVBar], Key, date], tuple[Any, bool]]


class EntryStore:
    def __init__(self, name: str, filename: str, rules: dict[str, Any], lookback_days: int, measure: Measure) -> None:
        """`rules` is written beside the values: a file made by other rules
        is ignored. `lookback_days` is how far before the entry to fetch."""
        self.name = name
        self.filename = filename
        self.rules = rules
        self.lookback_days = lookback_days
        self.measure = measure
        self._lock = threading.Lock()
        # What's on disk, by the file it was read from (None: not read yet).
        self._saved: tuple[Path, dict[str, Any]] | None = None
        # Everything not on disk: when it was worked out, and the value.
        self._recent: dict[Key, tuple[float, Any]] = {}

    def _load(self) -> dict[str, Any]:
        path = settings.cache_dir / self.filename
        if self._saved is None or self._saved[0] != path:
            values: dict[str, Any] = {}
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                if all(raw.get(k) == v for k, v in self.rules.items()):
                    values = dict(raw["values"])
            except FileNotFoundError:
                pass
            except Exception as exc:  # a broken cache is only worked out again
                logger.warning("%s: couldn't read %s: %s", self.name, path, exc)
            self._saved = (path, values)
        return self._saved[1]

    def _write(self, values: dict[str, Any]) -> None:
        path = settings.cache_dir / self.filename
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps({**self.rules, "values": values}, sort_keys=True), encoding="utf-8")
            os.replace(tmp, path)
        except OSError as exc:
            logger.warning("%s: couldn't write %s: %s", self.name, path, exc)

    def _measure_all(self, ticker: str, keys: list[Key], today: date, fetcher: HistoryFetcher) -> dict[Key, tuple[Any, bool]]:
        """Blocking."""
        bars = fetcher(ticker, (today - min(k.entry for k in keys)).days + self.lookback_days)
        return {k: self.measure(bars, k, today) for k in keys}

    async def lookup(
        self, keys: Iterable[Key], today: date, history_fetcher: HistoryFetcher | None = None
    ) -> tuple[dict[Key, Any], set[str]]:
        """Each key's value (None: there is none), and the tickers Yahoo
        couldn't be asked about, whose keys are left out."""
        fetcher = history_fetcher or market_data._fetch_history
        known: dict[Key, Any] = {}
        todo: dict[str, set[Key]] = {}
        with self._lock:
            saved = self._load()
            now = time.monotonic()
            for key in keys:
                if (value := saved.get(key.text())) is not None:
                    known[key] = value
                elif (hit := self._recent.get(key)) is not None and now - hit[0] < MEMORY_TTL_SECONDS:
                    known[key] = hit[1]
                else:
                    todo.setdefault(key.ticker, set()).add(key)

        loop = asyncio.get_running_loop()
        results = await asyncio.gather(
            *(loop.run_in_executor(_pool, self._measure_all, t, list(ks), today, fetcher) for t, ks in todo.items()),
            return_exceptions=True,
        )
        failed: set[str] = set()
        with self._lock:
            saved = self._load()
            wrote = False
            for ticker, result in zip(todo, results):
                if isinstance(result, BaseException):
                    logger.warning("%s: Yahoo lookup failed for %s: %s", self.name, ticker, result)
                    failed.add(ticker)
                    continue
                for key, (value, final) in result.items():
                    known[key] = value
                    if final and value is not None:
                        saved[key.text()] = value
                        wrote = True
                    else:
                        self._recent[key] = (time.monotonic(), value)
            if wrote:
                self._write(saved)
        return known, failed

    def reset_for_tests(self) -> None:
        self._saved = None
        self._recent.clear()
