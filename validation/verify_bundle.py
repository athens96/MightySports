"""Verify the portable reports and their source manifest using the Python standard library.

No imports from the analyst's code, no network and no extraction of ZIP members.
The SHA-256 of a detached ZIP should be compared with the separately supplied value.
"""
from __future__ import annotations

import argparse
from collections import Counter
import contextlib
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import re
import sys
import zipfile

EDITION = "MightySports-Real-Validation"
DELIVERY = "reports/real-validation/"
RELEASE = DELIVERY + "release.json"
INPUTS = DELIVERY + "inputs.json.gz"
HASH = re.compile("[a-f0-9]{64}")


def require(ok, what):
    if not ok:
        raise ValueError(what)


def safe(name):
    p = PurePosixPath(name)
    require(not p.is_absolute() and p.parts and ".." not in p.parts and
            str(p) == name and ":" not in name and "\\" not in name and
            all(ord(ch) >= 32 for ch in name), f"unexpected relative path {name!r}")
    return name


def local_file(root, name):
    path = root / safe(name)
    require(path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(root.resolve()),
            "file missing or outside expected directory " + name)
    return path


def parse(raw):
    def unique(items):
        d = dict(items)
        require(len(d) == len(items), "duplicate field in JSON object")
        return d
    return json.loads(raw, object_pairs_hook=unique)


def records(entries):
    require(isinstance(entries, dict) and entries, "file table is empty")
    for name, q in entries.items():
        safe(name)
        require(type(q.get("bytes")) is int and q["bytes"] >= 0 and HASH.fullmatch(q["sha256"]),
                "invalid file size or SHA-256 " + name)


def stages(doc):
    """Rebuild the exact ordered input-hash dictionary from the release references."""
    def exact(name):
        require(name in doc["dependencies"] or name in doc["files"], "missing component " + name)
        return (doc["dependencies"].get(name) or doc["files"].get(name))["sha256"]

    records = doc["studies"]
    require(isinstance(records, dict) and records, "missing study records")
    for label, stamp in records.items():
        safe(label)
        refs = stamp["code"]
        require(isinstance(refs, dict) and refs, "no components in " + label)
        code = {safe(alias): exact(safe(name)) for alias, name in refs.items()}
        raw = json.dumps(code, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"
        require(hashlib.sha256(raw.encode()).hexdigest() == stamp["guard"],
                "different study dependencies " + label)


def metadata(raw):
    doc = parse(raw)
    require(doc["edition"] == EDITION and doc["version"] == 1, "different release schema")
    records(doc["files"])
    records(doc["dependencies"])
    for name in (INPUTS, DELIVERY + "index.html", DELIVERY + "summary.json",
                 "reports/MightySports-Football-Audit.html", "validation/README.md",
                 "validation/verify_bundle.py", "validation/REAL_RESULTS.md"):
        require(name in doc["files"], "incomplete bundle, missing " + name)
    require(RELEASE not in doc["files"], "recursive release reference")
    stages(doc)
    return doc


def inventory(raw, doc):
    q = parse(gzip.decompress(raw))
    sources = q["inputs"]
    amounts, counts = Counter(), Counter()
    for name, r in sources.items():
        safe(name)
        require(HASH.fullmatch(r["sha256"]) and type(r["size"]) is int and r["size"] >= 0,
                "invalid original file " + name)
        require(r["url"].startswith("https://"), "unsecured source reference")
        amounts[r["collection"]] += r["size"]
        counts[r["collection"]] += 1
    require(q["version"] == 1 and amounts == q["groupBytes"] and sum(amounts.values()) == q["payloadBytes"]
            and len(sources) == q["count"], "inventory totals")
    require(doc["inputs"] == dict(files=len(sources), bytes=sum(amounts.values()), groups=dict(counts)),
            "inventory differs from release record")
    return len(sources)


def check_file(name, info, size, open_file):
    require(size == info["bytes"], "different size " + name)
    with open_file() as stream:
        hasher = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            hasher.update(chunk)
        actual = hasher.hexdigest()
    require(actual == info["sha256"], "different SHA-256 " + name)


def archive_files(z):
    entries = {}
    prefix = EDITION + "/"
    for f in z.infolist():
        require(f.filename.startswith(prefix) and not f.is_dir() and not f.flag_bits & 1 and
                (f.external_attr >> 16) & 0o170000 in (0, 0o100000), "unexpected archive member")
        name = safe(f.filename[len(prefix):])
        require(name not in entries, "duplicate archive path " + name)
        entries[name] = f
    require(RELEASE in entries and entries[RELEASE].file_size < 8_000_000, "release record missing")
    return entries


def verify(root=None, archive=None):
    with contextlib.ExitStack() as stack:
        if archive:
            z = stack.enter_context(zipfile.ZipFile(archive))
            entries = archive_files(z)
            get = lambda key: z.read(entries[key])
        else:
            get = lambda key: local_file(root, key).read_bytes()
        doc = metadata(get(RELEASE))
        if archive:
            require(set(entries) == set(doc["files"]) | {RELEASE}, "unexpected file list")
        for name, info in doc["files"].items():
            if archive:
                f = entries[name]
                check_file(name, info, f.file_size, lambda: z.open(f))
            else:
                p = local_file(root, name)
                check_file(name, info, p.stat().st_size, lambda: p.open("rb"))
        n = inventory(get(INPUTS), doc)
    print("Verified", len(doc["files"]), "files and a catalogue of", n, "inputs")
    return doc


def project(root, doc):
    paths = {
        "studio": root, "soccer": root / "soccer-vision", "baseball": root / "baseball-vision"
    }
    for key in ("soccer", "baseball"):
        if not paths[key].is_dir():
            paths[key] = root.parent / paths[key].name
    spec = importlib.util.find_spec("rapidocr_onnxruntime")
    if spec and spec.origin:
        paths["rapidocr"] = Path(spec.origin).resolve().parent
    problems = []
    for name, item in doc["dependencies"].items():
        key, part = name.split("/", 1)
        if key not in paths:
            problems.append("unavailable component " + key)
            continue
        try:
            p = local_file(paths[key], part)
            check_file(name, item, p.stat().st_size, lambda: p.open("rb"))
        except (OSError, ValueError) as e:
            problems.append(f"{name}  {e}")
    if problems:
        raise ValueError("\n".join(problems))
    print("Verified", len(doc["dependencies"]), "program and model files")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    loc = cli.add_mutually_exclusive_group()
    loc.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    loc.add_argument("--archive", type=Path)
    cli.add_argument("--project", type=Path, help="optional MightySports checkout for dependency checks")
    args = cli.parse_args()
    doc = verify(args.root, args.archive)
    if args.project:
        project(args.project.expanduser().resolve(), doc)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, zipfile.BadZipFile) as exc:
        sys.exit(f"Check failed. {exc}")

