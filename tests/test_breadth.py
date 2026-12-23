"""Breadth math against hand-checked answers, plus the cache and the missing-
file path -- all on tiny parquet files written to a temp dir, never the real
one."""

import asyncio
from datetime import date

import numpy as np
import pandas as pd
import pytest

from ibkr_pnl.config import settings
from ibkr_pnl.sources import breadth


def write_closes(path, closes: dict[str, list[float]], start="2024-01-01"):
    """Same layout as the real file: a Date index stored as a column, one
    float column per ticker."""
    n = len(next(iter(closes.values())))
    frame = pd.DataFrame(closes, index=pd.bdate_range(start, periods=n, name="Date"))
    frame.to_parquet(path)
    return frame.index


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "cache_dir", tmp_path / "cache")
    breadth.reset_for_tests()
    yield tmp_path
    breadth.reset_for_tests()


def test_counts_closes_strictly_above_their_sma(tmp_path):
    # 3-day SMA. On day 3: UP closes 3 > mean(1,2,3)=2; DOWN 1 < 2; FLAT 5 == 5
    # (not above); every name has a full window, so total is 3.
    path = tmp_path / "c.parquet"
    dates = write_closes(
        path,
        {"UP": [1, 2, 3, 4], "DOWN": [3, 2, 1, 0.5], "FLAT": [5, 5, 5, 5]},
    )
    series, as_of, n = breadth.compute(path, dates[0].date(), mas=(3,))
    pts = series[3]
    assert n == 3
    assert as_of == dates[-1].date()
    # The first two sessions have no 3-day SMA yet, so no reading.
    assert [p.date for p in pts] == [dates[2].date(), dates[3].date()]
    assert (pts[0].above, pts[0].total, pts[0].pct) == (1, 3, 33.3)
    assert (pts[1].above, pts[1].total) == (1, 3)


def test_start_date_still_uses_earlier_closes_as_warm_up(tmp_path):
    path = tmp_path / "c.parquet"
    dates = write_closes(path, {"A": [1, 2, 3, 4, 5, 6], "B": [6, 5, 4, 3, 2, 1]})
    series, _, _ = breadth.compute(path, dates[4].date(), mas=(3,))
    pts = series[3]
    # Readings start exactly at `start`, with a full SMA from the prior rows.
    assert [p.date for p in pts] == [dates[4].date(), dates[5].date()]
    assert all((p.above, p.total) == (1, 2) for p in pts)


def test_a_gap_in_the_window_drops_that_stock_from_the_count(tmp_path):
    path = tmp_path / "c.parquet"
    dates = write_closes(
        path,
        {"A": [1, 2, 3, 4, 5], "NEW": [np.nan, np.nan, 10, 11, 12]},
    )
    pts = breadth.compute(path, dates[0].date(), mas=(3,))[0][3]
    by_date = {p.date: p for p in pts}
    # NEW has only 1 then 2 closes on days 3 and 4 -- not counted yet.
    assert (by_date[dates[2].date()].above, by_date[dates[2].date()].total) == (1, 1)
    assert (by_date[dates[3].date()].above, by_date[dates[3].date()].total) == (1, 1)
    # Day 5 is NEW's third close: now it counts, and it's above.
    assert (by_date[dates[4].date()].above, by_date[dates[4].date()].total) == (2, 2)


def test_batching_does_not_change_the_result(tmp_path):
    rng = np.random.default_rng(7)
    closes = {f"T{i}": list(100 + rng.standard_normal(60).cumsum()) for i in range(23)}
    path = tmp_path / "c.parquet"
    dates = write_closes(path, closes)
    one = breadth.compute(path, dates[0].date(), mas=(5, 20), batch_columns=1)[0]
    many = breadth.compute(path, dates[0].date(), mas=(5, 20), batch_columns=1000)[0]
    assert one == many
    assert len(one[20]) == 60 - 19


def test_missing_file_is_a_soft_failure(isolated, monkeypatch):
    monkeypatch.setattr(settings, "breadth_close_path", isolated / "nope.parquet")
    r = asyncio.run(breadth.history(50))
    assert r.ok is False
    assert r.points == []
    assert "not found" in r.error


def test_result_is_cached_on_disk_and_reused_until_the_file_changes(isolated, monkeypatch):
    path = isolated / "c.parquet"
    dates = write_closes(path, {"A": [1, 2, 3, 4], "B": [4, 3, 2, 1]})
    monkeypatch.setattr(settings, "breadth_close_path", path)
    monkeypatch.setattr(settings, "breadth_start", dates[0].date())
    monkeypatch.setattr(breadth, "MAS", (3,))

    first = breadth.ensure()
    assert first is not None and (isolated / "cache" / "breadth_history.json").exists()

    # A fresh process (memo cleared) reads the JSON rather than recomputing.
    breadth.reset_for_tests()
    monkeypatch.setattr(breadth, "compute", lambda *a, **k: pytest.fail("recomputed"))
    again = breadth.ensure()
    assert again is not None and again.series == first.series

    # Rewriting the parquet invalidates both caches.
    write_closes(path, {"A": [1, 2, 3, 4, 5], "B": [4, 3, 2, 1, 9]})
    calls = []
    monkeypatch.setattr(
        breadth, "compute", lambda *a, **k: calls.append(1) or ({3: []}, date(2024, 1, 5), 2)
    )
    breadth.ensure()
    assert calls == [1]
