"""Extended against hand-checked answers, with a fake price source and a temp
cache folder -- never Yahoo, never the real cache."""

import asyncio
from datetime import date, timedelta

import pytest

from ibkr_pnl.config import settings
from ibkr_pnl.models import ExtendedItem, OHLCVBar
from ibkr_pnl.sources import extended

TODAY = date(2026, 6, 1)
ENTRY = date(2026, 5, 4)
EXIT = date(2026, 5, 8)


def weekdays(first: date, last: date) -> list[date]:
    days = (last - first).days + 1
    return [d for d in (first + timedelta(days=i) for i in range(days)) if d.weekday() < 5]


def flat(day: date, **over) -> OHLCVBar:
    """A quiet day: closes at 100, 2 from high to low."""
    return OHLCVBar(**{"time": day, "open": 100, "high": 101, "low": 99, "close": 100, "volume": 1, **over})


def history(changes: dict[date, dict] | None = None, first=date(2026, 1, 5), last=date(2026, 5, 29)) -> list[OHLCVBar]:
    return [flat(d, **(changes or {}).get(d, {})) for d in weekdays(first, last)]


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "cache_dir", tmp_path)
    extended.reset_for_tests()
    yield
    extended.reset_for_tests()


class Yahoo:
    def __init__(self, bars):
        self.bars = bars
        self.calls = 0

    def __call__(self, ticker, lookback_days):
        self.calls += 1
        if isinstance(self.bars, Exception):
            raise self.bars
        return self.bars


def ask(yahoo, *items, today=TODAY):
    asked = [ExtendedItem(symbol=s, date=d, exit=x) for s, d, x in items]
    return asyncio.run(extended.at_entry(asked, history_fetcher=yahoo, today=today))


def test_it_is_the_day_before_the_entry_not_the_entry_day():
    bars = history({ENTRY: {"high": 150}})
    got = ask(Yahoo(bars), ("An", ENTRY, EXIT)).values[0]
    # The high is 1% above an average of 100, and ATR 2 is 1.98% of 101.
    assert got.before.day == date(2026, 5, 1)
    assert got.before.above_pct == 1.0
    assert got.before.multiple == pytest.approx(0.01 / (2 / 101))
    assert not got.before.climax


def test_the_peak_is_the_highest_day_from_entry_to_exit():
    up, after = date(2026, 5, 6), EXIT + timedelta(days=3)
    bars = history({up: {"high": 110}, after: {"high": 140}})
    got = ask(Yahoo(bars), ("A", ENTRY, EXIT)).values[0]
    # That day's range is 11, so ATR is (2 x 13 + 11) / 14.
    assert got.peak.day == up
    assert got.peak.multiple == pytest.approx(0.1 / (37 / 14 / 110))
    # Still held, it counts up to today.
    assert ask(Yahoo(bars), ("A", ENTRY, None)).values[0].peak.day == after


def test_a_climax_day_needs_the_stretch_the_body_and_a_higher_close():
    day = date(2026, 5, 1)
    big = {"open": 101, "high": 125, "low": 100, "close": 124}
    got = ask(Yahoo(history({day: big})), ("A", ENTRY, EXIT)).values[0].before
    assert got.climax and got.multiple >= 5
    small_body = {**big, "open": 123.5}
    assert not ask(Yahoo(history({day: small_body})), ("B", ENTRY, EXIT)).values[0].before.climax


def test_today_goes_by_the_last_price_not_the_high():
    bars = history({TODAY: {"high": 120, "close": 100}}, last=TODAY)
    got = asyncio.run(extended.latest("A", history_fetcher=Yahoo(bars), today=TODAY))
    assert (got.ok, got.value.day, got.value.above_pct) == (True, TODAY, 0.0)
    later = asyncio.run(extended.latest("A", history_fetcher=Yahoo(bars), today=TODAY + timedelta(days=1)))
    assert later.value.above_pct == 20.0


def test_too_little_history_or_a_stock_that_had_stopped_trading_has_none():
    days = weekdays(date(2026, 1, 5), date(2026, 5, 1))
    assert ask(Yahoo([flat(d) for d in days[-49:]]), ("A", ENTRY, EXIT)).values == [None]
    assert ask(Yahoo([flat(d) for d in days[-50:]]), ("B", ENTRY, EXIT)).values[0] is not None
    assert ask(Yahoo(history(last=date(2026, 4, 20))), ("C", ENTRY, EXIT)).values == [None]
    assert not asyncio.run(extended.latest("C", history_fetcher=Yahoo([]), today=TODAY)).ok


def test_only_a_trade_closed_for_a_few_days_is_kept_on_disk():
    bars = history()
    first = ask(Yahoo(bars), ("A", ENTRY, EXIT), ("A", ENTRY, None), ("A", ENTRY, date(2026, 5, 29)))
    extended.reset_for_tests()  # as after a restart
    down = Yahoo(RuntimeError("429"))
    again = ask(down, ("A", ENTRY, EXIT))
    assert (again.values, again.failed, down.calls) == (first.values[:1], [], 0)
    for still_open in (None, date(2026, 5, 29)):
        got = ask(down, ("An", ENTRY, still_open))
        assert (got.values, got.failed) == ([None], ["An"])


def test_a_gap_in_the_prices_is_not_kept_on_disk():
    nan = float("nan")
    bars = history({date(2026, 4, 15): {"high": nan, "low": nan, "open": nan, "close": nan}})
    assert ask(Yahoo(bars), ("A", ENTRY, EXIT)).values[0] is not None
    assert not (settings.cache_dir / "extended_entry.json").exists()
