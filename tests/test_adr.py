"""ADR% against hand-checked answers, with a fake price source and a temp
cache folder -- never Yahoo, never the real cache."""

import asyncio
import json
from datetime import date, timedelta

import pytest

from ibkr_pnl.config import settings
from ibkr_pnl.models import AdrItem, OHLCVBar
from ibkr_pnl.sources import adr

TODAY = date(2026, 6, 1)


def bar(day: date, high: float, low: float) -> OHLCVBar:
    return OHLCVBar(time=day, open=low, high=high, low=low, close=high, volume=1)


def weekdays(until: date, n: int) -> list[date]:
    """The n weekdays before `until`, oldest first."""
    out: list[date] = []
    d = until
    while len(out) < n:
        d -= timedelta(days=1)
        if d.weekday() < 5:
            out.append(d)
    return out[::-1]


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "cache_dir", tmp_path)
    adr.reset_for_tests()
    yield
    adr.reset_for_tests()


class Yahoo:
    def __init__(self, bars):
        self.bars = bars
        self.calls: list[tuple[str, int]] = []

    def __call__(self, ticker, lookback_days):
        self.calls.append((ticker, lookback_days))
        bars = self.bars(ticker) if callable(self.bars) else self.bars
        if isinstance(bars, Exception):
            raise bars
        return bars


def ask(yahoo, *items, today=TODAY):
    return asyncio.run(adr.at_entry([AdrItem(symbol=s, date=d) for s, d in items], history_fetcher=yahoo, today=today))


ENTRY = date(2026, 5, 4)


def test_the_formula_averages_high_over_low_over_20_days():
    days = weekdays(ENTRY, 20)
    bars = [bar(d, 110 if i < 10 else 104, 100) for i, d in enumerate(days)]
    assert ask(Yahoo(bars), ("AMATn", ENTRY)).values == [7.0]  # (10 x 1.10 + 10 x 1.04) / 20 - 1


def test_only_the_20_sessions_before_the_entry_day_count():
    days = weekdays(ENTRY, 21)
    bars = [bar(days[0], 300, 100), *(bar(d, 105, 100) for d in days[1:]), bar(ENTRY, 200, 100)]
    assert ask(Yahoo(bars), ("A", ENTRY)).values == [5.0]


def test_19_sessions_are_too_few():
    assert ask(Yahoo([bar(d, 105, 100) for d in weekdays(ENTRY, 19)]), ("A", ENTRY)).values == [None]


def test_a_stock_that_stopped_trading_before_the_entry_has_none():
    assert ask(Yahoo([bar(d, 105, 100) for d in weekdays(ENTRY - timedelta(days=30), 30)]), ("A", ENTRY)).values == [None]


def test_one_request_covers_every_entry_of_a_ticker():
    yahoo = Yahoo([bar(d, 105, 100) for d in weekdays(TODAY, 80)])
    got = ask(yahoo, ("An", ENTRY), ("A", ENTRY - timedelta(days=14)), ("An", ENTRY))
    assert got.values == [5.0, 5.0, 5.0]
    assert yahoo.calls == [("A", (TODAY - ENTRY).days + 14 + adr.LOOKBACK_DAYS)]


def test_a_settled_value_is_kept_on_disk():
    ask(Yahoo([bar(d, 105, 100) for d in weekdays(ENTRY, 20)]), ("A", ENTRY))
    adr.reset_for_tests()  # as after a restart
    again = Yahoo(RuntimeError("shouldn't be asked"))
    assert ask(again, ("A", ENTRY)).values == [5.0]
    assert again.calls == []


def test_a_recent_or_incomplete_value_is_not_kept_on_disk():
    recent = TODAY - timedelta(days=1)
    ask(Yahoo([bar(d, 105, 100) for d in weekdays(recent, 20)]), ("A", recent))
    gappy = [bar(d, 105, 100) for d in weekdays(ENTRY, 21)]
    gappy[10] = bar(gappy[10].time, float("nan"), float("nan"))
    assert ask(Yahoo(gappy), ("B", ENTRY)).values == [5.0]
    assert not (settings.cache_dir / "adr_entry.json").exists()


def test_no_data_is_remembered_for_a_while_but_a_failure_is_asked_again():
    none = Yahoo([])
    assert ask(none, ("GONE", ENTRY)).failed == []
    ask(none, ("GONE", ENTRY))
    assert len(none.calls) == 1
    down = Yahoo(lambda t: RuntimeError("429") if t == "A" else [bar(d, 105, 100) for d in weekdays(ENTRY, 20)])
    got = ask(down, ("An", ENTRY), ("B", ENTRY))
    assert (got.values, got.failed) == ([None, 5.0], ["An"])
    ask(down, ("An", ENTRY))
    assert [t for t, _ in down.calls].count("A") == 2


def test_a_broken_cache_file_is_worked_out_again():
    (settings.cache_dir / "adr_entry.json").write_text("{not json")
    assert ask(Yahoo([bar(d, 105, 100) for d in weekdays(ENTRY, 20)]), ("A", ENTRY)).values == [5.0]
    assert json.loads((settings.cache_dir / "adr_entry.json").read_text())["values"] == {"A|2026-05-04": 5.0}


def test_now_leaves_out_todays_unfinished_bar():
    bars = [bar(d, 105, 100) for d in weekdays(TODAY, 20)] + [bar(TODAY, 101, 100)]
    got = asyncio.run(adr.latest("An", history_fetcher=Yahoo(bars), today=TODAY))
    assert (got.ok, got.value, got.as_of) == (True, 5.0, date(2026, 5, 29))
    assert not asyncio.run(adr.latest("A", history_fetcher=Yahoo([]), today=TODAY)).ok
