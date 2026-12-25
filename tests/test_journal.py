"""The journal file: defaults, entries, pick-one groups, editing tags and
groups, and upgrading a file from an older version. Every test writes to
its own temp file -- never the real data/journal.json."""

import json

import pytest
from fastapi.testclient import TestClient

from ibkr_pnl import journal
from ibkr_pnl.config import settings
from ibkr_pnl.server import app

KEY = "PLTRn|long|2026-10-07|09:34:46"
KEY2 = "HPEn|long|2026-08-06|12:32:00"
# Defaults: g1 Setup t1-t5 (pick one), g2 Mistakes t6-t9 (pick any),
# g3 Plan t10-t12 (pick one).


@pytest.fixture(autouse=True)
def temp_journal(tmp_path, monkeypatch):
    path = tmp_path / "data" / "journal.json"
    monkeypatch.setattr(settings, "journal_path", path)
    return path


def ids(j, group=None):
    return [t.id for g in j.groups if group in (None, g.id) for t in g.tags]


def test_no_file_means_default_groups_and_nothing_written(temp_journal):
    j = journal.read()
    assert [(g.id, g.name, g.pick) for g in j.groups] == [("g1", "Setup", "one"), ("g2", "Mistakes", "any"), ("g3", "Plan", "one")]
    assert [(t.id, t.name) for t in j.groups[0].tags][:2] == [("t1", "Breakout"), ("t2", "Pullback")]
    assert ids(j, "g3") == ["t10", "t11", "t12"]
    assert all(t.color in journal.PALETTE for g in j.groups for t in g.tags)
    assert j.palette == journal.PALETTE and j.entries == {}
    assert not temp_journal.exists()


def test_save_and_read_back(temp_journal):
    entry = journal.save_entry(KEY, ["t1", "t7"], "Stopped out.")
    assert entry is not None and entry.updated_at is not None
    again = journal.read().entries[KEY]
    assert again.tags == ["t1", "t7"] and again.note == "Stopped out."
    stored = json.loads(temp_journal.read_text())
    assert (stored["version"], stored["next_tag"], stored["next_group"]) == (2, 13, 4)
    assert "palette" not in stored


def test_pick_one_keeps_the_last_and_pick_any_keeps_all():
    entry = journal.save_entry(KEY, ["t1", "t6", "t2", "t8", "t10", "t12"], "")
    assert entry.tags == ["t6", "t2", "t8", "t12"]


def test_empty_entry_is_removed():
    journal.save_entry(KEY, ["t10"], "")
    assert journal.save_entry(KEY, [], "   \n") is None
    assert KEY not in journal.read().entries


def test_unknown_tag_is_refused():
    with pytest.raises(journal.JournalError):
        journal.save_entry(KEY, ["t99"], "")


# ── Tags ──


def test_add_tag_takes_the_next_number_and_an_unused_colour(temp_journal):
    j = journal.add_tag("g1", "  VCP   base ", meaning=" Tight  base ")
    tag = j.groups[0].tags[-1]
    assert (tag.id, tag.name, tag.meaning) == ("t13", "VCP base", "Tight base")
    assert tag.color not in {t.color for t in j.groups[0].tags[:-1]}
    # The same name again (case aside) is the existing tag, not a new one.
    assert ids(journal.add_tag("g1", "vcp BASE")) == ids(j)
    assert journal.add_tag("g2", "No stop", color=journal.RED).groups[1].tags[-1].id == "t14"
    assert json.loads(temp_journal.read_text())["next_tag"] == 15
    with pytest.raises(journal.JournalError):
        journal.add_tag("g1", "Bad", color="#123456")
    with pytest.raises(journal.JournalError) as e:
        journal.add_tag("g9", "X")
    assert e.value.status == 404


def test_rename_recolour_and_archive_keep_the_id_on_positions():
    journal.save_entry(KEY, ["t1"], "")
    j = journal.update_tag("t1", name="Range breakout", color=journal.SLATE, meaning="Out of a range", archived=True)
    tag = j.groups[0].tags[0]
    assert (tag.id, tag.name, tag.color, tag.meaning, tag.archived) == ("t1", "Range breakout", journal.SLATE, "Out of a range", True)
    assert j.entries[KEY].tags == ["t1"]
    # An archived tag can still be saved on a position (keeping it).
    assert journal.save_entry(KEY, ["t1", "t6"], "").tags == ["t1", "t6"]
    assert not journal.update_tag("t1", archived=False).groups[0].tags[0].archived
    with pytest.raises(journal.JournalError):
        journal.update_tag("t1", name="pullback")  # Setup already has Pullback


