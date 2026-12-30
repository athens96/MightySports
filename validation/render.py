"""Build one portable report with embedded styles, aggregate data and CSV files."""
from __future__ import annotations

import argparse
import base64
import datetime
import hashlib
import json
import re
from pathlib import Path
from zoneinfo import ZoneInfo

from common import HERE,RAW,STUDIO,load
from catalog import catalog
from study import PREVIEW,DELIVERY

SOURCE=HERE/"report"
PARTS=("core","scenes","players","activity","football","role_audit","retained","moments","offball","cup","blocks","virtual_field","graph","pieces","restarts","delivery","footpass","features","posture","cover","clasico","pressure","evidence","scorebook","pass_sources","pass_clocks","retime","phases","counter","routes","ussf","alerts","ends","external","actions","combos","alignment","aerial","camera_lab","camera_tracks","camera_ball","camera_space","stadium","spacing","response","subjects","link_review","tac","camera","projection","mark_review","mark_video","contacts","overlap","codec","tracknet","majors","courses","rallies","rate_review","match_review","pass_trace","trial","camera_shift","acb","possessions","assists","arcs","angles","court_images","baseball_lab","book","mound","league","sports","navigation")
FOOTBALL_FILES = ("pressure-scope.csv","pressure-games.csv","pressure-effects.csv","pressure-clock.csv","pressure-zones.csv","pressure-timing.csv",
                  "clasico-halves.csv","clasico-control.csv","clasico-bands.csv","clasico-plans.csv","clasico-votes.csv",
                  "clasico-passes.csv","clasico-signals.csv","clasico-series.csv","clasico-losses.csv",
                  "cover-clubs.csv","cover-conditions.csv","cover-calibration.csv","cover-europe.csv","cover-visibility.csv",
                  "evidence-football.csv","posture-gates.csv","posture-option-states.csv","posture-ranks.csv","posture-angles.csv","posture-paired.csv","posture-clips.csv","posture-sources.csv","posture-times.csv","posture-distance.csv","posture-segments.csv","posture-offsets.csv","posture-show.csv","posture-stream.csv","posture-stability.csv","athlete-matches.csv","athlete-features.csv","athlete-roles.csv","athlete-windows.csv","athlete-gates.csv","athlete-season.csv","athlete-samples.csv","athlete-predictions.csv","athlete-errors.csv","athlete-pace.csv","athlete-correction.csv",
                  "footpass-clock.csv","footpass-shirts.csv","footpass-events.csv","footpass-links.csv","footpass-coincidence.csv","footpass-players.csv","footpass-thresholds.csv","footpass-hold.csv","footpass-gaps.csv","footpass-receivers.csv","footpass-receiver-games.csv","footpass-arrivals.csv","footpass-stops.csv",
                  "delivery-display.csv","delivery-receiver.csv","delivery-observed.csv",
                  "delivery-games.csv","delivery-placement.csv","delivery-inputs.csv","delivery-checks.csv","delivery-labels.csv","delivery-metrics.csv","delivery-fixtures.csv","delivery-sides.csv","delivery-changes.csv","delivery-agreement.csv","delivery-external.csv","delivery-alternative.csv","delivery-loss.csv","delivery-bounds.csv","delivery-path.csv","delivery-arrival.csv","delivery-consequence.csv","delivery-charts.csv","delivery-teams.csv","delivery-connect.csv","delivery-scatter.csv","delivery-shared.csv","delivery-types.csv",
                  "restart-gaps.csv","restart-motion.csv","restart-shifts.csv","restart-observations.csv","restart-timebands.csv","restart-takers.csv","restart-volume.csv","restart-scan.csv","restart-games.csv","corner-probabilities.csv","corner-features.csv","corner-reliability.csv",
                  "corner-counts.csv","corner-matches.csv","corner-checks.csv","corner-locations.csv","wall-cup.csv","wall-moments.csv","wall-clock.csv","wall-games.csv","wall-checks.csv",
                  "graph-sides.csv","graph-orientations.csv","graph-facing.csv","axis-types.csv","axis-groups.csv","graph-fixtures.csv","graph-clocks.csv","graph-pairs.csv","graph-agreement.csv","graph-time.csv","graph-teams.csv","graph-centres.csv","graph-overlap.csv","graph-choices.csv","graph-plans.csv","playback-clock.csv","playback-positions.csv","playback-steps.csv","playback-pairs.csv","playback-proximity.csv","playback-example.csv","playback-changes.csv","playback-source-flags.csv","playback-outliers.csv","playback-states.csv","playback-heights.csv","playback-tail.csv","follow-clocks.csv","follow-targets.csv","block-clock.csv","block-gaps.csv","block-selection.csv","block-field.csv","block-tendencies.csv","block-live.csv","block-windows.csv","block-world.csv","block-limits.csv","block-centres.csv","block-games.csv","cup-source.csv","cup-areas.csv","cup-sizes.csv","cup-changes.csv","cup-players.csv","cup-ranks.csv","cup-press.csv","run-scope.csv","run-types.csv","run-candidates.csv","run-receivers.csv","run-errors.csv","run-third.csv","run-source.csv","moment-quality.csv","moment-games.csv","moment-changes.csv","moment-alerts.csv","moment-archive.csv","moment-thresholds.csv","held-pass.csv","held-types.csv","held-rules.csv","held-coverage.csv","board-trace.csv","board-clubs.csv","board-forms.csv","board-roles.csv","football.csv", "players.csv", "decisions.csv", "plans.csv", "defence.csv", "styles.csv", "formations.csv", "formation-plans.csv", "combinations.csv", "returns.csv", "activity.csv", "recoveries.csv", "phase-matrix.csv", "phases.csv","style-gates.csv","route-evidence.csv","ussf-replay.csv","ussf-outcomes.csv","ussf-samples.csv","attack-matches.csv","attack-pairs.csv","pass-ends.csv","pass-stamps.csv","pass-radius.csv","pass-extra.csv","outside-matches.csv","outside-passes.csv","outside-scenes.csv","history-matches.csv","history-intervals.csv","history-scenes.csv", "actions.csv", "action-passes.csv", "pass-time.csv", "clock-diagnostics.csv", "clock-matches.csv", "speed-diagnostics.csv", "speed-cases.csv","match-audit.csv","match-pairs.csv","match-statistics.csv","match-people.csv","match-sheets.csv","match-goalkeeper.csv","pass-sources.csv","pass-identity.csv")
