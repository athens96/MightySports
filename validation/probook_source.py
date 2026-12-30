"""Pinned NBA game books. Extract text and row positions only, without executing PDF actions."""
from __future__ import annotations

from collections import defaultdict
import hashlib
import io
import json
from pathlib import Path
import re
import time

import pypdf

from common import CACHE, HERE, OUT, RAW, file_hash, guard, load, save

TAG = "probooks-text"
SUBSET = {
    "probooks": "6b8573a1f72b194af4ddd76d9c0406f472663e3846e2e827cc9ea1954e6c60cf",
    "ballpos": "e078225155e21e21abc884265def271996fcf5a511e4ad1eacfb3e0ad8f50add",
    "nba-shots": "27d3e133e1152d05f1bfea2393775f0d19efb22958471a119a5dbe7f137dcf45",
}


def need(ok, reason):
    if not ok:
        raise ValueError("NBA game books: "+str(reason))


def pin(tag):
    rows = load(OUT / (tag+"-inputs.json"))
    encoded = json.dumps(rows, sort_keys=True, separators=(",", ":")).encode()
    need(hashlib.sha256(encoded).hexdigest() == SUBSET[tag], tag+" list")
    return rows


def checked(path, row):
    p = RAW / path
    size, sig = row["size"], row["digest"]
    need(p.stat().st_size == size, path)
    if len(sig) == 40:
        got = hashlib.sha1(f"blob {size}\0".encode() + p.read_bytes()).hexdigest()
    else:
        got = file_hash(p)
    need(got == sig, path)
    return p


def books():
    data = {}
    for name, rec in pin("probooks").items():
        stem = Path(name).stem
        m = re.fullmatch(r"https://statsdmz\.nba\.com/pdfs/(\d{8})/\1_([A-Z]{3})([A-Z]{3})_book\.pdf", rec["url"])
        need(m and re.fullmatch(r"00[245]\d{7}", stem), name)
        data[stem] = dict(id=stem, file=name, local=m[1], home=m[3], away=m[2], **rec)
    need(len(data) == 32, "book count")
    return dict(sorted(data.items(), key=lambda q: (q[1]["local"],q[1]["home"])))


def positions(page):
    cells = defaultdict(list)

    def visit(text, cm, tm, font, size):
        value = text.strip()
        if value:
            # These scorer tables place every cell in the same text grid.
            # Retain the native text positions, including repeated page offsets.
            cells[round(tm[5],2)].append([round(tm[4],2), value])

    text = page.extract_text(visitor_text=visit)
    return {"lines": text.splitlines(), "rows": [dict(y=k, fields=v) for k,v in cells.items()]}


def revision():
    return guard(TAG, [HERE / "PROBOOKS.md", HERE / "probook_source.py"])


def header(m, version):
    return dict(tag=version, sha=m["digest"], game=m["id"], reader=pypdf.__version__)


def path(game):
    need(re.fullmatch(r"00[245]\d{7}", game), game)
    return CACHE / TAG / (game+".json")


def read(m, version):
    data = load(path(m["id"]))
    need(data["header"] == header(m, version), "text cache")
    return data["pages"]


def run():
    version = revision()
    summary = {}
    start = time.monotonic()
    for game, m in books().items():
        p = checked(m["file"], m)
        if not path(game).is_file():
            pdf = pypdf.PdfReader(io.BytesIO(p.read_bytes()))
            need(not pdf.is_encrypted and 5 <= len(pdf.pages) < 40, "page count")
            pages = [positions(pg) for pg in pdf.pages]
            save(path(game), dict(header=header(m, version), pages=pages))
        pages = read(m, version)
        need("FINAL BOX" in pages[0]["lines"][:5], m["id"])
        report = sum(bool(page["lines"] and "PLAY-BY-PLAY" in page["lines"][0]) for page in pages)
        summary[game] = dict(pages=len(pages), log=report)
        print(game, len(pages), report, round(time.monotonic()-start,2), flush=True)
    save(OUT/TAG/"scope.json", dict(meta=version, data=summary))
    print("books", len(summary), "pages", sum(row["pages"] for row in summary.values()))


if __name__ == "__main__":
    run()
