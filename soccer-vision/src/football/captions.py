"""Read score changes and scorer lower thirds, keeping broadcast and file clocks separate."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, deque

import cv2 as cv
import numpy as np

from .scorecells import clock_band, locate, read_digits
from .scorer_strip import read_scorer

SCORE = re.compile(r"(?<!\d)(\d{1,2})\s*[-–—−‐]\s*(\d{1,2})(?!\d)")
SHORT_SCORE = re.compile(r"(?<![\d:])(\d)\s*[:|]\s*(\d)(?![\d:])")
CLOCK = re.compile(r"(?<!\d)([0-9]{1,3})\s*:\s*([0-5][0-9])(?!\d)")
NAME = re.compile(r"^([^\d]{3,49}?)\s*(\d{1,3}(?:\s*\+\s*\d{1,2})?)\s*['’′´]?\s*$")
SHIRT_NO = re.compile(r"^(?:#\s*|NO\.?\s*)?(\d{1,2})[.)]?\s+(?=[^\W\d_])", re.IGNORECASE)
OWN_GOAL = re.compile(r"\b(?:O\.?\s*G|OWN GOAL|AUTOGOL|CSC)\b", re.IGNORECASE)
FINAL = re.compile(
    r"\b(?:FULL[ -]?TIME|F/?T|FINAL SCORE|FINAL WHISTLE|FIN(?:AL)? DEL PARTIDO|FIN DU MATCH|FINE PARTITA|SPIELENDE)\b",
    re.IGNORECASE,
)


# Match complete English words so player names like VARANE and ALVARO survive.
# OCR may separate words across lines, or join them around punctuation.
HOLD_EN = re.compile(
    r"\b(?:노 *골|no *goals?|off *sides?|disallowed|ruled *out|overturned|cancelled|canceled|"
    r"goal *(?:denied|not *(?:given|awarded|allowed|confirmed)|overruled|reversed)|"
    r"miss(?:ed)?|saved|save|blocked|wide|denied|unsuccessful|"
    r"(?:shot|penalty|pk) *(?:wide|missed|saved|blocked|failed)|"
    r"(?:shot|attempt) *off *target|off *target|hit(?:s)? *(?:the *)?(?:post|crossbar)|"
    r"(?:v *a *r *|goal *)?(?:check(?:ing)?|review)(?: *in *progress)?|"
    r"var *in *progress|under *review|pending|possible *goal|checking *goal|"
    r"goal *disallowed|no *score|not *a *goal)\b",
    re.IGNORECASE,
)
HOLD_KO = re.compile(
    r"취소된골|수비차단|골대를?맞고나|오프사이드|옵사이드|실축|선방|빗나|빗맞|막아냈|막혔|"
    r"(?:골|득점)(?:이|은|을|로)?(?:취소|무효|불인정|인정안|인정불가|인정되지않|아님|아니|실패|여부|확인중|판독중)|"
    r"(?:페널티킥?|패널티킥?|PK|슛|슈팅)(?:이|을)?(?:실패|차단|막힘|빗나감)|"
    r"(?:VAR|비디오)(?:체크|확인중|검토중|리뷰중|판독중|진행중|결정대기)|판독중|검토중|확인중|"
    r"(?:VAR|비디오)(?:판독|리뷰|검토)(?!결과|후|완료|골인정|득점인정)",
    re.IGNORECASE,
)


# Only a complete graphic can supply positive evidence. Extra words (even
# a player or minute) can turn a result into a retrospective or a question.
SHOT_LABELS = {
    "PENALTY MISSED": "miss",
    "PENALTY SAVED": "save",
    "GOAL DISALLOWED": "disallowed",
    "페널티킥실축": "miss",
    "페널티킥선방": "save",
    "골무효": "disallowed",
    "득점무효": "disallowed",
}
VETO = re.compile(
    r"\b(?:V\W*A\W*R|GOALS?|REPLAY|HIGHLIGHTS?|EARLIER|PREVIOUS(?:LY)?|LAST|CORRECTION|"
    r"RETRACTED|REVERSED|OVERRULED|RETAKE|REVIEW|CHECK|PENDING|CANCEL(?:LED|ED)?|NOT)\b|"
    r"골|득점|판독|검토|리플레이|다시보기|하이라이트|이전|직전|과거|취소|정정|번복|철회|재시도|재킥",
    re.IGNORECASE,
)


def shot_label(text):
    text = " ".join(unicodedata.normalize("NFKC", text).upper().split())
    return SHOT_LABELS.get(text if text.isascii() else text.replace(" ", ""))


def uncertain_score(text, digits=None):
    words = re.sub(r"[\W_]+", " ", unicodedata.normalize("NFKC", text))
    if HOLD_EN.search(words) or HOLD_KO.search(words.replace(" ", "")):
        return True
    scores = {tuple(map(int, m.groups())) for m in SCORE.finditer(text)}
    scores.update(tuple(map(int, m.groups())) for m in SHORT_SCORE.finditer(text))
    if digits is not None:
        scores.add(tuple(digits))
    return len(scores) > 1


def period(text):
    for pattern, title in [
        (r"\b(1ST|1H|H1|FIRST HALF)\b", "전반"),
        (r"\b(2ND|2H|H2|SECOND HALF)\b", "후반"),
        (r"\b(ET|EXTRA TIME)\b", "연장"),
    ]:
        if re.search(pattern, text, re.IGNORECASE):
            return title
    return ""


def team_labels(lines, *, paired=False):
    """Take short team names from the score line, never a commentator or scorer line."""
    for line in lines:
        line = CLOCK.sub(" ", line)
        line = FINAL.sub(" ", line)
        line = re.sub(
            r"\b(?:1ST|2ND|1H|2H|H1|H2|HT|ET|LIVE|FIRST HALF|SECOND HALF)\b", " ", line, flags=re.IGNORECASE
        )
        if paired:
            words = re.findall(r"[^\W\d_]{2,24}", line)
            if len(words) != 2:
                continue
            a, b = words
        else:
            sep = SCORE.search(line) or re.search(r"(?<!\d)\d\s*[:| ]\s*\d(?!\d)", line)
            if not sep:
                continue
            a, b = line[: sep.start()].strip(" -|"), line[sep.end() :].strip(" -|")
        if a != b and all(
            s.isupper()
            and re.fullmatch(r"[^\W\d_][^\W\d_ .'-]{1,23}(?: [^\W\d_]{2,16})?", s)
            and s not in {"GOAL", "SCORE", "FINAL", "HALF", "SPORT", "SPORTS", "MATCH", "TIME"}
            for s in (a, b)
        ):
            return [a, b]
    return None


def parse(lines, kind, explicit=False):
    item, _ = _read_score(lines, kind, explicit)
    return item


def _read_score(lines, kind, explicit):
    """Return the parsed caption and whether it contradicts a scoring update."""
    clean = [re.sub(r"\s+", " ", s.strip()) for s in lines if s.strip()]
    all_text = " ".join(clean)
    if uncertain_score(all_text):
        return None, True
    return _parse_clean(clean, all_text, kind, explicit), False


def _parse_clean(clean, all_text, kind, explicit):
    clock = CLOCK.search(all_text)
    final = bool(FINAL.search(all_text) or any(line.upper() == "FINAL" for line in clean))
    pattern = SCORE.search(all_text)
    if not pattern and (explicit or clock or final):
        pattern = SHORT_SCORE.search(all_text)
    if not pattern and kind == "board" and (explicit or clock or final):
        pattern = re.search(r"(?<![\d:])(\d)\s+(\d)(?![\d:])", CLOCK.sub("", all_text))
    if not pattern:
        return None
    scores = list(map(int, pattern.groups()))
    if max(scores) > 19:
        return None
    minute = name = shirt_no = ""
    if kind == "banner":
        for line in clean:
            prefix = SHIRT_NO.match(line)
            match = NAME.fullmatch(line[prefix.end() :] if prefix else line)
            if match and len(re.findall(r"[^\W\d_]", match[1])) >= 3 and int(match[2].split("+")[0]) <= 130:
                candidate = match[1].strip(" -")
                if not FINAL.search(candidate) and not re.search(
                    r"\b(?:SCORE|SCOREBOARD|GOALS?|HALF)\b", candidate, re.IGNORECASE
                ):
                    if not OWN_GOAL.search(all_text):
                        name = candidate
                        shirt_no = prefix[1] if prefix else ""
                    minute = match[2].replace(" ", "") + "'"
                    break
    if minute and not any(scores):
        return None
    if not minute and clock and int(clock[1]) <= 135:
        minute = f"{int(clock[1]):02}:{clock[2]}"
    if not (minute or explicit or final):
        return None
    return {
        "score": scores,
        "teams": team_labels(clean),
        "minute": minute,
        "name": name,
        "no": shirt_no,
        "text": " · ".join(clean)[:180],
        "final": final,
        "kind": kind,
        "period": period(all_text),
    }


def banner_box(img):
    # A wide strip of near-uniform colour often carries a scorer and minute.
    h, w = img.shape[:2]
    thumb = cv.resize(img, (240, 135), interpolation=cv.INTER_AREA)
    r = thumb[78:132].astype(np.float32)
    ink = np.median(r[:, :28], axis=1)
    flat = (np.linalg.norm(r - ink[:, None, :], axis=2) < 20).mean(axis=1) > 0.43
    sat = np.ptp(ink, axis=1) > 70
    neutral = (ink.max(axis=1) < 64) | (ink.min(axis=1) > 207)
    ids = np.where(flat & (sat | neutral))[0]
    if len(ids) < 7:
        return None
    runs = np.split(ids, np.where(np.diff(ids) > 4)[0] + 1)
    a = max(runs, key=len)
    if a[-1] - a[0] < 6:
        return None
    y1, y2 = (78 + a[0]) / 135, (79 + a[-1]) / 135
    if (y1 < 0.596 and y2 > 0.94) or y1 > 0.89:
        return None
    return (0, round(h * y1), w, round(h * y2))


def read_lines(engine, img):
    result, _ = engine(img, use_cls=False)
    if not result:
        return [], 0.0
    groups = []
    for pts, txt, score in sorted(result, key=lambda x: np.asarray(x[0])[:, 1].mean()):
        if score < 0.63:
            continue
        ar = np.asarray(pts)
        x = float(ar[:, 0].min())
        y = float(ar[:, 1].mean())
        r = max(4, np.ptp(ar[:, 1]) * 0.54)
        if not groups or abs(groups[-1][0] - y) > r:
            groups.append((y, []))
        groups[-1][1].append((x, txt, float(score)))
    lines = [" ".join(txt for _, txt, _ in sorted(group)) for _, group in groups]
    # Do not average away a weak word or discard a possible qualifier.
    if shot_label(" ".join(lines)):
        return lines, min(float(score) for _, _, score in result)
    conf = [conf for _, group in groups for _, _, conf in group]
    return lines, round(float(np.mean(conf)), 2) if conf else 0.0


class ScoreReader:
    """Require observations in distinct frames and never infer scorers for missing goals."""

    def __init__(self, region=None, enabled=True, engine=None):
        self.enabled = enabled
        self.engine = engine
        self.region = region
        self.injected = engine
        self.next = {"banner": 0.0, "board": 0.0, "ending": 0.0}
        self.teams = None
        self.end_hint = None
        self.countdown = deque(maxlen=15)
        self.last = None
        self.votes = {k: deque(maxlen=4) for k in self.next}
        self.captures = []
        self.events = []
        self.latest_clock = None
        self.board_ocr = None
        self.last_read = -100
        self.alert_until = -100
        self.full_time = None
        self.panel = None
        self.retry_at = -100
        self.held_at = None
        self.shot_caption = None

    def check_shot_caption(self, lines, conf, digits=None):
        text = " ".join(lines)
        compact = re.sub(r"\s+", "", text)
        label = shot_label(text)
        # A single opposing reading vetoes the frame, including a board
        # digit change which has not yet reached the score vote threshold.
        scores = [list(map(int, m.groups())) for pat in (SCORE, SHORT_SCORE) for m in pat.finditer(text)]
        if digits is not None:
            scores.append(digits)
        if any(score != (self.last or [0, 0]) for score in scores):
            self.shot_caption = "hold"
        elif label and conf >= 0.93 and self.shot_caption in (None, label):
            self.shot_caption = label
        elif label or uncertain_score(text) or VETO.search(text) or VETO.search(compact) or FINAL.search(text):
            self.shot_caption = "hold"

    def hold(self, t):
        # Don't combine evidence across a disputed graphic, even across OCR paths.
        self.held_at = t
        for history in self.votes.values():
            history.clear()

    def watch_score(self, t):
        """An approach may precede a brief score graphic. Never award a goal here."""
        if self.enabled:
            self.alert_until = t + 16
            self.next["board"] = min(self.next["board"], t + 0.15)

    def gap(self, t, *, hard=False):
        if hard:
            self.panel = None
        if hard or t - self.last_read > 2.5:
            for history in self.votes.values():
                history.clear()
            self.latest_clock = None

    def observe(self, item, t):
        if t == self.held_at:
            return
        kind = item["kind"]
        self.last_read = t
        history = self.votes[kind]
        history.append((t, item))
        span = 3.5 if kind == "banner" else 9.0
        same = [(s, r) for s, r in history if 0 <= t - s <= span and r["score"] == item["score"]]
        if len(same) < 2 or same[-1][0] - same[0][0] < 0.18:
            return
        if (
            not self.teams
            and item.get("teams")
            and sum(1 for _, v in same if v.get("teams") == item["teams"]) >= 2
        ):
            self.teams = item["teams"]
        if kind == "board" and item["minute"]:
            self.latest_clock = (t, item["minute"], item.get("period", ""))
            if item.get("period") == "후반" and CLOCK.fullmatch(item["minute"]):
                m, sec = map(int, item["minute"].split(":"))
                clock_value = m * 60 + sec
                if clock_value > 0:
                    self.end_hint = None
                self.countdown.append((t, clock_value))
                if (
                    not self.end_hint
                    and len(self.countdown) >= 4
                    and [z[1] for z in list(self.countdown)[-2:]] == [0, 0]
                ):
                    positive = [v for at, v in self.countdown if 0 < v < 90 and t - at < 90]
                    if len(positive) >= 2 and positive[0] > positive[-1]:
                        self.end_hint = {
                            "t": round(t, 3),
                            "score": item["score"],
                            "text": "후반 경기 시계가 00:00에 멈춤",
                        }
        names = Counter(r["name"] for _, r in same if r["name"])
        name, count = names.most_common(1)[0] if names else ("", 0)
        if count < 2:
            name = ""
        numbers = Counter(r["no"] for _, r in same if r.get("no") and r["name"] == name and name)
        shirt_no = next((no for no, n in numbers.most_common() if n >= 2), "")
        final = sum(1 for _, i in same if i["final"]) >= 2
        s = item["score"]
        if (
            final
            and (not self.full_time or self.full_time["score"] != s)
            and (not self.last or not any(a < b for a, b in zip(s, self.last)))
        ):
            self.full_time = {"t": round(t, 3), "score": s, "text": item["text"]}
        elif s != self.last and self.full_time and self.last and all(a >= b for a, b in zip(s, self.last)):
            self.full_time = None
        if s == self.last:
            prev = self.captures[-1]
            if final:
                prev["final"] = True
            if name and not prev.get("name"):
                prev.update(name=name, minute=item["minute"], text=item["text"])
                for e in reversed(self.events):
                    if e["score"] == s and e["type"] == "goal":
                        e.update(
                            player=name,
                            minute=item["minute"],
                            note=item["text"],
                            namedAt=round(t, 3),
                            firstNote=e["note"],
                            firstMinute=e["minute"],
                        )
                        break
            if shirt_no and name == prev["name"] and not prev.get("no"):
                prev["no"] = shirt_no
                for e in reversed(self.events):
                    if e["score"] == s and e["type"] == "goal" and e["player"] == name:
                        e.update(no=shirt_no, numberAt=round(t, 3))
                        break
            return
        if self.last and any(a < b for a, b in zip(s, self.last)):
            if not any(e.get("score") == s and e["type"] == "check" for e in self.events):
                self.events.append(
                    {
                        "t": round(same[0][0], 3),
                        "known": round(t, 3),
                        "type": "check",
                        "side": "?",
                        "score": s,
                        "note": "점수가 이전보다 작음 · " + item["text"],
                        "source": "caption",
                    }
                )
            return
        change = [x - y for x, y in zip(s, self.last or [0, 0])]
        initial = self.last is None
        self.last = s
        mark = {
            **item,
            "name": name,
            "no": shirt_no,
            "final": final,
            "t": round(same[0][0], 3),
            "known": round(t, 3),
        }
        self.captures.append(mark)
        if sum(change) == 1 and (not initial or (kind == "banner" and item["name"])):
            event_type, side = "goal", "HA"[change.index(1)]
        else:
            event_type, side = "score", "?"
        self.events.append(
            {
                "t": mark["t"],
                "known": mark["known"],
                "type": event_type,
                "side": side,
                "score": s,
                "player": name if event_type == "goal" else "",
                "no": shirt_no if event_type == "goal" else "",
                "minute": item["minute"],
                "note": item["text"],
                "source": "caption",
                "period": item.get("period", ""),
            }
        )

    def remember_board(self, img, t, pair):
        # Store one small in-memory fingerprint only when OCR just confirmed
        # both scores and a clock. No digit or time is read from this copy.
        if not self.latest_clock or self.latest_clock[0] != t:
            return
        (x, y, h), (u, v, z) = pair
        pad = min(round(img.shape[1] * 0.12), 8 * max(h, z))
        left, right = max(0, x - pad), min(img.shape[1], u + pad)
        top, bottom = max(0, min(y, v) - max(h, z)), min(img.shape[0], max(y, v) + max(h, z))
        tile = img[top:bottom, left:right]
        if tile.size and cv.cvtColor(tile, cv.COLOR_BGR2GRAY).std() > 15:
            self.panel = (t, img.shape, (left, top, right, bottom), tile.copy(), pair)

    def same_board(self, img, t):
        """Evidence for finishing a sentence, never evidence of ongoing play."""
        if self.panel is None:
            return False
        at, shape, (x, y, a, b), tile, _ = self.panel
        if not 0 <= t - at <= 4 or img.shape != shape:
            return False
        now = img[y:b, x:a]
        return bool(cv.absdiff(tile, now).mean() <= 10 and cv.matchTemplate(now, tile, cv.TM_CCOEFF_NORMED)[0, 0] >= 0.92)

    def changed_cell(self, img, t):
        """Compression can hide the digit outline while the score graphic is still present."""
        if not self.panel or not self.latest_clock or not self.last or t < self.retry_at:
            return
        at, shape, (left, top, right, bottom), old, pair = self.panel
        if img.shape != shape or not 0 < t - at <= 4 or self.latest_clock[0] != at:
            return
        now = img[top:bottom, left:right]
        changed = []
        for i, (x, y, d) in enumerate(pair):
            x, y, r = x - left, y - top, d // 2
            cell = np.s_[max(0, y-r):y+r+1, max(0, x-r):x+r+1]
            if cv.absdiff(now[cell], old[cell]).mean() > 13:
                changed.append(i)
        if len(changed) == 1 and self.same_board(img, t):
            return pair, changed[0]

    def plausible_change(self, t, i, digits, minute, text):
        expected = list(self.last)
        expected[i] += 1
        at, prev, phase = self.latest_clock
        previous = CLOCK.fullmatch(prev)
        teams = team_labels([text], paired=True)
        stage = period(text)
        if digits != expected or not previous or (self.teams and teams and self.teams != teams):
            return False
        if phase and stage and stage != phase:
            return False
        def seconds(m):
            minutes, seconds = map(int, m.split(":"))
            return minutes * 60 + seconds

        return abs(seconds(prev) - seconds(minute)) <= t - at + 2

    def panels(self, img, t, engine, retry=None, *, banner=None):
        # Single digits in a pale box often disappear from full-line OCR.
        # Require both a plausible pair and a readable game clock on the same row.
        h, w = img.shape[:2]
        pairs = [retry[0]] if retry else locate(img)
        if self.region:
            x, y, d, b = self.region
            pairs = [p for p in pairs if all(x <= u / w <= x + d and y <= v / h <= y + b for u, v, _ in p)]
        for pair in pairs[:2]:
            digits = read_digits(engine, img, pair)
            if digits is None:
                continue
            strip = clock_band(img, pair)
            if strip.shape[0] < 70:
                strip = cv.resize(strip, None, fx=1.8, fy=1.8, interpolation=cv.INTER_CUBIC)
            lines, conf = read_lines(engine, strip)
            text = " ".join(lines)
            self.check_shot_caption(lines, conf, digits)
            if uncertain_score(text, digits):
                self.hold(t)
                return True
            clock = CLOCK.search(text)
            if not clock or int(clock[1]) > 135:
                continue
            minute = f"{int(clock[1]):02}:{clock[2]}"
            if retry and not self.plausible_change(t, retry[1], digits, minute, text):
                continue

            if banner:
                if banner["score"] != digits:
                    self.hold(t)
                    return True
                # A named opening goal must precede the board's baseline vote.
                self.observe(banner, t)
            self.observe(
                {
                    "kind": "board",
                    "score": digits,
                    "teams": team_labels([text], paired=True),
                    "name": "",
                    "minute": minute,
                    "final": bool(FINAL.search(text)),
                    "period": period(text),
                    "confidence": conf,
                    "text": f"숫자 칸 {digits[0]}–{digits[1]} · {text[:145]}",
                },
                t,
            )
            if self.last and sorted(n - p for n, p in zip(digits, self.last)) == [0, 1]:
                self.next["board"] = min(self.next["board"], t + 0.3)
            self.remember_board(img, t, pair)
            return True
        return False

    def bounded_reader(self):
        if self.board_ocr is None:
            from rapidocr_onnxruntime import RapidOCR

            self.board_ocr = self.injected or RapidOCR(
                intra_op_num_threads=3, inter_op_num_threads=1, det_limit_type="max"
            )
        return self.board_ocr

    def ending(self, img, t):
        # Confirm an existing score from a full-screen final graphic.
        # Cards without a matching in-game score cannot award a goal.
        if not self.enabled or self.last is None or self.full_time or t < self.next["ending"]:
            return
        self.next["ending"] = t + 1.35
        h, w = img.shape[:2]
        small = img if w <= 854 else cv.resize(img, (854, round(h * 854 / w)), interpolation=cv.INTER_AREA)
        lines, conf = read_lines(self.bounded_reader(), small)
        parsed = parse(lines, "ending")
        if parsed and parsed["final"] and parsed["score"] == self.last and conf >= 0.73:
            if self.teams and parsed.get("teams") and parsed["teams"] != self.teams:
                return
            parsed["confidence"] = conf
            self.observe(parsed, t)

    def step(self, img, t, band, *, pressure=0):
        self.shot_caption = None
        if not self.enabled:
            return
        h, w = img.shape[:2]
        banner = None
        bounded = False
        if band and t >= self.next["banner"]:
            _, y1, _, y2 = band
            crop = img[
                max(0, y1 - round(0.04 * h)) : min(h, y2 + round(0.04 * h)), round(0.1 * w) : round(0.9 * w)
            ]
            self.next["banner"] = t + 0.65
            banner, bounded = self.read_banner(crop, t, pressure)
            if self.held_at == t:
                if self.shot_caption in (None, "hold"):
                    return bounded
                # Check the board for a contradiction even between scheduled
                # reads. held_at still excludes this entire frame from scoring.
                self.next["board"] = t
        # Read both graphics before accepting a scorer. A board review can
        # invalidate an otherwise clean banner on this very frame.
        retry = self.changed_cell(img, t)
        if retry:
            self.retry_at = t + 0.28
            if self.panels(img, t, self.board_ocr, retry, banner=banner):
                banner = None
                # Let the normal reader confirm candidates that outlive this
                # short-lived patch. A failed retry never postpones a read.
                self.next["board"] = max(self.next["board"], self.retry_at)
        board = None
        if t >= self.next["board"]:
            x, y, a, b = self.region or (0.0, 0.0, 0.58, 0.16)
            crop = img[round(y * h) : round((y + b) * h), round(x * w) : round((x + a) * w)]
            self.next["board"] = t + (0.60 if t <= self.alert_until else 1.4 if self.region else 3.3)
            if min(crop.shape[:2]) >= 12:
                engine = self.bounded_reader()
                if self.panels(img, t, engine, banner=banner):
                    banner = None
                else:
                    if crop.shape[0] < 76:
                        crop = cv.resize(crop, None, fx=2, fy=2, interpolation=cv.INTER_CUBIC)
                    lines, conf = read_lines(engine, crop)
                    board = self.read_caption(lines, conf, "board", t)
        if board and banner and board["score"] != banner["score"]:
            self.hold(t)
            return bounded
        if banner:
            self.observe(banner, t)
        if board:
            self.observe(board, t)
        return bounded

    def read_caption(self, lines, conf, kind, t):
        self.check_shot_caption(lines, conf)
        item, disputed = _read_score(lines, kind, kind == "board" and self.region is not None)
        if disputed:
            self.hold(t)
        if item:
            if item["name"] or item["score"] != (self.last or [0, 0]):
                self.shot_caption = "hold"
            item["confidence"] = conf
        return item

    def read_banner(self, crop, t, pressure):
        engine = self.bounded_reader()
        split = read_scorer(engine, crop)
        if split:
            item = self.read_caption(*split, "banner", t)
            if self.held_at == t or (item and item["teams"] and item["minute"].endswith("'")):
                return item, False
        # Under pressure, still read the entire crop with the bounded detector.
        if not pressure:
            if self.engine is None:
                from rapidocr_onnxruntime import RapidOCR

                self.engine = RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1)
            engine = self.engine
        return self.read_caption(*read_lines(engine, crop), "banner", t), bool(pressure)