def test_move_a_tag_to_another_group():
    j = journal.update_tag("t4", group="g2")
    assert "t4" not in ids(j, "g1") and ids(j, "g2")[-1] == "t4"
    # Into a pick-one group, refused while a position would have two of its tags.
    journal.save_entry(KEY, ["t1", "t6"], "")
    with pytest.raises(journal.JournalError) as e:
        journal.update_tag("t6", group="g1")
    assert "1 position would have two Setup tags" in str(e.value)
    assert journal.update_tag("t7", group="g1").groups[0].tags[-1].id == "t7"  # no one has t7


def test_delete_only_an_unused_tag():
    journal.save_entry(KEY, ["t6"], "")
    with pytest.raises(journal.JournalError) as e:
        journal.delete_tag("t6")
    assert e.value.status == 409 and "1 position has Chased" in str(e.value)
    j = journal.delete_tag("t8")
    assert "t8" not in ids(j)
    # A deleted number is never handed out again.
    assert journal.add_tag("g2", "Too big").groups[1].tags[-1].id == "t13"


def test_merge_folds_a_tag_into_another_of_its_group():
    journal.add_tag("g2", "Chase")  # t13, a duplicate of Chased (t6)
    journal.save_entry(KEY, ["t13", "t7"], "")
    journal.save_entry(KEY2, ["t13", "t6"], "")
    j = journal.merge_tag("t13", "t6")
    assert "t13" not in ids(j)
    assert j.entries[KEY].tags == ["t6", "t7"] and j.entries[KEY2].tags == ["t6"]
    with pytest.raises(journal.JournalError):
        journal.merge_tag("t7", "t1")  # Setup, not Mistakes
    with pytest.raises(journal.JournalError):
        journal.merge_tag("t7", "t7")


def test_reorder_a_group():
    assert ids(journal.reorder_tags("g3", ["t12", "t10", "t11"]), "g3") == ["t12", "t10", "t11"]
    for bad in (["t12", "t10"], ["t12", "t10", "t10"], ["t12", "t10", "t1"]):
        with pytest.raises(journal.JournalError):
            journal.reorder_tags("g3", bad)


# ── Groups ──


def test_add_rename_and_delete_a_group(temp_journal):
    j = journal.add_group("Market", "one", " weak? ")
    g = j.groups[-1]
    assert (g.id, g.name, g.pick, g.hint, g.tags) == ("g4", "Market", "one", "weak?", [])
    with pytest.raises(journal.JournalError):
        journal.add_group("market")
    assert journal.update_group("g4", name="Market mood", hint="").groups[-1].name == "Market mood"
    journal.add_tag("g4", "Risk on")
    assert [g.id for g in journal.delete_group("g4").groups] == ["g1", "g2", "g3"]
    assert journal.add_group("Emotion").groups[-1].id == "g5"


def test_a_group_in_use_is_not_deleted():
    journal.save_entry(KEY, ["t11"], "")
    with pytest.raises(journal.JournalError) as e:
        journal.delete_group("g3")
    assert e.value.status == 409


def test_switching_to_pick_one_waits_for_positions_with_two_tags():
    journal.save_entry(KEY, ["t6", "t7"], "")
    with pytest.raises(journal.JournalError) as e:
        journal.update_group("g2", pick="one")
    assert "1 position has more than one Mistakes tag" in str(e.value)
    journal.save_entry(KEY, ["t6"], "")
    assert journal.update_group("g2", pick="one").groups[1].pick == "one"


# ── Upgrading older files ──

V0_FILE = {  # tag ids built from names, no counters, no colours
    "groups": [
        {"id": "setup", "name": "Setup", "pick": "one", "hint": "",
         "tags": [{"id": "setup.breakout", "name": "Breakout"}, {"id": "setup.vcp", "name": "VCP"}]},
        {"id": "mistakes", "name": "Mistakes", "pick": "any", "hint": "",
         "tags": [{"id": "mistakes.chased", "name": "Chased"}]},
    ],
    "entries": {
        KEY: {"tags": ["mistakes.chased", "setup.vcp"], "note": "Kept", "updated_at": None},
        KEY2: {"tags": ["setup.gone"], "note": "x", "updated_at": None},
    },
}


