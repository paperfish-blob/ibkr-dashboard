"""The journal file: defaults, saving entries, pick-one groups, adding tags,
and converting a file from before counter ids. Every test writes to its own
temp file -- never the real data/journal.json."""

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
    assert [(t.id, t.name) for t in j.groups[0].tags][:2] == [("t1", "Breakout"), ("t2", "Pullback")]
    assert [t.id for t in j.groups[2].tags] == ["t10", "t11", "t12"]
    assert j.entries == {}
    assert not temp_journal.exists()


def test_save_and_read_back(temp_journal):
    entry = journal.save_entry(KEY, ["t1", "t7"], "Stopped out.")
    assert entry is not None and entry.updated_at is not None
    again = journal.read().entries[KEY]
    assert again.tags == ["t1", "t7"]
    assert again.note == "Stopped out."
    stored = json.loads(temp_journal.read_text())
    assert stored["entries"][KEY]["note"] == "Stopped out." and stored["next_tag"] == 13


def test_pick_one_keeps_the_last_and_pick_any_keeps_all():
    # t1/t2 Setup (pick one), t6/t8 Mistakes (pick any), t10/t12 Plan (pick one)
    entry = journal.save_entry(KEY, ["t1", "t6", "t2", "t8", "t10", "t12"], "")
    assert entry.tags == ["t6", "t2", "t8", "t12"]


def test_empty_entry_is_removed():
    journal.save_entry(KEY, ["t10"], "")
    assert journal.save_entry(KEY, [], "   \n") is None
    assert KEY not in journal.read().entries


def test_unknown_tag_is_refused():
    with pytest.raises(journal.JournalError):
        journal.save_entry(KEY, ["t99"], "")


def test_add_tag_takes_the_next_number_and_is_not_duplicated(temp_journal):
    groups = journal.add_tag("setup", "  VCP   base ")
    setup = next(g for g in groups if g.id == "setup")
    assert (setup.tags[-1].id, setup.tags[-1].name) == ("t13", "VCP base")
    assert len(journal.add_tag("setup", "vcp BASE")[0].tags) == len(setup.tags)
    # Numbers come from the counter, whatever the group or name.
    groups = journal.add_tag("mistakes", "VCP-base!")
    assert groups[1].tags[-1].id == "t14"
    assert json.loads(temp_journal.read_text())["next_tag"] == 15
    assert journal.save_entry(KEY, ["t13"], "").tags == ["t13"]
    with pytest.raises(journal.JournalError):
        journal.add_tag("nope", "X")


def test_api_round_trip():
    client = TestClient(app)
    assert client.get("/api/journal").json()["entries"] == {}
    r = client.put("/api/journal/entry", json={"key": KEY, "tags": ["t3"], "note": "Gap and go"})
    assert r.status_code == 200 and r.json()["tags"] == ["t3"]
    assert client.get("/api/journal").json()["entries"][KEY]["note"] == "Gap and go"
    assert client.put("/api/journal/entry", json={"key": KEY, "tags": ["bad"], "note": ""}).status_code == 422
    groups = client.post("/api/journal/tags", json={"group": "mistakes", "name": "No stop"}).json()
    assert groups[1]["tags"][-1] == {"id": "t13", "name": "No stop"}
    assert "next_tag" not in client.get("/api/journal").json()
    assert client.put("/api/journal/entry", json={"key": KEY, "tags": [], "note": ""}).json() is None


OLD_FILE = {
    "groups": [
        {"id": "setup", "name": "Setup", "pick": "one", "hint": "",
         "tags": [{"id": "setup.breakout", "name": "Breakout"}, {"id": "setup.vcp", "name": "VCP"}]},
        {"id": "mistakes", "name": "Mistakes", "pick": "any", "hint": "",
         "tags": [{"id": "mistakes.chased", "name": "Chased"}]},
    ],
    "entries": {
        KEY: {"tags": ["mistakes.chased", "setup.vcp"], "note": "Kept", "updated_at": None},
        "HPEn|long|2026-08-06|12:32:00": {"tags": ["setup.gone"], "note": "x", "updated_at": None},
    },
}


def test_a_file_from_before_counter_ids_is_converted_once(temp_journal):
    temp_journal.parent.mkdir(parents=True)
    temp_journal.write_text(json.dumps(OLD_FILE))
    j = journal.read()
    assert [(t.id, t.name) for g in j.groups for t in g.tags] == [("t1", "Breakout"), ("t2", "VCP"), ("t3", "Chased")]
    assert j.entries[KEY].tags == ["t3", "t2"] and j.entries[KEY].note == "Kept"
    # A tag no group has any more is dropped; the entry and its note stay.
    assert j.entries["HPEn|long|2026-08-06|12:32:00"].tags == []
    stored = json.loads(temp_journal.read_text())
    assert stored["next_tag"] == 4
    # The original is kept beside it, untouched.
    backup = temp_journal.with_name("journal.before-tag-ids.json")
    assert json.loads(backup.read_text()) == OLD_FILE
    # Reading again changes nothing and makes no second copy.
    assert journal.read() == j
    assert sorted(p.name for p in temp_journal.parent.iterdir()) == ["journal.before-tag-ids.json", "journal.json"]
    assert journal.add_tag("setup", "Pullback")[0].tags[-1].id == "t4"


def test_converting_keeps_ids_already_in_the_new_form(temp_journal):
    mixed = json.loads(json.dumps(OLD_FILE))
    mixed["groups"][0]["tags"][0]["id"] = "t7"
    mixed["entries"][KEY]["tags"] = ["t7", "mistakes.chased"]
    temp_journal.parent.mkdir(parents=True)
    temp_journal.write_text(json.dumps(mixed))
    j = journal.read()
    assert [t.id for g in j.groups for t in g.tags] == ["t7", "t8", "t9"]
    assert j.entries[KEY].tags == ["t7", "t9"]
