"""The journal file: defaults, saving entries, pick-one groups, adding tags.
Every test writes to its own temp file -- never the real data/journal.json."""

import json

import pytest
from fastapi.testclient import TestClient

from ibkr_pnl import journal
from ibkr_pnl.config import settings
from ibkr_pnl.server import app

KEY = "PLTRn|long|2026-10-07|09:34:46"


@pytest.fixture(autouse=True)
def temp_journal(tmp_path, monkeypatch):
    path = tmp_path / "data" / "journal.json"
    monkeypatch.setattr(settings, "journal_path", path)
    return path


def test_no_file_means_default_groups_and_nothing_written(temp_journal):
    j = journal.read()
    assert [g.id for g in j.groups] == ["setup", "mistakes", "plan"]
    assert [g.pick for g in j.groups] == ["one", "any", "one"]
    assert "setup.breakout" in {t.id for t in j.groups[0].tags}
    assert j.entries == {}
    assert not temp_journal.exists()


def test_save_and_read_back(temp_journal):
    entry = journal.save_entry(KEY, ["setup.breakout", "mistakes.against-the-market"], "Stopped out.")
    assert entry is not None and entry.updated_at is not None
    again = journal.read().entries[KEY]
    assert again.tags == ["setup.breakout", "mistakes.against-the-market"]
    assert again.note == "Stopped out."
    assert json.loads(temp_journal.read_text())["entries"][KEY]["note"] == "Stopped out."


def test_pick_one_keeps_the_last_and_pick_any_keeps_all():
    entry = journal.save_entry(KEY, ["setup.breakout", "mistakes.chased", "setup.pullback", "mistakes.too-big", "plan.yes", "plan.no"], "")
    assert entry.tags == ["mistakes.chased", "setup.pullback", "mistakes.too-big", "plan.no"]


def test_empty_entry_is_removed():
    journal.save_entry(KEY, ["plan.yes"], "")
    assert journal.save_entry(KEY, [], "   \n") is None
    assert KEY not in journal.read().entries


def test_unknown_tag_is_refused():
    with pytest.raises(journal.JournalError):
        journal.save_entry(KEY, ["setup.nope"], "")


def test_add_tag_is_offered_everywhere_and_not_duplicated():
    groups = journal.add_tag("setup", "  VCP   base ")
    setup = next(g for g in groups if g.id == "setup")
    assert setup.tags[-1].id == "setup.vcp-base" and setup.tags[-1].name == "VCP base"
    assert len(journal.add_tag("setup", "vcp BASE")[0].tags) == len(setup.tags)
    # A name whose slug collides with another tag's still gets its own id.
    groups = journal.add_tag("setup", "VCP-base!")
    assert groups[0].tags[-1].id == "setup.vcp-base-2"
    assert journal.save_entry(KEY, ["setup.vcp-base"], "").tags == ["setup.vcp-base"]
    with pytest.raises(journal.JournalError):
        journal.add_tag("nope", "X")


def test_api_round_trip():
    client = TestClient(app)
    assert client.get("/api/journal").json()["entries"] == {}
    r = client.put("/api/journal/entry", json={"key": KEY, "tags": ["setup.gap-up"], "note": "Gap and go"})
    assert r.status_code == 200 and r.json()["tags"] == ["setup.gap-up"]
    assert client.get("/api/journal").json()["entries"][KEY]["note"] == "Gap and go"
    assert client.put("/api/journal/entry", json={"key": KEY, "tags": ["bad"], "note": ""}).status_code == 422
    groups = client.post("/api/journal/tags", json={"group": "mistakes", "name": "No stop"}).json()
    assert groups[1]["tags"][-1] == {"id": "mistakes.no-stop", "name": "No stop"}
    assert client.put("/api/journal/entry", json={"key": KEY, "tags": [], "note": ""}).json() is None