def test_an_old_file_is_upgraded_once(temp_journal):
    temp_journal.parent.mkdir(parents=True)
    temp_journal.write_text(json.dumps(V0_FILE))
    j = journal.read()
    assert [(g.id, g.name) for g in j.groups] == [("g1", "Setup"), ("g2", "Mistakes")]
    assert [(t.id, t.name, t.color) for g in j.groups for t in g.tags] == [
        ("t1", "Breakout", journal.BLUE), ("t2", "VCP", journal.PALETTE[1]), ("t3", "Chased", journal.ORANGE)]
    assert j.entries[KEY].tags == ["t3", "t2"] and j.entries[KEY].note == "Kept"
    # A tag no group has any more is dropped; the entry and its note stay.
    assert j.entries[KEY2].tags == [] and j.entries[KEY2].note == "x"
    stored = json.loads(temp_journal.read_text())
    assert (stored["version"], stored["next_tag"], stored["next_group"]) == (2, 4, 3)
    backup = temp_journal.with_name("journal.before-upgrade.json")
    assert json.loads(backup.read_text()) == V0_FILE
    # Reading again changes nothing and makes no second copy.
    assert journal.read() == j
    assert sorted(p.name for p in temp_journal.parent.iterdir()) == ["journal.before-upgrade.json", "journal.json"]


def test_a_file_with_counter_tag_ids_keeps_them(temp_journal):
    v1 = json.loads(json.dumps(V0_FILE))  # the counter-id file before groups were numbered
    for g, tags in zip(v1["groups"], (["t1", "t5"], ["t6"])):
        for t, new in zip(g["tags"], tags):
            t["id"] = new
    v1["entries"][KEY]["tags"] = ["t6", "t5"]
    v1["next_tag"] = 13
    temp_journal.parent.mkdir(parents=True)
    temp_journal.write_text(json.dumps(v1))
    j = journal.read()
    assert ids(j) == ["t1", "t5", "t6"] and j.entries[KEY].tags == ["t6", "t5"]
    assert json.loads(temp_journal.read_text())["next_tag"] == 13
    # An earlier backup is never overwritten.
    temp_journal.write_text(json.dumps(v1))
    journal.read()
    assert sorted(p.name for p in temp_journal.parent.iterdir()) == [
        "journal.before-upgrade-2.json", "journal.before-upgrade.json", "journal.json"]


# ── API ──


def test_api_round_trip():
    client = TestClient(app)
    body = client.get("/api/journal").json()
    assert body["entries"] == {} and body["palette"] == journal.PALETTE and "next_tag" not in body
    r = client.put("/api/journal/entry", json={"key": KEY, "tags": ["t3"], "note": "Gap and go"})
    assert r.status_code == 200 and r.json()["tags"] == ["t3"]
    assert client.put("/api/journal/entry", json={"key": KEY, "tags": ["bad"], "note": ""}).status_code == 422
    groups = client.post("/api/journal/tags", json={"group": "g2", "name": "No stop"}).json()["groups"]
    assert groups[1]["tags"][-1]["id"] == "t13"
    r = client.patch("/api/journal/tags/t13", json={"name": "No stop loss", "archived": True})
    assert r.json()["groups"][1]["tags"][-1] | {"color": None} == {
        "id": "t13", "name": "No stop loss", "color": None, "meaning": "", "archived": True}
    assert client.delete("/api/journal/tags/t3").status_code == 409
    assert client.delete("/api/journal/tags/t99").status_code == 404
    assert client.post("/api/journal/tags/t13/merge", json={"into": "t6"}).status_code == 200
    assert client.put("/api/journal/groups/g3/order", json={"ids": ["t12", "t11", "t10"]}).status_code == 200
    g = client.post("/api/journal/groups", json={"name": "Market", "pick": "one"}).json()["groups"][-1]
    assert g["id"] == "g4"
    assert client.patch("/api/journal/groups/g4", json={"name": "Mood"}).json()["groups"][-1]["name"] == "Mood"
    assert client.delete("/api/journal/groups/g4").status_code == 200
    assert client.put("/api/journal/entry", json={"key": KEY, "tags": [], "note": ""}).json() is None
