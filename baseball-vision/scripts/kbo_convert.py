"""Turn pitch-by-pitch KBO rows into the reference games the broadcast scorer opens.

Input rows follow the column names of the public `slothman3878/kbo_playbyplay`
dataset. That data has no RBI, jersey numbers, or charged runs, and names no scorer.
Whatever the rows do not settle is left as None or UNKNOWN_SCORER, never guessed.
"""

import csv
from collections import defaultdict
from datetime import date
from itertools import groupby

TEAMS = {"HT": "KIA", "SK": "SSG", "SS": "삼성", "LG": "LG", "NC": "NC",
         "HH": "한화", "OB": "두산", "WO": "키움", "LT": "롯데", "KT": "KT"}
UNKNOWN_SCORER = "득점자 미확인"  # broadcast/public/links.mjs uses the same label

# event -> (scorer code, label). An empty code is a play the scorer has no code for.
EVENTS = {
    "single": ("1B", "안타"), "double": ("2B", "2루타"), "triple": ("3B", "3루타"),
    "home_run": ("HR", "홈런"), "walk": ("BB", "볼넷"), "hit_by_pitch": ("HBP", "몸에 맞는 공"),
    "strikeout": ("K", "삼진"), "field_out": ("OUT", "범타 · 종류 미확인"),
    "double_play": ("DP", "병살타"), "triple_play": ("OUT", "삼중살"),
    "sac_bunt": ("SH", "희생번트"), "sac_fly": ("SF", "희생플라이"),
    "field_error": ("E", "실책 출루"), "fielders_choice": ("FC", "야수선택"),
    "catcher_interference": ("", "타격방해"),
}
HITS = {"1B", "2B", "3B", "HR"}
MAX_INNING = 30  # the verifier accepts no more
WALKS = {"BB", "IBB", "HBP"}
BATTER_OUT = {"field_out", "strikeout", "sac_fly", "sac_bunt"}
PITCH_RESULTS = {"B": "볼", "T": "스트라이크", "S": "헛스윙", "F": "파울",
                 "V": "번트 헛스윙", "W": "번트 파울", "H": "타격"}

INTEGERS = ("inning", "at_bat_number", "pitch_number", "balls", "strikes", "outs_when_up", "home_score",
            "away_score", "post_home_score", "post_away_score", "post_outs", "runs_scored")
REQUIRED = ("game_pk", "game_date", "home_team", "away_team", "inning_topbot", "batter", "pitcher",
            "batter_name", "pitcher_name", *INTEGERS)
OPTIONAL = ("on_1b", "on_2b", "on_3b", "post_on_1b", "post_on_2b", "post_on_3b", "events",
            "pitch_result", "_naver_pitch_name", "release_speed_kmh")
COLUMNS = REQUIRED + OPTIONAL

NOTES = [
    "공개 투구별 자료를 타석 단위로 변환했습니다. KBO 공식 기록지가 아닙니다.",
    "등번호와 자책점, 투수별 실점, 승패는 원자료에 없어 비워 둡니다. 땅볼·뜬공 구분도 없습니다.",
    "타점은 무득점, 홈런, 밀어내기처럼 확정되는 타석에만 적습니다. 득점자를 하나로 정할 수 없으면 미확인으로 남깁니다.",
    "타순은 타석이 돌아온 순서로 계산했습니다. 타석 도중 바뀐 투수의 기록은 타석을 끝낸 투수에게 붙입니다.",
]


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        try:
            check_columns(reader.fieldnames or ())
            return [clean(row) for row in reader]
        except UnicodeDecodeError:
            raise ValueError("CSV를 UTF-8로 저장한 뒤 다시 시도하세요.") from None


def check_columns(names):
    missing = [c for c in REQUIRED + OPTIONAL[:7] if c not in names]
    if missing:
        raise ValueError("필요한 열이 없습니다: " + ", ".join(missing))


