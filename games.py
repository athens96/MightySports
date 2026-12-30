"""Index for locally completed command line runs, separate from browser saves."""

import json
import re
from pathlib import Path

from paths import HERE

FOLDER = HERE / "reports" / "games"
IDENTIFIER = re.compile(r"[a-f0-9]{20}")


def read_game(folder: Path):
    if not IDENTIFIER.fullmatch(folder.name) or folder.is_symlink():
        return None
    source = folder / "game.json"
    index = folder / "index.json"
    if (
        index.is_symlink()
        or source.is_symlink()
        or not source.is_file()
        or not index.is_file()
    ):
        return None
    try:
        if index.stat().st_size > 8192:
            return None
        meta = json.loads(index.read_text(encoding="utf-8"))
        if not isinstance(meta, dict) or meta.get("sport") not in (
            "soccer",
            "baseball",
            "basketball",
            "tennis",
        ):
            return None
        if not all(
            isinstance(meta.get(k), str) and len(meta[k]) <= 200
            for k in ("title", "subtitle")
        ):
            return None
        if not 0 < meta["duration"] <= 86400 or not 0 < meta["created"] < 10**12:
            return None
        return {
            "id": folder.name,
            **(
                {"sample": meta["sample"]}
                if (meta["sport"], meta.get("sample"))
                in (("soccer", "kick"), ("baseball", "practice"))
                else {}
            ),
            **{
                k: meta[k]
                for k in ("title", "subtitle", "sport", "duration", "created")
            },
        }
    except (ValueError, KeyError, TypeError, OSError):
        return None


def recent(root=FOLDER):
    if not root.is_dir():
        return []
    rows = [
        entry for folder in root.iterdir() if (entry := read_game(folder)) is not None
    ]
    return sorted(rows, key=lambda entry: entry["created"], reverse=True)[:40]
