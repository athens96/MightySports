# /// script
# requires-python = ">=3.12"
# dependencies = ["pyarrow>=21"]
# ///
"""Collect KBO regular-season games and save each one as a scorer reference game.

    uv run --script scripts/kbo_games.py fetch 2026
    uv run --script scripts/kbo_games.py fetch 2025 2026 --team 삼성 --since 2025-09-01
    uv run --script scripts/kbo_games.py convert my-games.csv

`fetch` downloads a pinned release of a CC BY 4.0 dataset once per season. `convert` reads a
CSV or Parquet file with the same columns. Then open the verifier through serve_broadcast.py
and choose 경기 분석 도구 → 국내 경기 찾기.
"""

import argparse
import hashlib
import json
import sys
import urllib.request
from datetime import date
from pathlib import Path

import kbo_convert as kbo

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out" / "kbo"
DATASET = "https://huggingface.co/datasets/slothman3878/kbo_playbyplay"
REVISION = "e2cd82b064902a4d42de128de6bf9043e62c6d80"
SEASONS = {
    2023: "2e2cbd28aaf4d39bfa1581be53f59bcf8525a11309468940b821182e46587bb6",
    2024: "48adc9682c10b17dfb525aba53e2d61278631cd63bc93bb7df2ae3999681b01c",
    2025: "5f6204ca1370347ab562b1c56a9d58fcb0774c1118ac65f611ffef29c6d09f78",
    2026: "ca2efc272878aa39310961861bed9ec18e93b003815c113558b5bc488af83193",
}
MAX_DOWNLOAD = 64 << 20  # a season is about 18 MB
SOURCE = {"title": "KBO Play-by-Play v0 · slothman3878", "url": f"{DATASET}/tree/{REVISION}",
          "license": "CC BY 4.0", "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
          "changes": "투구별 행을 타석별 기록으로 변환"}


def printable(text):
    """Escape control characters so text from a data file cannot drive the terminal."""
    return "".join(c if c.isprintable() else ascii(c)[1:-1] for c in str(text))


def write(path, text):
    """Replace a file in one step so an interrupted run never leaves half a game."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.write_text(text, encoding="utf-8")
    part.replace(path)


def digest(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def download(year, out):
    path = out / "source" / f"kbo_pbp_{year}.parquet"
    if path.is_file() and digest(path) == SEASONS[year]:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    print(f"{year} 시즌 자료를 받습니다.", flush=True)
    url = f"{DATASET}/resolve/{REVISION}/v0/{path.name}"
    try:
        with urllib.request.urlopen(url, timeout=60) as response, open(part, "wb") as f:
            while chunk := response.read(1 << 20):
                if f.tell() + len(chunk) > MAX_DOWNLOAD:
                    raise ValueError(f"{path.name}이 예상보다 너무 큽니다. 받기를 중단했습니다.")
                f.write(chunk)
        if digest(part) != SEASONS[year]:
            raise ValueError(f"{path.name}의 체크섬이 다릅니다. 다시 시도하세요.")
        part.replace(path)
    finally:
        part.unlink(missing_ok=True)
    return path


def read(path):
    if path.suffix.lower() == ".csv":
        return kbo.read_csv(path)
    if path.suffix.lower() != ".parquet":
        raise ValueError("CSV 또는 Parquet 파일을 지정하세요.")
    import pyarrow.parquet as pq

    with pq.ParquetFile(path) as file:
        names = file.schema_arrow.names
        kbo.check_columns(names)
        # Unpacking a whole season at once nearly doubles the memory needed.
        batches = file.iter_batches(batch_size=8192, columns=[c for c in kbo.COLUMNS if c in names])
        return [kbo.clean(row) for batch in batches for row in batch.to_pylist()]


def save_games(rows, out, source=None, team=None, since=None, until=None):
    """Write every matching game. Returns (saved entries, reasons for the games left out)."""
    names = kbo.player_names(rows)
    saved, skipped = [], []
    for game_id, game_rows in kbo.games(rows):
        head = game_rows[0]
        teams = [kbo.TEAMS.get(head[k], head[k]) for k in ("away_team", "home_team")]
        if (team and team not in teams) or (since and head["game_date"] < since) or (
                until and head["game_date"] > until):
            continue
        if not (game_id.isascii() and game_id.isalnum()):
            skipped.append(f"{game_id!r}: 경기 ID에는 영문자와 숫자만 쓸 수 있습니다.")
            continue
        try:
            reference = kbo.convert(game_rows, names, source)
        except ValueError as error:
            skipped.append(str(error))
            continue
        write(out / "games" / f"{game_id}.json", json.dumps(reference, ensure_ascii=False, separators=(",", ":")))
        saved.append(kbo.index_entry(reference))
    index = out / "index.json"
    entries = {g["id"]: g for g in json.loads(index.read_text("utf-8"))["games"]} if index.is_file() else {}
    entries.update((g["id"], g) for g in saved)
    ordered = sorted(entries.values(), key=lambda g: (g["date"], g["id"]))
    write(index, json.dumps({"games": ordered}, ensure_ascii=False, separators=(",", ":")))
    return saved, skipped


def day(text):
    try:
        return date.fromisoformat(text).isoformat()
    except ValueError:
        raise argparse.ArgumentTypeError(f"날짜는 YYYY-MM-DD로 적으세요: {text}") from None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    fetch = sub.add_parser("fetch", help="공개 시즌 자료를 받아 변환")
    fetch.add_argument("seasons", nargs="+", type=int, choices=SEASONS, metavar="YEAR",
                       help="/".join(map(str, SEASONS)))
    convert = sub.add_parser("convert", help="가지고 있는 CSV·Parquet 변환")
    convert.add_argument("files", nargs="+", type=Path)
    for p in (fetch, convert):
        p.add_argument("--team", help="예) 삼성, KIA, SSG")
        p.add_argument("--since", type=day, help="YYYY-MM-DD부터")
        p.add_argument("--until", type=day, help="YYYY-MM-DD까지")
        p.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args(argv)
    total, matched, teams, dates = 0, False, set(), set()
    try:
        for item in args.seasons if args.command == "fetch" else args.files:
            path = download(item, args.out) if args.command == "fetch" else item
            rows = read(path)
            here = {kbo.TEAMS.get(r[k], r[k]) for r in rows for k in ("away_team", "home_team")}
            team = next((t for t in here if args.team and t.casefold() == args.team.casefold()), args.team)
            saved, skipped = save_games(rows, args.out, SOURCE if args.command == "fetch" else None,
                                        team, args.since, args.until)
            total += len(saved)
            teams |= here
            dates |= {r["game_date"] for r in rows}
            matched = matched or bool(saved or skipped)
            print(f"{item}: {len(saved)}경기 저장", flush=True)
            for reason in skipped:
                print("  제외 ·", printable(reason), file=sys.stderr)
    except (OSError, ValueError) as error:
        parser.exit(1, printable(error) + "\n")
    print(f"모두 {total}경기 · {args.out}")
    if not matched and dates:
        if args.team and args.team.casefold() not in {t.casefold() for t in teams}:
            hint = f"{args.team} 팀을 찾지 못했습니다. 쓸 수 있는 이름: {', '.join(sorted(teams))}"
        else:
            hint = f"조건에 맞는 경기가 없습니다. 자료의 기간: {min(dates)} ~ {max(dates)}"
        print(printable(hint), file=sys.stderr)
    return 0 if total else 1


if __name__ == "__main__":
    sys.exit(main())
