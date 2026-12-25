"""The journal: tags and a note on each position, kept in one JSON file.

The file holds the tag groups (Setup, Mistakes, Plan, and any added since,
each with its tags) and one entry per position that has anything written on
it. Until something is saved there is no file at all, and the groups are
the defaults below.

Positions carry no stable id from IBKR, so an entry is keyed by what does
not change over a position's life: symbol, direction, and the first entry's
date and time. The frontend builds that key (journalKey); here it is an
opaque string. Closing a position, or refetching the Flex statement, leaves
the key -- and so the note -- where it was.

Tag ids are "t" and a number, group ids "g" and a number, from counters
kept in the file (next_tag, next_group): handed out once and never reused,
and never built from a name. So renaming a tag or group, moving a tag to
another group, or deleting one and later adding another by the same name
never changes or revives what an old entry points at. A file from before
this (ids like "setup.breakout", no colours) is upgraded the first time
it's read, keeping a copy of the original beside it.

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

VERSION = 2
TAG_ID = re.compile(r"^t[1-9]\d*$")
GROUP_ID = re.compile(r"^g[1-9]\d*$")

# The colours a tag can take -- the Journal page's swatches.
PALETTE = ["#5b6cff", "#0ea5e9", "#14b8a6", "#16a34a", "#f59e0b", "#f97316", "#ef4444", "#a855f7", "#64748b"]
BLUE, SKY, TEAL, GREEN, AMBER, ORANGE, RED, PURPLE, SLATE = PALETTE

DEFAULT_GROUPS = [
    ("Setup", "one", "", [("Breakout", BLUE), ("Pullback", SKY), ("Gap up", TEAL), ("Earnings", AMBER), ("Reversal", PURPLE)]),
    ("Mistakes", "any", "", [("Chased", ORANGE), ("Against the market", RED), ("Too big", RED), ("Sold early", SLATE)]),
    ("Plan", "one", "followed it?", [("Yes", GREEN), ("Partly", AMBER), ("No", RED)]),
]
# What an upgraded file's default-named tags are coloured.
DEFAULT_COLORS = {name.lower(): color for *_, tags in DEFAULT_GROUPS for name, color in tags}


class JournalError(ValueError):
    """A request the journal can't apply. `status`: 422 for a bad request,
    404 for an unknown tag or group, 409 when positions still use it."""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


def default_journal() -> JournalFile:
    """The journal before anything is saved: the default groups g1-g3, their
    tags numbered t1, t2, ... in order."""
    groups, n = [], 1
    for gi, (name, pick, hint, tags) in enumerate(DEFAULT_GROUPS, start=1):
        groups.append(
            JournalGroup(
                id=f"g{gi}",
                name=name,
                pick=pick,
                hint=hint,
                tags=[JournalTag(id=f"t{n + i}", name=t, color=c) for i, (t, c) in enumerate(tags)],
            )
        )
        n += len(tags)
    return JournalFile(version=VERSION, groups=groups, entries={}, next_tag=n, next_group=len(groups) + 1)


def _path() -> Path:
    return settings.journal_path


def _backup_path(path: Path) -> Path:
    """Where an upgraded file's original is kept -- never overwriting an
    earlier copy."""
    base = path.with_name(f"{path.stem}.before-upgrade{path.suffix}")
    n = 2
    while base.exists():
        base = path.with_name(f"{path.stem}.before-upgrade-{n}{path.suffix}")
        n += 1
    return base


def _next_free(ids: list[str], prefix: str, start: int) -> int:
    taken = [int(i[1:]) for i in ids if re.match(rf"^{prefix}[1-9]\d*$", i)]
    return max([start - 1, *taken, 0]) + 1


def _upgrade(path: Path, raw: str, data: dict) -> JournalFile:
    """A file from an older version: number every tag and group that lacks
    a counter id (in file order), point every entry at the new tag ids,
    and colour the tags that have none. Ids already in the new form are
    kept. Saves the result, after copying the original file aside."""
    groups = data.get("groups", [])
    tags = [t for g in groups for t in g.get("tags", [])]

    n = _next_free([str(t.get("id", "")) for t in tags], "t", data.get("next_tag", 1))
    renamed: dict[str, str] = {}
    for t in tags:
        if not TAG_ID.match(str(t.get("id", ""))):
            renamed[t["id"]] = f"t{n}"
            t["id"] = f"t{n}"
            n += 1
    data["next_tag"] = n

    m = _next_free([str(g.get("id", "")) for g in groups], "g", data.get("next_group", 1))
    for g in groups:
        if not GROUP_ID.match(str(g.get("id", ""))):
            g["id"] = f"g{m}"
            m += 1
    data["next_group"] = m

    for g in groups:
        for i, t in enumerate(g.get("tags", [])):
            if t.get("color") not in PALETTE:
                t["color"] = DEFAULT_COLORS.get(str(t.get("name", "")).lower(), PALETTE[i % len(PALETTE)])

    known = {t["id"] for t in tags}
    for entry in data.get("entries", {}).values():
        entry["tags"] = [renamed.get(t, t) for t in entry.get("tags", []) if renamed.get(t, t) in known]
    data["version"] = VERSION

    journal = JournalFile.model_validate(data)
    backup = _backup_path(path)
    backup.write_text(raw, encoding="utf-8")
    _save(journal)
    log.info("journal: upgraded to version %d (original kept at %s)", VERSION, backup.name)
    return journal


def _load() -> JournalFile:
    path = _path()
    if not path.exists():
        return default_journal()
    raw = path.read_text(encoding="utf-8")
    data = json.loads(raw)
    if data.get("version") != VERSION:
        return _upgrade(path, raw, data)
    return JournalFile.model_validate(data)


def _save(journal: JournalFile) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(journal.model_dump(mode="json"), indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _response(j: JournalFile) -> JournalResponse:
    return JournalResponse(groups=j.groups, entries=j.entries, palette=PALETTE)


def read() -> JournalResponse:
    with _lock:
        return _response(_load())


# ── Lookups and checks ───────────────────────────────────────────────────


def _group(j: JournalFile, group_id: str) -> JournalGroup:
    group = next((g for g in j.groups if g.id == group_id), None)
    if group is None:
        raise JournalError(f"unknown group: {group_id}", 404)
    return group


def _tag(j: JournalFile, tag_id: str) -> tuple[JournalTag, JournalGroup]:
    for g in j.groups:
        for t in g.tags:
            if t.id == tag_id:
                return t, g
    raise JournalError(f"unknown tag: {tag_id}", 404)


def _uses(j: JournalFile, tag_ids: set[str]) -> int:
    """How many positions carry any of these tags."""
    return sum(1 for e in j.entries.values() if tag_ids.intersection(e.tags))


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _clean_name(name: str, what: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise JournalError(f"a {what} needs a name")
    return name


def _check_name_free(group: JournalGroup, name: str, skip: str | None = None) -> None:
    if any(t.name.lower() == name.lower() and t.id != skip for t in group.tags):
        raise JournalError(f'{group.name} already has a tag called "{name}"')


def _check_color(color: str) -> None:
    if color not in PALETTE:
        raise JournalError(f"colour must be one of {PALETTE}")


def _pick_one_clashes(j: JournalFile, tag_ids: set[str]) -> int:
    """Positions that carry two or more of these tags -- which a pick-one
    group can't hold."""
    return sum(1 for e in j.entries.values() if len(tag_ids.intersection(e.tags)) > 1)


