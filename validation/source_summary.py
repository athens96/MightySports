"""Count files by purpose, keeping exact byte repeats separate from match overlap."""
from __future__ import annotations

from collections import Counter, defaultdict
from itertools import combinations

from common import ROOT, file_hash
from verify_sources import DEFAULT_MANIFEST, read_inventory

KINDS = {
    "축구 좌표·기록": {
        "footpass": "FOOTPASS · 선수별 동작과 공개 예측",
        "samba": "SambaGraph · 2022 월드컵의 팀 전술 반응 구간",
        "tacsim": "TacSIm · 공개 파일 구성 확인, 경기 성능 집계 제외",
        "skextra": "SkillCorner · 시즌 활동량과 패스·침투, 관절 예시",
        "posture": "SkillCorner · 두 경기의 3차원 관절 추정",
        "euro19": "SkillCorner 2019–20 유럽 5대 리그 · 방송에서 관측된 위치",
        "skill": "SkillCorner 호주 A리그 · 추적 좌표와 동작",
        "fifa": "FIFA · 남녀 월드컵 128경기 요약과 기록 정의",
        "roledata": "SoccerCPD · 전문가 배치와 역할",
        "ussf": "USSF SSAC · 남녀 패스 표본",
        "groningen": "WCSF Groningen · 전환 수비",
        "metrica12": "Metrica · 1·2경기",
        "metrica3": "Metrica · 3경기",
        "idsse": "DFL IDSSE · 경기와 위치",
        "sportec": "Sportec · 좌표 대조",
        "reread": "ELASTIC · 패스 재판독",
        "stats-doc": "StatsBomb · 대회 정보와 기록 기준",
        "stats360": "StatsBomb 360 · 사건과 주변 선수",
        "stats-lists": "StatsBomb · 선수 명단",
        "stats-more": "StatsBomb · 추가 사건",
        "archive360": "StatsBomb 360 · 이전 판본",
        "wyscout": "Wyscout · 경기와 사건",
        "fd": "Football-Data · 경기 결과",
        "openfootball": "openfootball · 일정과 득점",
        "mart": "국가대표 · 경기 결과와 득점",
        "fjel": "Fjelstul · 월드컵 기록",
    },
    "축구 영상·사진": {
        "gamestate": "SoccerNet GSR · 중계 영상과 지면 좌표",
        "broadcastmot": "SoccerNet Tracking · 중복 확인",
        "snframes": "SoccerNet v3 · 사진에 표시된 공과 선수, 수비벽",
        "snclock": "SoccerNet v2 · 중복 시각 대조",
        "calmarks": "SoccerNet Calibration · 분할별 사진",
        "fieldmarks": "SoccerNet·WorldCup·TS · 지면 기준",
        "pnl": "PnLCalib · 비교용 모델",
        "pnl-layout": "PnLCalib · 선과 교차점 정의",
        "panorama": "SoccerTrack v2 · 경기 동작",
        "pitchwide": "SoccerTrack v2 · 파노라마 추적",
        "panlinks": "SoccerTrack v2 · 선수와 지면 연결",
        "soccertrack": "SoccerTrack v1 · 선수와 공",
        "boxball": "box2boxcam · 스마트폰 사진",
        "proball": "Infactory AI · 공과 가림",
        "tacdec": "TACDEC · 중계와 다시보기",
    },
    "축구·농구 영상": {
        "teambench": "TeamTrack · 영상과 사람 위치",
        "teamcsv": "TeamTrack · 원본 주석",
        "sportsRoot": "SportsMOT · 평가 영상과 명세",
        "sportsTrain": "SportsMOT · 별도 장면 확인",
    },
    "농구": {
        "acb": "SkillCorner ACB · 추적과 동작",
        "cuts": "PLOS ONE · 동작 구간 표기",
        "sportvu": "NBA SportVU · 좌표 아카이브",
        "probooks": "NBA · 공식 경기별 기록지 32개",
        "ballpos": "PL-NBA · 공격별 동작과 선수",
        "nba-plays": "NBA · 경기 진행 기록",
        "nba-shots": "NBA · 슛별 기록",
        "h3": "UniqueData · 근접 촬영 사진",
        "deep": "DeepSportRadar · 선수와 공",
        "ebi": "E-BARD · 공과 해상도",
        "apidis": "APIDIS · 카메라와 판독 기준",
        "apindex": "APIDIS · 영상 시간표",
        "apraw1": "APIDIS · 카메라 1~4",
        "apraw2": "APIDIS · 카메라 5~7",
    },
    "야구": {
        "pitchmotion": "PitcherMotion · 투구 관절과 동봉 기록",
        "retroextra": "Retrosheet · 설계에 쓰지 않은 8시즌",
        "retrobook": "Retrosheet · 2017·2021 경기와 선수 기록",
        "mlbyt": "MLB-YouTube · 장면 표식과 예시",
        "kbo": "KBO · 경기별 투구 기록",
        "scorebook": "KBO · 경기별 기준 기록",
        "yearbook": "KBO · 선수 성적",
        "basepitch": "Baseball Pitch · 투구 연속 사진",
        "battery": "BaseballCV · 투구 인원과 역할",
        "baseballcv": "BaseballCV · 공과 주변 물체",
    },
    "테니스": {
        "tracknet": "TrackNet · 방송 10경기의 사진과 타격·바운드",
        "ace-rallies": "ACE · 같은 방송 93개 랠리의 보정값과 궤적",
        "ace-shots": "ACE · 타구 517개의 자세와 회전 표기",
        "ace-serves": "ACE · 토스를 포함한 서브 92개 비교",
        "hawkeye": "CourtVision · 공 궤적",
        "matchcharts": "Match Charting Project · 타구 기록",
        "slam": "그랜드슬램 · 대회 결과와 포인트",
        "parisdraw": "롤랑가로스 · 대진표",
        "rallybench": "Tennis Bounce & Hit · 판독 기준",
        "paris25": "롤랑가로스 · 포인트별 공과 선수 좌표",
        "rvexcluded": "RacketVision · 기존 개발에 쓴 30개 번호의 공개본 · 중복 비교 전용",
        "rack": "RacketVision · 영상과 공 중심",
        "racket-frames": "RacketVision · 프레임 주석",
        "racket-splits": "RacketVision · 분할 명세",
        "oslCl": "OpenSportsLab · 타격 분류 자료",
    },
}