def clean(row):
    """Normalise one CSV or Parquet row: empty -> None, counts -> int."""
    out = {k: row.get(k) if row.get(k) not in ("", None) else None for k in COLUMNS}
    for k in REQUIRED:
        if out[k] is None:
            raise ValueError(f"{out['game_pk'] or '경기 미상'}: {k} 값이 비어 있습니다.")
    k = None
    try:
        for k in INTEGERS:
            number = float(out[k])  # a spreadsheet may write 3 as 3.0
            if not number.is_integer():
                raise ValueError
            out[k] = int(number)
        k = "release_speed_kmh"
        if out[k] is not None:
            out[k] = round(float(out[k]))
        k = "game_date"
        out[k] = date.fromisoformat(str(out[k])[:10]).isoformat()
    except (ValueError, OverflowError):
        raise ValueError(f"{out['game_pk']}: {k} 값을 확인하세요: {out[k]}") from None
    return out


def games(rows):
    """Yield (game id, rows) in the order each game first appears."""
    found = defaultdict(list)
    for row in rows:
        found[row["game_pk"]].append(row)
    yield from found.items()


def player_names(rows):
    names = {}
    for r in rows:
        names[r["batter"]] = r["batter_name"]
        names[r["pitcher"]] = r["pitcher_name"]
    return names


def _bases(row, prefix=""):
    return [row[f"{prefix}on_{n}b"] for n in (1, 2, 3)]


def scorers(event, before, after, batter, outs, runs):
    """Codes of the runners who scored, or None when the rows allow several answers."""
    if not runs:
        return []
    # Lead runner first: runners cannot pass each other.
    running = [r for r in reversed(before) if r]
    if event:
        running.append(batter)
    gone = [r for r in running if r not in after]
    if outs == 1 and event in BATTER_OUT and batter in gone:
        gone.remove(batter)
        outs = 0
    if len(gone) == runs or (outs == 0 and len(gone) > runs):
        return gone[:runs]
    return None


def runs_batted_in(event, runs, final_runs, loaded):
    """RBI only where no official judgement is involved."""
    if not runs or not final_runs:
        return 0
    if event == "home_run":
        return final_runs
    if event in ("walk", "hit_by_pitch") and loaded and final_runs == 1:
        return 1
    return None


def _ip(outs):
    whole, part = divmod(outs, 3)
    return (str(whole) if whole or not part else "") + ("", "⅓", "⅔")[part]


def _pitch(row):
    pitch = {"result": PITCH_RESULTS.get(row["pitch_result"], "미확인"),
             "balls": row["balls"], "strikes": row["strikes"]}
    if row["_naver_pitch_name"]:
        pitch["type"] = row["_naver_pitch_name"]
    if row["release_speed_kmh"] is not None:
        pitch["kmh"] = row["release_speed_kmh"]
    return pitch