def _unused_color(group: JournalGroup) -> str:
    used = {t.color for t in group.tags}
    return next((c for c in PALETTE if c not in used), PALETTE[len(group.tags) % len(PALETTE)])


# ── Entries ──────────────────────────────────────────────────────────────


def save_entry(key: str, tags: list[str], note: str) -> JournalEntry | None:
    """Replace one position's entry. Tags must exist (an archived one too, so
    old positions keep theirs); for a pick-one group only the last of its
    tags is kept. Nothing left (no tags, blank note) removes the entry, and
    returns None."""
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


# ── Tags ─────────────────────────────────────────────────────────────────


def add_tag(group_id: str, name: str, color: str = "", meaning: str = "") -> JournalResponse:
    """Add a tag to one group, offered on every position from then on. A
    name the group already has (case aside) is left as it is -- so the
    Journal card's "+ tag" can't make a duplicate."""
    name = _clean_name(name, "tag")
    with _lock:
        journal = _load()
        group = _group(journal, group_id)
        if any(t.name.lower() == name.lower() for t in group.tags):
            return _response(journal)
        if color:
            _check_color(color)
        group.tags.append(
            JournalTag(
                id=f"t{journal.next_tag}", name=name, color=color or _unused_color(group), meaning=" ".join(meaning.split())
            )
        )
        journal.next_tag += 1
        _save(journal)
        return _response(journal)