def describe(inv):
    paths = inv["inputs"]
    slots = {tag: (family, title) for family, group in KINDS.items() for tag, title in group.items()}
    if len(slots) != sum(map(len, KINDS.values())) or set(inv["groupBytes"]) - slots.keys():
        raise ValueError("unknown or duplicate input group")
    per_group = defaultdict(Counter)
    shared = defaultdict(set)
    sizes = {}
    for row in paths.values():
        digest = row["sha256"]
        tag = row["collection"]
        if sizes.setdefault(digest, row["size"]) != row["size"]:
            raise ValueError("different sizes for same bytes")
        per_group[tag][digest] += 1
        shared[digest].add(tag)
    if set(per_group) != set(inv["groupBytes"]):
        raise ValueError("unaccounted input")
    rows = []
    for tag, (family, title) in slots.items():
        if tag not in per_group:
            continue
        counts = per_group[tag]
        total = sum(sizes[k] * n for k, n in counts.items())
        if total != inv["groupBytes"][tag]:
            raise ValueError("wrong group size " + tag)
        rows.append(dict(tag=tag, family=family, title=title, paths=sum(counts.values()),
                         distinct=len(counts), shared=sum(len(shared[k]) > 1 for k in counts),
                         empty=sum(n for k, n in counts.items() if sizes[k] == 0),
                         payload=total, uniqueBytes=sum(sizes[k] for k in counts)))
    overlap = defaultdict(list)
    for k, tags in shared.items():
        for pair in combinations(sorted(tags), 2):
            overlap[pair].append(sizes[k])
    overlaps = [dict(a=a, b=b, common=len(v), size=sum(v))
                for (a, b), v in sorted(overlap.items())]
    summary = dict(rows=rows, pairs=overlaps, paths=len(paths), distinct=len(sizes),
                   shared=sum(len(v) > 1 for v in shared.values()),
                   payload=sum(r["payload"] for r in rows), uniqueBytes=sum(sizes.values()))
    if summary["paths"] != inv["count"] or summary["payload"] != inv["payloadBytes"]:
        raise ValueError("inventory totals")
    return summary


def collect(path=None):
    if path is None:
        built = ROOT / "inputs.json.gz"
        path = built if built.is_file() else DEFAULT_MANIFEST
    return dict(sha256=file_hash(path), **describe(read_inventory(path)))

