"""Price change before entry, against hand-checked answers on tiny parquet
files written to a temp dir -- never the real one."""

import asyncio
from datetime import date

import numpy as np
import pandas as pd
import pytest

from ibkr_pnl.config import settings
from ibkr_pnl.models import PriceChangeItem
from ibkr_pnl.sources import price_change


def write_closes(path, closes: dict[str, list[float]], start="2024-01-01"):
    n = len(next(iter(closes.values())))
    frame = pd.DataFrame(closes, index=pd.bdate_range(start, periods=n, name="Date"))
    frame.to_parquet(path)
    return [d.date() for d in frame.index]


@pytest.fixture
def isolated(monkeypatch):
    monkeypatch.setattr(settings, "breadth_start", date(2024, 1, 1))
    price_change.reset_for_tests()
    yield
    price_change.reset_for_tests()


def test_change_runs_to_the_close_before_entry(tmp_path, isolated):
    path = tmp_path / "c.parquet"
    days = write_closes(path, {"AMAT": [100, 110, 120, 150, 999]})
    # Entry on the 5th session: the close before is 150 (4th), the entry
    # day's own 999 is never used.
    values, as_of = price_change.compute([("AMATn", days[4])], [1, 3, 4], path)
    assert values == [[25.0, 50.0, None]]  # 150/120, 150/100; only 3 sessions before
    assert as_of == days[-1]


def test_missing_ticker_and_too_little_history_are_none(tmp_path, isolated):
    path = tmp_path / "c.parquet"
    days = write_closes(path, {"A": [10, 11, 12]})
    values, _ = price_change.compute([("YNDX", days[2]), ("A", days[0])], [1], path)
    assert values == [[None], [None]]


def test_gaps_in_a_tickers_history_are_skipped_not_counted(tmp_path, isolated):
    path = tmp_path / "c.parquet"
    days = write_closes(path, {"A": [100, np.nan, 120, 90]})
    # Sessions with a close before day 4: 100, 120. One session back is 100.
    values, _ = price_change.compute([("A", days[3])], [1], path)
    assert values == [[20.0]]


def test_a_changed_file_is_read_again(tmp_path, isolated):
    path = tmp_path / "c.parquet"
    days = write_closes(path, {"A": [100, 200, 0]})
    assert price_change.compute([("A", days[2])], [1], path)[0] == [[100.0]]
    write_closes(path, {"A": [100, 150, 0, 0]})
    assert price_change.compute([("A", days[2])], [1], path)[0] == [[50.0]]


def test_missing_file_is_not_ok(tmp_path, isolated, monkeypatch):
    monkeypatch.setattr(settings, "breadth_close_path", tmp_path / "nope.parquet")
    r = asyncio.run(price_change.changes([PriceChangeItem(symbol="A", date=date(2024, 1, 5))], [5]))
    assert not r.ok and "not found" in r.error
