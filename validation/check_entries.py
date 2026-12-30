"""Import each reproduction command in a separate process with no data downloads."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

from reproduce import HERE, MANIFEST, STUDIES, resolve


def entrypoints(studies):
    result = {c.split()[0] for s in studies for c in STUDIES[s].commands}
    if not all(Path(p).name == p and p.endswith(".py") and (HERE / p).is_file() for p in result):
        raise ValueError("invalid study entry point")
    return sorted(result)


def check(entries, path):
    script = "import runpy,sys;runpy.run_path(sys.argv[1],run_name='__validation_entry_check__')"
    start = time.monotonic()
    failed = []
    env = dict(os.environ, LAB=str(path), OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1")
    for j, key in enumerate(entries, 1):
        test = subprocess.run([sys.executable, "-B", "-c", script, key], env=env, cwd=HERE, timeout=180,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if test.returncode:
            print("ERROR", key, test.stdout[-800:], flush=True)
            failed.append(key)
        elif j % 10 == 0 or j == len(entries):
            print(j, len(entries), round(time.monotonic()-start, 2), flush=True)
    return failed


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("studies", nargs="*")
    cli.add_argument("--manifest", type=Path, default=MANIFEST, help="list of restored inputs for the pitch check")
    args = cli.parse_args()
    if set(args.studies) - STUDIES.keys() - {"all"}:
        cli.error("unknown study")
    selected = entrypoints(resolve(args.studies or ["all"]))
    with tempfile.TemporaryDirectory(prefix="sport-entry-check-") as tmp:
        root = Path(tmp)
        # This entry locates its ZIP while importing. Only expose the verified file.
        if "baseball.py" in selected:
            if not os.environ.get("LAB"):
                cli.error("restore the pitch study and set LAB before checking this entry")
            from verify_sources import RAW, read_inventory, verify_local
            verify_local(["basepitch"], args.manifest)
            names = [name for name, q in read_inventory(args.manifest)["inputs"].items()
                     if q["collection"] == "basepitch"]
            name, = names
            dest = root / "raw" / name
            dest.parent.mkdir(parents=True)
            dest.symlink_to(RAW / name)
        failed = check(selected, root)
    if failed:
        raise SystemExit(f"import failed for {len(failed)} entries: {failed}")
    print(len(selected), "entries ready")


if __name__ == "__main__":
    main()
