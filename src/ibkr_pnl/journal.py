"""The journal: tags and a note on each position, kept in one JSON file.

The file holds the tag groups (Setup, Mistakes, Plan, with whatever tags
have been added) and one entry per position that has anything written on
it. Until something is saved there is no file at all, and the groups are
the defaults below.

Positions carry no stable id from IBKR, so an entry is keyed by what does
not change over a position's life: symbol, direction, and the first entry's
date and time. The frontend builds that key (journalKey); here it is an
opaque string. Closing a position, or refetching the Flex statement, leaves
the key -- and so the note -- where it was.

Tag ids are "t" and a number from a counter kept in the file (next_tag),
handed out once and never reused -- not built from the tag's name or group,
so renaming a tag, moving it to another group, or deleting it and later
adding one with the same name never changes or revives what an old entry
points at. A file from before this (ids like "setup.breakout") is converted
the first time it's read, keeping a copy of the original beside it.

Writes go to a temp file then os.replace, so a crash mid-write leaves the
previous file intact rather than half a JSON document.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path

from .config import settings
from .models import JournalEntry, JournalFile, JournalGroup, JournalResponse, JournalTag

log = logging.getLogger(__name__)
_lock = threading.Lock()

TAG_ID = re.compile(r"^t[1-9]\d*$")

DEFAULT_GROUPS = [
    ("setup", "Setup", "one", "", ["Breakout", "Pullback", "Gap up", "Earnings", "Reversal"]),
    ("mistakes", "Mistakes", "any", "", ["Chased", "Against the market", "Too big", "Sold early"]),
    ("plan", "Plan", "one", "followed it?", ["Yes", "Partly", "No"]),
]


def default_journal() -> JournalFile:
    """The journal before anything is saved: the default groups, their tags
    numbered t1, t2, ... in order."""
    groups, n = [], 1
    for gid, name, pick, hint, tags in DEFAULT_GROUPS:
        groups.append(
            JournalGroup(id=gid, name=name, pick=pick, hint=hint, tags=[JournalTag(id=f"t{n + i}", name=t) for i, t in enumerate(tags)])
        )
        n += len(tags)
    return JournalFile(groups=groups, entries={}, next_tag=n)


class JournalError(ValueError):
    """A request the journal can't apply -- an unknown tag or group."""


def _path() -> Path:
    return settings.journal_path


def _backup_path(path: Path) -> Path:
    """Where a converted file's original is kept -- never overwriting an
    earlier copy."""
    base = path.with_name(f"{path.stem}.before-tag-ids{path.suffix}")
    n = 2
    while base.exists():
        base = path.with_name(f"{path.stem}.before-tag-ids-{n}{path.suffix}")
        n += 1
    return base


def _convert(path: Path, raw: str, data: dict) -> JournalFile:
    """A file from before counter ids: give each tag that lacks one the next
    number, in the order the tags appear, and point every entry at the new
    ids. Ids already in the new form are kept. Saves the result, after
    copying the original file aside."""
    groups = data.get("groups", [])
    taken = [int(t["id"][1:]) for g in groups for t in g.get("tags", []) if TAG_ID.match(str(t.get("id", "")))]
    n = max([data.get("next_tag", 0) - 1, *taken, 0]) + 1
    renamed: dict[str, str] = {}
    for g in groups:
        for t in g.get("tags", []):
            if not TAG_ID.match(str(t.get("id", ""))):
                renamed[t["id"]] = f"t{n}"
                t["id"] = f"t{n}"
                n += 1
    known = {t["id"] for g in groups for t in g.get("tags", [])}
    for entry in data.get("entries", {}).values():
        entry["tags"] = [renamed.get(t, t) for t in entry.get("tags", []) if renamed.get(t, t) in known]
    data["next_tag"] = n
    journal = JournalFile.model_validate(data)
    backup = _backup_path(path)
    backup.write_text(raw, encoding="utf-8")
    _save(journal)
    log.info("journal: gave %d tags counter ids (original kept at %s)", len(renamed), backup.name)
    return journal


def _load() -> JournalFile:
    path = _path()
    if not path.exists():
        return default_journal()
    raw = path.read_text(encoding="utf-8")
    data = json.loads(raw)
    tag_ids = [str(t.get("id", "")) for g in data.get("groups", []) for t in g.get("tags", [])]
    if "next_tag" not in data or not all(TAG_ID.match(t) for t in tag_ids):
        return _convert(path, raw, data)
    return JournalFile.model_validate(data)


def _save(journal: JournalFile) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(journal.model_dump(mode="json"), indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def read() -> JournalResponse:
    with _lock:
        j = _load()
        return JournalResponse(groups=j.groups, entries=j.entries)


def save_entry(key: str, tags: list[str], note: str) -> JournalEntry | None:
    """Replace one position's entry. Tags must exist; for a pick-one group
    only the last of its tags is kept. Nothing left (no tags, blank note)
    removes the entry, and returns None."""
    with _lock:
        journal = _load()
        group_of = {t.id: g for g in journal.groups for t in g.tags}
        unknown = [t for t in tags if t not in group_of]
        if unknown:
            raise JournalError(f"unknown tags: {unknown}")
        kept: list[str] = []
        for tag in dict.fromkeys(tags):  # de-dupe, keep order
            group = group_of[tag]
            if group.pick == "one":
                kept = [t for t in kept if group_of[t].id != group.id]
            kept.append(tag)
        if not kept and not note.strip():
            journal.entries.pop(key, None)
            _save(journal)
            return None
        entry = JournalEntry(tags=kept, note=note, updated_at=datetime.now(timezone.utc))
        journal.entries[key] = entry
        _save(journal)
        return entry


def add_tag(group_id: str, name: str) -> list[JournalGroup]:
    """Add a tag to one group, offered on every position from then on. A
    name the group already has (case aside) is left as it is."""
    name = " ".join(name.split())
    if not name:
        raise JournalError("a tag needs a name")
    with _lock:
        journal = _load()
        group = next((g for g in journal.groups if g.id == group_id), None)
        if group is None:
            raise JournalError(f"unknown group: {group_id}")
        if any(t.name.lower() == name.lower() for t in group.tags):
            return journal.groups
        group.tags.append(JournalTag(id=f"t{journal.next_tag}", name=name))
        journal.next_tag += 1
        _save(journal)
        return journal.groups
