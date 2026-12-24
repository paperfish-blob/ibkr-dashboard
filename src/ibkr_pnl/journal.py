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

Writes go to a temp file then os.replace, so a crash mid-write leaves the
previous file intact rather than half a JSON document.
"""

from __future__ import annotations

import json
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path

from .config import settings
from .models import JournalEntry, JournalGroup, JournalResponse, JournalTag

_lock = threading.Lock()


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "tag"


def _group(gid: str, name: str, pick: str, hint: str, tags: list[str]) -> JournalGroup:
    return JournalGroup(
        id=gid, name=name, pick=pick, hint=hint, tags=[JournalTag(id=f"{gid}.{_slug(t)}", name=t) for t in tags]
    )


def default_groups() -> list[JournalGroup]:
    return [
        _group("setup", "Setup", "one", "", ["Breakout", "Pullback", "Gap up", "Earnings", "Reversal"]),
        _group("mistakes", "Mistakes", "any", "", ["Chased", "Against the market", "Too big", "Sold early"]),
        _group("plan", "Plan", "one", "followed it?", ["Yes", "Partly", "No"]),
    ]


class JournalError(ValueError):
    """A request the journal can't apply -- an unknown tag or group."""


def _path() -> Path:
    return settings.journal_path


def _load() -> JournalResponse:
    path = _path()
    if not path.exists():
        return JournalResponse(groups=default_groups(), entries={})
    data = json.loads(path.read_text(encoding="utf-8"))
    return JournalResponse.model_validate(data)


def _save(journal: JournalResponse) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(journal.model_dump(mode="json"), indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def read() -> JournalResponse:
    with _lock:
        return _load()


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
        ids = {t.id for g in journal.groups for t in g.tags}
        base = f"{group.id}.{_slug(name)}"
        tid, n = base, 2
        while tid in ids:
            tid, n = f"{base}-{n}", n + 1
        group.tags.append(JournalTag(id=tid, name=name))
        _save(journal)
        return journal.groups