MARK="SB - Icon Lockup - Colour positive.png"


def encode(buf):
    return base64.b64encode(buf).decode("ascii")


def payload(obj):
    body=json.dumps(obj,separators=(",",":"),allow_nan=False,ensure_ascii=False)
    return body.replace("<","\\u003c").replace(">","\\u003e").replace("&","\\u0026").replace("\u2028","\\u2028").replace("\u2029","\\u2029")


def render(preview=False,asof=None,coordinates=False):
    directory=PREVIEW if preview else DELIVERY
    data=load(directory/"summary.json")
    if data["preview"]!=preview or (not preview and data["missing"]):
        raise ValueError("do not publish a partial run")
    stamp=asof or datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    date=datetime.date.fromisoformat(stamp).strftime("%Y. %m. %d.")
    logo=(RAW/"stats360/img"/MARK).read_bytes()
    if not logo.startswith(b"\x89PNG")or len(logo)>500_000:
        raise ValueError("unexpected attribution image")
    sources = catalog()
    target = directory / "index.html"
    if coordinates:
        # A standalone edition limited to completed pitch-coordinate work.
        # It can be exported while unrelated video experiments are still running.
        parts = ("schema", "football", "choices", "plans", "shape", "cases", "players", "snapshots")
        files = FOOTBALL_FILES
        if (not data["football"].get("replay",{}).get("status") or not data["football"].get("replay",{}).get("followChecks") or "afterPass" not in data["football"] or "clasico" not in data["football"] or "cover" not in data["football"] or "posture" not in data["football"] or "features" not in data["football"] or "footpass" not in data["football"] or "delivery" not in data["football"] or "restarts" not in data["football"] or "pieces" not in data["football"] or "graph" not in data["football"] or "blocks" not in data["football"] or "cup" not in data["football"] or "offball" not in data["football"] or "moments" not in data["football"] or "retained" not in data["football"] or "roleAudit" not in data["football"] or "routes" not in data["football"] or "external" not in data["football"] or "history" not in data["football"] or "ends" not in data["football"] or "alerts" not in data["football"] or "alertScenes" not in data["football"] or "ussf" not in data["football"] or "conditions" not in data["football"] or "passRef" not in data["football"] or "wire" not in data["football"] or "motion" not in data["football"] or "clocks" not in data["football"] or "retime" not in data["football"] or "actionReview" not in data["football"] or "phases" not in data["football"] or "actions" not in data["football"] or "groningen" not in data["football"] or "combinations" not in data["football"] or "styles" not in data["football"] or "layouts" not in data["football"] or data["football"]["games"] != 28 or len(data["football"]["matches"]) != 104
              or len(data["cases"]) < 8 or len(data["football"]["defence"]["groups"]) != 4
              or data["snapshots"]["included"] != 425):
            raise ValueError("coordinate validation incomplete")
        data = dict({k: data[k] for k in parts}, preview=False, missing=[], focus="coordinates",
                    files={k: data["files"][k] for k in files},
                    evidence={"football":data["evidence"]["football"]})
        sources = [s for s in sources if s[0] in
                   {"FOOTPASS", "SambaGraph", "FIFA Training Centre", "SoccerCPD", "SkillCorner Open Data", "USSF · SSAC", "Metrica Sports", "DFL · IDSSE", "StatsBomb Open Data", "WCSF Groningen · SciSports",
                    "Wyscout · Pappalardo", "Football-Data.co.uk", "openfootball", "국가대표 경기표", "Fjelstul World Cup", "기록 차이의 재확인"}]
        if len(sources) != 16:
            raise ValueError("missing football credits")
        target = STUDIO / "reports" / "MightySports-Football-Audit.html"
    data.update(footballFiles=FOOTBALL_FILES,sources=sources,logo="data:image/png;base64,"+encode(logo),
                csv={k:encode((directory/'csv'/k).read_bytes())for k in data["files"]})
    app="\n".join((SOURCE/(key+".js")).read_text()for key in PARTS)
    style=(SOURCE/"design.css").read_text()
    if "</script"in app.lower()or "</style"in style.lower():
        raise ValueError("unsafe HTML token")
    checksum=encode(hashlib.sha256(app.encode("utf8")).digest())
    tokens=dict(DATE=date,STYLE=style,APP=app,PAYLOAD=payload(data),SCRIPT_HASH=checksum)
    site=re.sub(r"__([A-Z_]+)__",lambda m:tokens[m[1]],(SOURCE/"page.html").read_text())
    if any(fragment in site for fragment in ("/Users/","/private/var","127.0.0.1","file://","/var/folders")):
        raise ValueError("private path in report")
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_text(site,encoding="utf8")
    print("local HTML",target.stat().st_size,"bytes",checksum,flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--preview",action="store_true")
    parser.add_argument("--asof")
    parser.add_argument("--coordinates", action="store_true")
    args=parser.parse_args()
    render(args.preview,args.asof,args.coordinates)