def convert(rows, names=None, source=None):
    """Build one reference game. Raises ValueError when the rows do not form a consistent game."""
    first = rows[0]
    game_id = first["game_pk"]

    def fail(why):
        raise ValueError(f"{game_id}: {why}")

    names = {**(names or {}), **player_names(rows)}
    name = lambda code: names.get(code, f"선수 {code}")
    teams = [TEAMS.get(first[k], first[k]) for k in ("away_team", "home_team")]
    rows = sorted(rows, key=lambda r: (r["at_bat_number"], r["pitch_number"]))

    events, batters, pitchers = [], {}, {}
    turn = [0, 0]
    score, previous = [0, 0], None
    innings = [defaultdict(int), defaultdict(int)]
    uncertain = [set(), set()]

    def batter_row(side, code, slot, role):
        return batters.setdefault((side, code), {
            "team": teams[side], "slot": slot, "name": name(code), "no": "", "role": role,
            "ab": 0, "runs": 0, "hits": 0, "rbi": 0, "bbh": 0, "so": 0, "hr": 0})

    for seq, (number, group) in enumerate(groupby(rows, key=lambda r: r["at_bat_number"]), 1):
        pa = list(group)
        start, end = pa[0], pa[-1]
        if start["inning_topbot"] not in ("top", "bot"):
            fail(f"{seq}번째 타석의 초·말을 확인하세요.")
        side = 0 if start["inning_topbot"] == "top" else 1
        if not 1 <= start["inning"] <= MAX_INNING:
            fail(f"{seq}번째 타석의 이닝은 1~{MAX_INNING}회여야 합니다.")
        half = (start["inning"], side)
        was = previous["half"] if previous else (0, 1)
        # A runner can make the last out before the next batter sees a pitch. That batter
        # keeps a number but has no row. Any other gap would silently shift the order.
        stranded = bool(previous) and half != was and previous["outs"] == 2 and any(previous["bases"])
        if number != (previous["number"] if previous else 0) + 1 + stranded:
            fail(f"{seq}번째 타석 앞에 빠진 타석이 있습니다.")
        if half != was and half != (was[0] + was[1], 1 - was[1]):
            fail(f"{seq}번째 타석의 이닝 순서가 맞지 않습니다.")
        if [start["away_score"], start["home_score"]] != score:
            fail(f"{seq}번째 타석의 시작 점수가 앞 타석과 이어지지 않습니다.")
        final = [end["post_away_score"], end["post_home_score"]]
        runs = final[side] - score[side]
        outs = end["post_outs"] - start["outs_when_up"]
        if runs != end["runs_scored"] or not 0 <= runs <= 4 or final[1 - side] != score[1 - side]:
            fail(f"{seq}번째 타석의 득점과 점수 변화가 다릅니다.")
        if not (0 <= start["outs_when_up"] <= 2 and 0 <= outs and end["post_outs"] <= 3):
            fail(f"{seq}번째 타석의 아웃 수를 확인하세요.")
        if half == was:
            if start["outs_when_up"] != previous["outs"]:
                fail(f"{seq}번째 타석의 시작 아웃이 앞 타석과 이어지지 않습니다.")
        elif start["outs_when_up"]:
            fail(f"{seq}번째 타석이 {start['outs_when_up']}아웃에서 이닝을 시작합니다.")
        elif start["inning"] <= 9 and any(_bases(start)):  # later innings may use a tiebreak runner
            fail(f"{seq}번째 타석이 주자를 둔 채 이닝을 시작합니다.")
        elif previous and previous["outs"] != 3:
            if not stranded:
                fail(f"{seq}번째 타석 앞의 이닝이 3아웃 전에 끝납니다.")
            arm = previous["arm"]
            arm["outs"] += 1
            arm["ip"] = _ip(arm["outs"])
            last = events[-1]
            last["note"] = " · ".join(filter(None, [last.get("note"), "다음 투구 전 주자 아웃으로 이닝 종료"]))
        event = end["events"]
        if event is not None and event not in EVENTS:
            fail(f"알 수 없는 타석 결과입니다: {event}")

        before, after = _bases(start), _bases(end, "post_")
        batter, pitcher = end["batter"], end["pitcher"]
        slot = turn[side] % 9 + 1
        starter = turn[side] < 9
        known = batters.get((side, batter))
        if known and known["slot"] not in (slot, None):
            fail(f"{name(batter)}의 타순이 {known['slot']}번과 {slot}번으로 엇갈립니다.")
        if known and known["slot"] is None:
            known.update(slot=slot, role="교체")
        row = known or batter_row(side, batter, slot, "선발 추정" if starter else "교체")
        # A pinch runner may never bat. Keep the runner, but not an invented slot.
        for runner in before + after:
            if runner:
                batter_row(side, runner, None, "대주자")

        pitches = [r for r in pa if r["pitch_number"] > 0]
        code, outcome = EVENTS[event] if event else ("", "타석 중단")
        if event == "walk" and not pitches:
            code, outcome = "IBB", "고의4구"
        if event == "fielders_choice" and outs:
            outcome = "야수선택 또는 선행주자 아웃"
        already = end["away_score" if side == 0 else "home_score"] - score[side]
        scored = scorers(event, before, after, batter, outs, runs)
        rbi = runs_batted_in(event, runs, runs - already, all(before))

        if event:
            turn[side] += 1
            row["ab"] += code not in WALKS | {"SH", "SF", ""}
            row["hits"] += code in HITS
            row["hr"] += code == "HR"
            row["bbh"] += code in WALKS
            row["so"] += code == "K"
        row["rbi"] = None if rbi is None or row["rbi"] is None else row["rbi"] + rbi
        if scored is None:
            uncertain[side].update({r for r in [*before, batter] if r and r not in after})
        for runner in scored or []:
            batters[side, runner]["runs"] += 1

        for r in pa:
            arm = pitchers.setdefault((1 - side, r["pitcher"]), {
                "team": teams[1 - side], "name": name(r["pitcher"]), "no": "", "result": None, "ip": "0",
                "outs": 0, "pitches": 0, "bf": 0, "hits": 0, "runs": None, "er": None, "bbh": 0, "so": 0,
                "hr": 0})
            arm["pitches"] += r["pitch_number"] > 0
        arm = pitchers[1 - side, pitcher]
        arm["outs"] += outs
        arm["ip"] = _ip(arm["outs"])
        if event:
            arm["bf"] += 1
            arm["hits"] += code in HITS
            arm["hr"] += code == "HR"
            arm["bbh"] += code in WALKS
            arm["so"] += code == "K"

        remarks = []
        if already:
            remarks.append("타석 도중 득점 포함")
        if len({r["pitcher"] for r in pa}) > 1:
            remarks.append("타석 도중 투수 교체")
        labels = [UNKNOWN_SCORER] * runs if scored is None else [name(r) for r in scored]
        named = lambda bases: [name(r) if r else None for r in bases]
        events.append({
            "pa": seq, "seq": seq, "inning": start["inning"], "half": "말" if side else "초",
            "team": teams[side], "batter": name(batter), "slot": slot, "pitcher": name(pitcher),
            "code": code, "outcome": outcome, "completedPA": event is not None,
            "scorers": labels, "rbi": rbi,
            "before": {"score": score, "outs": start["outs_when_up"], "bases": named(before)},
            "after": {"score": final, "outs": end["post_outs"],
                      "bases": [None] * 3 if end["post_outs"] == 3 else named(after)},
            "pitches": [_pitch(r) for r in pitches],
            **({"note": " · ".join(remarks)} if remarks else {}),
        })
        innings[side][start["inning"]] += runs
        score, previous = final, {"number": number, "half": half, "outs": end["post_outs"], "bases": after, "arm": arm}

    for side, players in enumerate(uncertain):
        for code in players:
            batters[side, code]["runs"] = None
    last = max(e["inning"] for e in events)
    lines = [[line.get(i, 0) for i in range(1, last + 1)] for line in innings]
    if last not in innings[1]:
        lines[1][-1] = None
    credit = [f"출처: {source['title']} ({source['license']}) · {source['changes']}"] if source else []
    winner = None if score[0] == score[1] else teams[score[1] > score[0]]
    order = sorted(batters.items(), key=lambda kv: (kv[0][0], kv[1]["slot"] or 10))
    return {
        "game": {"id": game_id, "date": first["game_date"], "series": "KBO 리그", "away": teams[0],
                 "home": teams[1], "score": score, "innings": lines, "winner": winner, "notes": NOTES + credit},
        **({"source": source} if source else {}),
        "events": events,
        "batters": [b for _, b in order],
        "pitchers": [p for _, p in sorted(pitchers.items(), key=lambda kv: kv[0][0])],
    }


def index_entry(reference):
    g = reference["game"]
    return {k: g[k] for k in ("id", "date", "away", "home", "score")}
