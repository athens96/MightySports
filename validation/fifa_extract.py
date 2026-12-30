"""Keep only text fragments of selected pages of FIFA's public match reports in a local cache."""
from __future__ import annotations

import argparse
from collections import Counter
import re
import time
import unicodedata
import pypdf

from common import HERE, OUT, RAW, CACHE, load, save, file_hash, guard

TAG = "fifa-layout"
GROUP = "fifa"
EDITIONS = (2022, 2023)
PAGES = {"lines": "linebreaks", "in": "inpossessionlineheightteamlength",
         "out": "defensivelineheightteamlength", "ball": "inpossessiondistributions",
         "offer": "inpossessionoffersreceptions", "off": "outofpossession", "team": "matchsummarykeystatistics", "phase": "phasesofplay"}


def require(ok, what):
    if not ok:
        raise ValueError("Tournament documents: " + str(what))


def name(year, slot):
    require(year in EDITIONS and 1 <= slot <= 64, "edition or hub order")
    return f"{GROUP}/{year}/{slot:02}.pdf"


def candidates():
    source = load(OUT / f"{GROUP}-inputs.json")
    keys = [name(y, i) for y in EDITIONS for i in range(1, 65)]
    require(set(source) == set(keys + ["fifa/definitions.pdf"]), "report list")
    return source


def rev():
    return guard(TAG, [HERE/"fifa_extract.py"])


def path(year, slot):
    return CACHE / TAG / str(year) / f"{slot:02}.json"


def signature(key, rec, code):
    return dict(key=key, digest=rec["digest"], revision=code, parser=pypdf.__version__)


def positions(page):
    # Join text-matrix and current transformation matrix at each baseline.
    require(tuple(map(float, page.mediabox)) == (0., 0., 960., 540.) and not page.rotation, "page size")
    parts = []

    def collect(text, cm, tm, font, pts):
        s = unicodedata.normalize("NFKC", text).strip()
        if s:
            x = tm[4]*cm[0] + tm[5]*cm[2] + cm[4]
            y = tm[4]*cm[1] + tm[5]*cm[3] + cm[5]
            parts.append([round(x, 2), round(540-y, 2), s])

    page.extract_text(visitor_text=collect)
    return parts


def plain(t):
    return re.sub("[^a-z0-9]", "", t.casefold())


def title(cells):
    # Two-line distribution headings reach a 76.5 pt baseline. The right-aligned
    # country can begin at x=600, so exclude the entire right column first.
    return plain("".join(t for x,y,t in sorted(cells, key=lambda q:(q[1], q[0]))
                         if 32 < y < 82 and x < 436))


def extract(key, meta):
    p = RAW / key
    require(file_hash(p) == meta["digest"], key)
    doc = pypdf.PdfReader(p)
    require(not doc.is_encrypted and 30 <= len(doc.pages) <= 90, key)
    pages = {}
    inspect = []
    for j, page in enumerate(doc.pages, 1):
        if j in (2, 5) or 12 <= j <= 20:
            continue
        cells = positions(page)
        heading = title(cells)
        if j == 1:
            pages[j] = dict(kind="cover", cells=cells)
            continue
        if j == 3:
            # A team such as Republic of Ireland can wrap upwards onto a
            # baseline at y=77 while the actual summary heading is near y=48.
            heading = title([v for v in cells if v[1] < 66])
        if j == 4 and "phasesofplay" in heading:
            kind = "phase"
        else:
            kind = next((k for k, text in PAGES.items() if heading == text), None)
        if kind == "lines" and j in (8, 9):
            kind = "distribution"
        if kind == "off" and not any("#" in t for x,y,t in cells if y < 145):
            kind = None
        if kind:
            pages[j] = dict(kind=kind, cells=cells)
        if j < 12 or 21 <= j <= 32 or j > len(doc.pages)-15:
            inspect.append([j, heading[:64], kind])
    return dict(source=meta, total=len(doc.pages), pages=pages, sections=inspect)


def read(year, slot, inputs, code):
    key = name(year, slot)
    data = load(path(year, slot))
    require(data["source"] == signature(key, inputs[key], code), key)
    return data


def run(years, slots):
    inputs = candidates()
    code = rev()
    start = time.monotonic()
    n = 0
    patterns = Counter()
    for year in years:
        for slot in slots:
            key = name(year, slot)
            target = path(year, slot)
            if not target.is_file():
                save(target, extract(key, signature(key, inputs[key], code)))
            data = read(year, slot, inputs, code)
            s = tuple(sorted(Counter(p["kind"] for p in data["pages"].values()).items()))
            patterns[s] += 1
            n += 1
            if n % 8 == 0 or n == 1:
                print(n, year, slot, round(time.monotonic()-start, 1), flush=True)
    print(n, "extracts", patterns)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--year", type=int, action="append", choices=EDITIONS)
    cli.add_argument("--slots", type=int, nargs="+")
    args = cli.parse_args()
    run(args.year or EDITIONS, args.slots or list(range(1, 65)))