def update_tag(
    tag_id: str,
    *,
    name: str | None = None,
    color: str | None = None,
    meaning: str | None = None,
    group: str | None = None,
    archived: bool | None = None,
) -> JournalResponse:
    """Change a tag. Moving it into a pick-one group is refused while a
    position would end up with two of that group's tags."""
    with _lock:
        journal = _load()
        tag, current = _tag(journal, tag_id)
        target = current if group is None or group == current.id else _group(journal, group)
        new_name = tag.name if name is None else _clean_name(name, "tag")
        if name is not None or target is not current:
            _check_name_free(target, new_name, skip=tag.id)
        if color is not None:
            _check_color(color)
        if target is not current and target.pick == "one":
            clashes = _pick_one_clashes(journal, {t.id for t in target.tags} | {tag.id})
            if clashes:
                raise JournalError(
                    f"{_plural(clashes, 'position', 'positions')} would have two {target.name} tags,"
                    f" and {target.name} allows one"
                )
        tag.name = new_name
        if color is not None:
            tag.color = color
        if meaning is not None:
            tag.meaning = " ".join(meaning.split())
        if archived is not None:
            tag.archived = archived
        if target is not current:
            current.tags.remove(tag)
            target.tags.append(tag)
        _save(journal)
        return _response(journal)


def delete_tag(tag_id: str) -> JournalResponse:
    """Delete a tag no position carries. One in use is archived or merged
    instead, so no position loses a tag without saying so."""
    with _lock:
        journal = _load()
        tag, group = _tag(journal, tag_id)
        used = _uses(journal, {tag.id})
        if used:
            raise JournalError(
                f"{_plural(used, 'position has', 'positions have')} {tag.name}: archive it, or merge it into another tag",
                409,
            )
        group.tags.remove(tag)
        _save(journal)
        return _response(journal)


def merge_tag(tag_id: str, into: str) -> JournalResponse:
    """Fold a tag into another of the same group: every position that has
    it gets `into` instead, and the tag is removed."""
    with _lock:
        journal = _load()
        tag, group = _tag(journal, tag_id)
        target, target_group = _tag(journal, into)
        if target.id == tag.id:
            raise JournalError("a tag can't be merged into itself")
        if target_group.id != group.id:
            raise JournalError(f"{target.name} is in {target_group.name}; merge only within a group")
        for entry in journal.entries.values():
            if tag.id in entry.tags:
                entry.tags = list(dict.fromkeys(target.id if t == tag.id else t for t in entry.tags))
        group.tags.remove(tag)
        _save(journal)
        return _response(journal)


def reorder_tags(group_id: str, ids: list[str]) -> JournalResponse:
    """Put a group's tags in a new order -- every one of them, once."""
    with _lock:
        journal = _load()
        group = _group(journal, group_id)
        if len(ids) != len(group.tags) or set(ids) != {t.id for t in group.tags}:
            raise JournalError(f"the order must list each of {group.name}'s tags once")
        by_id = {t.id: t for t in group.tags}
        group.tags = [by_id[i] for i in ids]
        _save(journal)
        return _response(journal)


# ── Groups ───────────────────────────────────────────────────────────────


def add_group(name: str, pick: str = "any", hint: str = "") -> JournalResponse:
    name = _clean_name(name, "group")
    with _lock:
        journal = _load()
        if any(g.name.lower() == name.lower() for g in journal.groups):
            raise JournalError(f'there is already a group called "{name}"')
        journal.groups.append(
            JournalGroup(id=f"g{journal.next_group}", name=name, pick=pick, hint=" ".join(hint.split()), tags=[])
        )
        journal.next_group += 1
        _save(journal)
        return _response(journal)


def update_group(group_id: str, *, name: str | None = None, pick: str | None = None, hint: str | None = None) -> JournalResponse:
    """Change a group. Switching to pick-one is refused while a position has
    two or more of its tags -- picking which to drop is for the user."""
    with _lock:
        journal = _load()
        group = _group(journal, group_id)
        if name is not None:
            name = _clean_name(name, "group")
            if any(g.name.lower() == name.lower() and g.id != group.id for g in journal.groups):
                raise JournalError(f'there is already a group called "{name}"')
        if pick == "one" and group.pick != "one":
            clashes = _pick_one_clashes(journal, {t.id for t in group.tags})
            if clashes:
                raise JournalError(
                    f"{_plural(clashes, 'position has', 'positions have')} more than one {group.name} tag;"
                    " remove the extras first"
                )
        if name is not None:
            group.name = name
        if pick is not None:
            group.pick = pick
        if hint is not None:
            group.hint = " ".join(hint.split())
        _save(journal)
        return _response(journal)


def delete_group(group_id: str) -> JournalResponse:
    """Delete a group, with its tags, when no position carries any of them."""
    with _lock:
        journal = _load()
        group = _group(journal, group_id)
        used = _uses(journal, {t.id for t in group.tags})
        if used:
            raise JournalError(
                f"{_plural(used, 'position has', 'positions have')} {group.name} tags:"
                " archive them instead, or merge or move them first",
                409,
            )
        journal.groups.remove(group)
        _save(journal)
        return _response(journal)
