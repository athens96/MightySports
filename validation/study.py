"""Produce the local, data-only report. Never combine incompatible denominators."""
from __future__ import annotations

import argparse
import collections
import csv
import io
import json
import math
from pathlib import Path

import registration
import source_summary
import results_check
import tracknet_pack
import racket_pack
import racket_repeat
import codec_score
import tacsim_files
import gs_pack
import gs_identity
import camera_pack
import camera_video_pack
import role_pack
import shape_pack
import moment_pack
import offball_pack
import fifa_pack
import block_pack
import field_pack
import follow_pack
import graph_pack
import corner_pack
import corner_outcomes
import restart_pack
import delivery_pack
import footpass_pack
import cover_pack
import clasico_pack
import press_pack
import player_pack
import pose_pack
import snframe_pack
import sideline_match
import spacing_score
import spacing_response
import sideline_audit
import wall_pack
import change_pack
import state_pack
import gs_board_pack
import panorama_pack
import pan_link_pack
import wide_pack
import score_marks
import score_layout
import score_controls
import score_combinations
import combo_detail
import groningen_pack
import acb_pack
import assist_pack
import possession_pack
import arc_pack
import apidis_pack
import tac_pack
import tac_gate_pack
import tac_event_pack
import tac_transfer
import depth_pack
import score_close
import score_scale
import trial_score
import panel_pair
import aerial_pack
import cell_pack
import team_width
import athlete_pack
import orb_pack
import remote_pack
import battery_pack
import diamond_pack
import retro_pack
import mound_pack
import league_pack
import decision_trace
import score_remap
import align_check
import tennis_context
import slam_pack
import hawk_pack
import contact_pack
import score_candidates
import score_style
import elastic_pack
import pass_pack
import motion_pack
import fixture_pack
import source_pass_pack
import source_actor
import phase_pack
import counter_pack
import route_pack
import ussf_pack
import endpoint_pack
import transfer_pack
import cold_pack
import attack_pack
import attack_scene
import action_scene
import score_broadcast
import score_rally
import score_rally_rates
from racket_info import metadata
from cases import cases
from collect import (basketball,baseball,choices,deep,deep_pairs,defence,entries,plans,shapes,snapshots_report,
        soccer,continuity,footage,photo_ball,pro_ball,video_group,racket,tennis_strokes)
from common import CACHE,OUT,ROOT,STUDIO,load,save
from individuals import player_report,compare_variants

MOT={sport:"sportsmot-val-"+sport for sport in ("soccer","basketball")}
FILM={"soccer":"video-test-soccer-standard",
      **{key:"video-test-basketball-"+key for key in ("auto","auto-anchors","detail","detail-anchors")}}
PRO=[(mode,fps) for mode in ("standard","detail")for fps in (0,25,30)]
PREVIEW=ROOT/"preview"
DELIVERY=STUDIO/"reports/real-validation"


def table_cell(value):
    if value is None:
        return ""
    if isinstance(value,bool):
        return int(value)
    if isinstance(value,(int,float)):
        if not math.isfinite(value):
            raise ValueError("non-finite value")
        return value
    if not isinstance(value,str):
        raise TypeError(type(value))
    text=value.replace("\r"," ").replace("\n"," ").replace("\t"," ")
    if text.lstrip().startswith(("=","+","-","@","＝","＋","－","＠")):
        return "'"+text
    return text


def export_csv(path,rows):
    rows=list(rows)
    if not rows:
        raise ValueError("empty "+path.name)
    keys=list(dict.fromkeys(k for d in rows for k in d))
    with path.open("w",encoding="utf-8-sig",newline="")as stream:
        writer=csv.DictWriter(stream,fieldnames=keys)
        writer.writeheader()
        for row in rows:
            writer.writerow({k:table_cell(v)for k,v in row.items()})
    return len(rows)


def metrics(source,key=None,prefix=None):
    stats=source if key is None else source.get(key,{})
    front=(prefix or key or "")
    return {(front+"_"if front else "")+k:stats.get(k)for k in ("tp","pred","ref","fp","fn","precision","recall","f1")}


def soccer_csv(matches):
    for r in matches:
        row={k:r[k]for k in ("tag","key","title","source","rate","visible")}
        row.update(metrics(r,"primary","pass"))
        for k,group in r["byTolerance"].items():
            row.update(metrics(group,prefix="at_"+k+"s"))
        for k in ("ledger","recovery","wing","line"):
            row.update(metrics(r,k))
        row.update(line_compared=r.get("line",{}).get("n"),line_known=r.get("lineKnown"),line_positives=r.get("linePositive"),
                release_mae=r["release"].get("mae"),**r["counts"])
        yield row


def individual_csv(players):
    for r in players:
        row={k:r[k] for k in ("tag","key","track","shirt","team","keeper")}
        row.update(metrics(r,"sent"))
        row.update(metrics(r,"received"))
        row.update(r.get("decisions",{}))
        yield row


def camera_csv(study):
    tags=[MOT[k]for k in study["mot"]]+[FILM[k]for k in study["film"]]
    for tag in tags:
        for r in entries(tag):
            row=dict(dataset=tag,sequence=r["key"],sport=r["sport"],view=r.get("view"),
                     width=r["width"],height=r["height"],frames=r["n"],fps=r["fps"],samples=r["samples"])
            for k in ("player","id","ball"):
                row.update(metrics(r,k))
            row.update(switches=r["identity"]["changes"],track_ids=r["identity"]["ids"])
            row.update({"state_"+k:v for k,v in r["status"].items()})
            stats=load(OUT/"stability"/tag/(r["key"]+".json"))
            for k,v in stats["windows"].items():
                for key in ("continuous","eligible","first","both","same","dropped","switched","halfHit","maxDelta"):
                    row[f"{k}s_{key}"]=v[key]
            yield row


def nba_csv():
    for hz in (25,10):
        for doc in entries("nba-"+str(hz),345):
            for r in doc["tests"]:
                row=dict(game=r["key"],window=r["window"],selection=r["selection"],hz=hz)
                row.update({k:r[k] for k in ("stamps","labels","common","complete","conflicts","maxRound")})
                for field in ("transfer","drive","owner"):
                    row.update(metrics(r,field))
                yield row


def defence_csv():
    for d in entries("defence", 20):
        for group, q in d["variants"].items():
            row = dict(match=d["key"], group=group, events=q["events"], ledger=q["ledger"], resolved=q["resolved"],
                       loss_with_approach=q["callsPerLoss"], counter_in_view=d["visible"]["bothBall"])
            for k in ("newTeam", "newPlayer", "priorPlayer", "allContacts", "exact", "nearby", "defender",
                      "early", "linked", "counter", "counterNear"):
                row.update(metrics(q, k))
            for role in ("pressure", "support"):
                row.update({role+"_"+k: v for k, v in q["byRole"][role].items()})
            yield row


def yearbook_csv(data):
    for d in data["years"]:
        for role in ("batters", "pitchers"):
            detail = d[role]
            for name, stats in detail["fields"].items():
                # Repeated denominators in a long table describe one role and year.
                yield dict(year=d["year"], role=role, field=name, main=name not in ("runs", "rbi"),
                           active=detail["active"], held=detail["held"], eligible=detail["eligible"],
                           **stats, main_all_exact=detail["exact"],
                           rule_sensitivity_main_exact=detail["rules"]["after"],
                           rule_sensitivity_field_differences=detail["rules"]["remaining"].get(name),
                           second_shared=(detail["agreement"] or {}).get("shared"),
                           second_field_exact=(detail["agreement"] or {}).get("fields", {}).get(name))


def archive_csv():
    for d in entries("kbo",4):
        for r in d["rows"]:
            yield dict(game=r["id"],season=d["year"],imported=True,away=r["score"][0],home=r["score"][1],
                   reference_away=r["reference"][0],reference_home=r["reference"][1],
                   score_ok=r["scoreOK"],winner_ok=r["winnerOK"],counts_ok=r["countsOK"],hold=None)
        for r in d["excluded"]:
            yield dict(game=r["id"][:-4],season=d["year"],imported=False,reference_away=r["external"][0],
                   reference_home=r["external"][1],hold=r["reason"])


def racket_csv():
    meta = metadata()
    for r in sorted(entries("rv-auto",401),key=lambda e:e["id"]):
        yield dict(clip=r["id"],split=meta[r["id"]]["split"],fps=r["fps"],frames=r["frames"],max_residual=r["residual"],
               labels=r["labels"],covered=r["covered"],hidden=r["hidden"],hidden_calls=r["hiddenCalls"],
               hits6=r["thresholds"]["6"]["tp"],hits24=r["thresholds"]["24"]["tp"],**metrics(r))


def pro_csv(study):
    for key in study["footballBall"]:
        for r in entries("proball-"+key,10):
            yield dict(mode=r["mode"],assumed_fps=r["assumed"],clip=r["key"],width=r["width"],height=r["height"],
                  frames=r["n"],samples=r["samples"],empty=r["hidden"],empty_calls=r["hiddenCalls"],multi=r["multi"],
                  **metrics(r,"image"),**metrics(r,"object"))


def basketball_csv(study):
    for mode in study["instant"]:
        for r in entries("deepsport-"+mode,37):
            t=r["tests"]
            yield dict(game=r["game"],mode=mode,annotated=len(t),visible=sum(q["visible"]for q in t),
                    calls=sum(q["pred"]for q in t),hidden_calls=sum(q["pred"]and not q["visible"]for q in t),
                    **{f"hits{d}":sum(q["visible"]and q["pred"]and q["err"]<=d for q in t)for d in (6,12,24)})


def choices_csv(matches):
    for game in matches:
        if game["rate"]==25:
            continue
        key=game["key"]
        tag=game["tag"]
        source=load(OUT/"choices"/tag/(key+".json"))
        for timing in ("live","earlier"):
            d=source[timing]
            q=d["all"]
            r=dict(game=key,tag=tag,timing=timing)
            r.update({k:q[k]for k in ("attempts","targetKnown","available","included","choices")})
            for ranking in ("rank","nearest","forward"):
                for n in ("1","3"):
                    r[f"{ranking}_top{n}"]=q[ranking][n]["hits"]
            for state in ("space","tight","closing","blocked","unknown"):
                group=d["byStatus"].get(state,{})
                r[f"{state}_tried"]=sum(group.values())
                r[f"{state}_reached"]=group.get("successful",0)
            yield r


def plans_csv():
    for rate in (10,5):
        for r in entries(f"plan-scored/{rate}",20):
            for name,group in r["results"].items():
                for kind in ("observed","full"):
                    q=group[kind]
                    yield dict(key=r["key"],hz=rate,rule=name,mode=kind,
                               **{k:q[k] for k in ("total","answered","sameOwner","tp","tn","fp","fn","equal","metRef",
                               "pendingMet","pendingAdjust","coverage","agree","confirmed","adjustment")})


def dataset_files(study,directory):
    assets={"structure.csv":tacsim_files.table(study["structure"]),"sources.csv":study["inventory"]["rows"],"source-overlap.csv":study["inventory"]["pairs"],
            "football.csv":soccer_csv(study["football"]["matches"]),
            "players.csv":individual_csv(study["players"]),"decisions.csv":choices_csv(study["football"]["matches"]),
            "plans.csv":plans_csv(),"nba.csv":nba_csv(),"kbo.csv":archive_csv(),
            "yearbook.csv":yearbook_csv(study["baseball"]["players"]), "defence.csv":defence_csv()}
    if study['football'].get('replay'):
        playback=study['football']['replay']
        assets.update(field_pack.csv_files(playback))
        if playback.get('shifts'):
            assets.update(change_pack.csv_files(playback))
        if playback.get('status'):
            assets.update(state_pack.csv_files(playback))
        if playback.get('followChecks'):
            assets.update(follow_pack.csv_files(playback))
    if study['football'].get('blocks'):
        assets.update(block_pack.csv_files(study['football']['blocks']))
    if study['football'].get('graph'):
        assets.update(graph_pack.csv_files(study['football']['graph']))
    if study['football'].get('afterPass'):
        assets.update(press_pack.tables(study['football']['afterPass']))
    if study['football'].get('clasico'):
        assets.update(clasico_pack.tables(study['football']['clasico']))
    if study['football'].get('cover'):
        assets.update(cover_pack.tables(study['football']['cover']))
    if study['football'].get('features'):
        assets.update(player_pack.tables(study['football']['features']))
    if study['football'].get('posture'):
        assets.update(pose_pack.tables(study['football']['posture']))
    if study['football'].get('footpass'):
        assets.update(footpass_pack.csv_files(study['football']['footpass']))
    if study["football"].get("delivery"):
        assets.update(delivery_pack.csv_files(study["football"]["delivery"]))
    if study["football"].get("restarts"):
        assets.update(restart_pack.csv_files(study["football"]["restarts"]))
        assets.update(corner_outcomes.csv_files(study["football"]["restarts"]["corners"]))
    if study.get("spacing"):
        assets.update(spacing_score.csv_files(study["spacing"]))
        if study["spacing"].get("explain"):
            assets.update(spacing_response.csv_files(study["spacing"]["explain"]))
    if study.get("subjects"):
        assets.update(snframe_pack.csv_files(study["subjects"]))
        if study["subjects"].get("reuse"):
            assets.update(sideline_match.csv_files(study["subjects"]["reuse"]))
            if study["subjects"]["reuse"].get("audit"):
                assets.update(sideline_audit.csv_files(study["subjects"]["reuse"]["audit"]))
    if study.get("restartVideo"):
        assets.update(restart_pack.film_csv(study["restartVideo"]))
    if study['football'].get('pieces'):
        assets.update(corner_pack.csv_files(study['football']['pieces']['corners']))
        assets.update(wall_pack.csv_files(study['football']['pieces']['wall']))
    if study['football'].get('cup'):
        assets.update(fifa_pack.csv_files())
    if study['football'].get('offball'):
        assets.update(offball_pack.csv_files())
    if study['football'].get('moments'):
        assets.update(moment_pack.csv_files(study['football']['moments']))
    if study['football'].get('retained'):
        assets.update(shape_pack.csv_files(study['football']['retained']))
    if study["football"].get("roleAudit"):
        assets.update(role_pack.csv_files(study['football']['roleAudit']))
    if study["football"].get("passRef"):
        ref=study["football"]["passRef"]
        assets["pass-sources.csv"]=source_pass_pack.rows(ref)
        assets["pass-identity.csv"]=source_pass_pack.actor_rows(ref)
    if study["football"].get("wire"):
        assets.update(fixture_pack.csv_rows(study["football"]["wire"]))
    if study["football"].get("styles"):
        assets["styles.csv"]=score_style.csv_rows()
    if study["football"].get("clocks"):
        assets["clock-diagnostics.csv"]=pass_pack.csv_rows()
        assets["clock-matches.csv"]=pass_pack.pairs_csv()
    if study["football"].get("motion"):
        assets["speed-diagnostics.csv"]=motion_pack.methods_csv()
        assets["speed-cases.csv"]=motion_pack.reasons_csv()
    if study["football"].get("retime"):
        assets["pass-time.csv"]=elastic_pack.export(study["football"]["retime"])
    if study["football"].get("external"):
        d=study["football"]["external"]
        assets["outside-matches.csv"]=transfer_pack.matches_csv(d)
        assets["outside-passes.csv"]=transfer_pack.proxies_csv(d)
        assets["outside-scenes.csv"]=transfer_pack.clips_csv(d)
        h=study["football"]["history"]
        assets["history-matches.csv"]=cold_pack.game_csv(h)
        assets["history-intervals.csv"]=cold_pack.band_csv(h)
        assets["history-scenes.csv"]=cold_pack.clips_csv(h)
    if study["football"].get("ends"):
        ends=study["football"]["ends"]
        assets["pass-ends.csv"]=endpoint_pack.match_csv(ends)
        assets["pass-stamps.csv"]=endpoint_pack.timing_csv(ends)
        assets["pass-radius.csv"]=endpoint_pack.radii_csv(ends)
        assets["pass-extra.csv"]=endpoint_pack.transfer_csv(ends)
    if study["football"].get("alerts"):
        assets["attack-matches.csv"]=attack_pack.matches_csv()
        assets["attack-pairs.csv"]=attack_pack.summaries_csv(study["football"]["alerts"])
    if study["football"].get("ussf"):
        usa=study["football"]["ussf"]
        assets["ussf-replay.csv"]=ussf_pack.desk_rows(usa)
        assets["ussf-outcomes.csv"]=ussf_pack.risk_rows(usa)
        assets["ussf-samples.csv"]=ussf_pack.quality_rows(usa)
    if study["football"].get("routes"):
        assets["route-evidence.csv"]=route_pack.export(study["football"]["routes"])
    if study["football"].get("conditions"):
        assets["style-gates.csv"]=counter_pack.export()
    if study["football"].get("phases"):
        assets["phase-matrix.csv"]=phase_pack.matrix_rows()
        assets["phases.csv"]=phase_pack.phase_rows()
    if study["football"].get("actions"):
        assets["actions.csv"]=phase_pack.action_rows()
        assets["action-passes.csv"]=phase_pack.long_rows()
    if study["football"].get("combinations"):
        assets["combinations.csv"]=score_combinations.csv_rows()
        assets["returns.csv"]=combo_detail.csv_rows(study["football"]["combinations"])
    if study["football"].get("layouts"):
        assets["formations.csv"]=score_layout.csv_rows()
        assets["formation-plans.csv"]=score_layout.limit_rows()
    if study["film"]or study["mot"]:
        assets.update({"athletes.csv":camera_csv(study)})
    if study.get("registration"):
        assets["registration.csv"]=registration.csv_rows()
        if study["registration"].get("placed"):
            assets["first-frame.csv"]=score_marks.csv_rows()
    if study.get("codec"):
        assets.update(codec_score.csv_files(study["codec"]))
    if study.get("tennisOverlap"):
        assets.update(racket_pack.csv_files(study["tennisOverlap"]))
        if study["tennisOverlap"].get("review"):
            assets.update(racket_repeat.csv_files(study["tennisOverlap"]["review"]))
    if study.get("tennis"):
        assets["tennis.csv"]=racket_csv()
    if study.get("broadcastTennis"):
        assets.update(tracknet_pack.csv_files(study["broadcastTennis"]))
    if study.get("contact"):
        assets["tennis-contacts.csv"]=contact_pack.by_clip(study["contact"])
        assets["tennis-events.csv"]=contact_pack.episodes(study["contact"])
        assets["tennis-points.csv"]=contact_pack.points()
    if study.get("tennisContext"):
        assets["tennis-context.csv"]=tennis_context.csv_rows()
    if study.get("broadcast"):
        if study.get("controls"):
            assets["broadcast-controls.csv"]=score_controls.csv_rows(study["controls"])
            if study.get("trace"):
                assets["broadcast-decisions.csv"]=decision_trace.csv_rows(study["trace"])
            assets["broadcast-events.csv"]=score_controls.event_rows(study["controls"])
        else:
            assets["broadcast-events.csv"]=score_broadcast.csv_rows(study["broadcast"])
    if study["football"].get("groningen"):
        assets["activity.csv"]=groningen_pack.physical_csv()
        assets["recoveries.csv"]=groningen_pack.changes_csv()
    if study.get("basketResolution"):
        assets["basket-resolution.csv"]=score_scale.csv_rows()
    if study.get("basketSize"):
        assets["basket-size.csv"]=score_close.csv_rows()
    if study.get("possessions"):
        assets.update(possession_pack.csv_files(study["possessions"]))
    if study.get("assists"):
        assets.update(assist_pack.tables())
    if study.get("arcs"):
        assets.update(arc_pack.tables())
    if study.get("acb"):
        assets["acb.csv"]=acb_pack.game_rows()
        assets["acb-screens.csv"]=acb_pack.screen_rows()
        assets["acb-switches.csv"]=acb_pack.switch_rows()
    if study.get('joint'):
        assets['broadcast-pair.csv']=panel_pair.csv_rows(study['joint'])
    if study.get("trial"):
        assets["trial-clips.csv"]=trial_score.clip_rows(study["trial"])
        assets["trial-passes.csv"]=trial_score.csv_rows(study["trial"])
    if study.get("remap"):
        assets["registration-shifts.csv"]=score_remap.csv_rows()
    if study.get("aligned"):
        assets["registration-passes.csv"]=align_check.csv_rows()
    if study.get("area"):
        assets["remote-geometry.csv"]=remote_pack.clip_rows()
        assets["remote-time.csv"]=remote_pack.time_rows()
    if study.get("orb"):
        assets["aerial-ball.csv"]=orb_pack.csv_rows()
        assets["aerial-ball-time.csv"]=orb_pack.times()
    if study.get("markStudy"):
        assets.update(camera_pack.tables())
    if study.get("markVideo"):
        assets.update(camera_video_pack.tables())
    if study.get('ground'):
        assets.update(gs_pack.csv_files(study['ground']))
        assets['ground-shapes.csv']=gs_board_pack.rows(study['ground'])
    if study.get('panorama'):
        assets.update(panorama_pack.csv_files(study['panorama']))
        if study['panorama'].get("links"):
            assets.update(pan_link_pack.csv_files(study['panorama']['links']))
        if study['panorama'].get("lab"):
            assets.update(wide_pack.csv_files(study['panorama']))
    if study.get('tac'):
        assets['tackles.csv']=tac_pack.match_rows(study['tac'])
        if study['tac']['years']['2022']['paired']:
            assets['same-frames.csv']=tac_pack.paired_rows(study['tac'])
    if study.get('transfer'):
        assets['replay-passes.csv']=tac_transfer.rows()
    if study.get('eventGates'):
        assets.update(tac_event_pack.csv_files(study['eventGates']))
    if study.get('gate'):
        assets['replay-filter.csv']=tac_gate_pack.match_rows(study['gate'])
    if study.get('cells'):
        assets['camera-cells.csv']=cell_pack.csv_rows(study['cells'])
        assets['camera-frames.csv']=cell_pack.frame_rows()
    if study.get('diamond'):
        assets['diamond.csv']=diamond_pack.photo_rows()
        assets['diamond-comparison.csv']=diamond_pack.results(study['diamond'])
    for key,pack in (('retro',retro_pack),('mound',mound_pack),('league',league_pack)):
        if study.get(key):
            assets.update(pack.tables(study[key]))
    if study.get('battery'):
        assets['battery.csv']=battery_pack.csv_rows()
    if study.get('athletes'):
        assets['athlete-link.csv']=athlete_pack.metrics()
        assets['athlete-lag.csv']=athlete_pack.durations()
    if study.get('width'):
        assets['team-width.csv']=team_width.group_rows(study['width'])
        assets['team-width-time.csv']=team_width.sequence_rows()
    if study.get("aerial"):
        assets["football-wide.csv"]=aerial_pack.camera_rows()
    if study.get("satellite"):
        assets["field-sensors.csv"]=aerial_pack.sensor_rows(study["satellite"])
        assets["field-intervals.csv"]=aerial_pack.sensor_time(study["satellite"])
    if study.get("angles"):
        a=study["angles"]
        assets["camera-angles.csv"]=apidis_pack.camera_rows(a)
        assets["camera-times.csv"]=apidis_pack.time_rows(a)
        assets["camera-sets.csv"]=apidis_pack.selection_rows(a)
        assets["camera-shots.csv"]=apidis_pack.shot_rows(a)
    if study.get("depth"):
        d=study["depth"]
        assets["depth.csv"]=depth_pack.metrics_rows(d)
        assets["depth-seconds.csv"]=depth_pack.timeline_rows(d)
        assets["depth-plays.csv"]=depth_pack.diagnostic_rows(d)
    if study.get("rallyRates"):
        assets["rally-rates.csv"]=score_rally_rates.clip_rows()
        assets["swing-rates.csv"]=score_rally_rates.swing_rows()
    if study.get("rallies"):
        assets["rallies.csv"]=score_rally.csv_rows(study["rallies"])
    if study.get("strokes"):
        assets["strokes.csv"]=entries("tennis-strokes",432)
    if study["footballBall"]:
        assets["broadcast-ball.csv"]=pro_csv(study)
    if study["instant"]:
        assets["basketball-ball.csv"]=basketball_csv(study)
    directory.mkdir(exist_ok=True,parents=True)
    if "majors"in study:
        assets["major-game.csv"]=slam_pack.rows_csv()
        assets["major-player.csv"]=slam_pack.stats_csv(study["majors"])
        assets["major-pair.csv"]=slam_pack.pairs_csv()
    if "placements"in study:
        assets["court-population.csv"]=hawk_pack.identities_csv()
        assets["court-geometry.csv"]=hawk_pack.metrics_csv(study["placements"])
        assets["court-match.csv"]=hawk_pack.individual_csv()
        assets["court-repeat.csv"]=hawk_pack.overlap_csv()
    return {name:export_csv(directory/name,rows)for name,rows in assets.items()}


def ready(tag,n):
    return len(list((OUT/tag).glob("*.json")))==n


def prepare(preview=False):
    football=soccer()
    players=player_report(football["matches"])
    variants=[]
    for group in ("metrica-10-all","dfl-10-all","skill-10-observed","skill-10-all"):
        variants.append(compare_variants(football["matches"],group,group.replace("-10-","-5-")))
    football.update(paired=variants,defence=defence())
    data=dict(schema=1,preview=preview,football=football,choices=choices(),plans=plans(),shape=shapes(),
              cases=cases(),players=players,snapshots=snapshots_report(),nba=basketball(),baseball=baseball(),photos=photo_ball(),
              mot={},film={},instant={},footballBall={},tennis=None,strokes=None,missing=[])
    def pending(tag,n,tracks=False):
        if ready(tag,n)and (not tracks or ready("stability/"+tag,n)):
            return False
        if not preview:
            raise ValueError("not yet complete "+tag)
        data["missing"].append(tag)
        return True
    if not any([pending(tag,10)for tag in (acb_pack.TAG,acb_pack.REVIEW,acb_pack.DELAY)]):
        data["acb"]=acb_pack.collect()
    if not any([pending(possession_pack.TAG,1),pending(possession_pack.AUX,32)]):
        data["possessions"]=possession_pack.collect()
    if not pending(assist_pack.TAG,1):
        data["assists"]=assist_pack.collect()
    if not pending(arc_pack.TAG,1):
        data["arcs"]=arc_pack.collect()
    if not any([pending(fixture_pack.TAG+"/wy",1941),pending(fixture_pack.TAG+"/sb",3961),pending(fixture_pack.DIAG,1)]):
        football["wire"]=fixture_pack.collect()
    if not any([pending(source_pass_pack.TAG,100),pending(source_actor.TAG,100)]):
        football["passRef"]=source_pass_pack.add_actors(source_pass_pack.collect())
    if not any([pending(shape_pack.TAG,1), pending(shape_pack.shape_cases.TAG,1), pending(shape_pack.shape_gallery.TAG,20)]):
        football['retained']=shape_pack.collect()
    if not any([pending(moment_pack.TAG,2),pending(moment_pack.archive.TAG,1),pending(moment_pack.quality.TAG,1)]):
        football['moments']=moment_pack.collect()
    need_motion=pending(field_pack.TAG,32)
    need_follow=pending(follow_pack.TAG,32)
    need_shifts=pending(change_pack.TAG,16)
    need_status=pending(state_pack.TAG,16)
    if not need_motion:
        football['replay']=field_pack.collect()
        if not need_shifts:
            change_pack.collect(football['replay'])
            if not need_status:
                state_pack.collect(football['replay'])
        if not need_follow:
            follow_pack.collect(football['replay'])
    if not any([pending(block_pack.TAG,20),pending(block_pack.cups.TAG,2),pending(block_pack.limits.TAG,1)]):
        football['blocks']=block_pack.collect()
    if not any([pending(graph_pack.shirt_pack.TAG,64),pending(graph_pack.facing_pack.TAG,64),pending(graph_pack.TAG,64),pending(graph_pack.checks.OTHER,128),
                pending(graph_pack.axes.TAG,graph_pack.axes.COUNT)]):
        football['graph']=graph_pack.collect()
    if not pending(fifa_pack.TAG,2):
        football['cup']=fifa_pack.collect()
    if not any([pending(k,n)for k,n in (*wall_pack.TAGS,(corner_pack.TAG,2))]) and 'cup'in football:
        football['pieces']=dict(corners=corner_pack.collect(football['cup']),wall=wall_pack.collect())
    if not any([pending(k,n) for k,n in press_pack.TAGS]):
        football['afterPass']=press_pack.collect()
    if not any([pending(k,n) for k,n in clasico_pack.TAGS]):
        football['clasico']=clasico_pack.collect()
    if not any([pending(k,n) for k,n in cover_pack.TAGS]):
        football['cover']=cover_pack.collect()
    if not any([pending(k,n) for k,n in player_pack.TAGS]):
        football['features']=player_pack.collect()
    if not any([pending(k,n) for k,n in pose_pack.TAGS]):
        football['posture']=pose_pack.collect()
    if not any([pending(k,n) for k,n in footpass_pack.TAGS]):
        football['footpass']=footpass_pack.collect()
    if not any([pending(k,n)for k,n in delivery_pack.TAGS]):
        football["delivery"]=delivery_pack.collect()
    if not any([pending(k,n)for k,n in (*restart_pack.TAGS,(corner_outcomes.TAG,1))]):
        football["restarts"]=dict(**restart_pack.collect(),corners=corner_outcomes.collect())
    if not pending(spacing_score.TAG,1):
        data["spacing"]=spacing_score.collect()
        if not pending(spacing_response.TAG,1):
            data["spacing"]["explain"]=spacing_response.collect(data["spacing"])
    if not any([pending(k,n)for k,n in snframe_pack.CHECKS]):
        photo=snframe_pack.sources()
        if not any([pending(k,n)for k,n in snframe_pack.PHOTOS]):
            photo=snframe_pack.collect(photo)
        if not pending(sideline_match.TAG,1):
            photo["reuse"]=sideline_match.collect()
            if not pending(sideline_audit.TAG,1):
                photo["reuse"]["audit"]=sideline_audit.collect()
        data["subjects"]=photo
    restart_modes=[m for m in restart_pack.video.MODES if restart_pack.video.file(m).exists()]
    if len(restart_modes)<len(restart_pack.video.MODES):
        pending(restart_pack.video.TAG,len(restart_pack.video.MODES))
    if restart_modes:
        data["restartVideo"]=restart_pack.film(restart_modes)
    if not pending(offball_pack.TAG,1):
        football['offball']=offball_pack.collect()
    if not pending(role_pack.TAG,1):
        football['roleAudit']=role_pack.collect()
    if not pending(aerial_pack.sensor.TAG,2):
        data["satellite"]=aerial_pack.spatial()
    if not pending(aerial_pack.scored.TAG,126):
        data["aerial"]=aerial_pack.collect()
    if not pending(cell_pack.TAG,38):
        data['cells']=cell_pack.collect()
    if not pending(diamond_pack.TAG,2):
        data['diamond']=diamond_pack.collect()
    if not any([pending(k,1)for k in mound_pack.TAGS]):
        data['mound']=mound_pack.collect()
    if not any([pending(k,n)for k,n in retro_pack.TAGS.items()]):
        data['retro']=retro_pack.collect()
    if not any([pending(k,n)for k,n in league_pack.TAGS.items()]):
        data['league']=league_pack.collect()
    if not pending(battery_pack.TAG,3):
        data['battery']=battery_pack.collect()
    if not pending(remote_pack.TAG,114):
        data["area"]=remote_pack.collect()
    elif preview and ready(remote_pack.TAG,44):
        data["area"]=remote_pack.collect(partial=True)
    if not pending(orb_pack.TAG,44):
        data['orb']=orb_pack.collect()
    if not pending(athlete_pack.TAG,38):
        data['athletes']=athlete_pack.collect()
    if not pending(team_width.TAG,38):
        data['width']=team_width.collect()
        if data.get('cells'):
            team_width.check_common(data['width'],data['cells'])
    if not pending(camera_pack.TAG,1):
        data["markStudy"]=camera_pack.collect(not preview)
        if not data["markStudy"]["complete"]:
            data["missing"].append(camera_pack.TAG+"/remaining")
    if not pending(camera_video_pack.TAG,1):
        data["markVideo"]=camera_video_pack.collect(not preview)
        if "detail" not in data["markVideo"]["modes"]:
            data["missing"].append(camera_video_pack.TAG+"/detail")
    if not pending(gs_pack.control.TAG,gs_pack.N):
        ng=gs_pack.N
        gs_modes=[m for m in gs_pack.app.MODES if not any([pending(tag+"/"+m,ng)for tag in
                                                           (gs_pack.score.TAG,gs_pack.sec.TAG)]) and
                   (OUT/gs_pack.actions.TAG/(m+".json")).is_file()]
        jersey=[m for m in gs_modes if (OUT/gs_pack.numbers.TAG/(m+".json")).is_file()]
        same=not pending(gs_pack.score.TAG+"/paired",ng)
        if len(jersey)!=len(gs_pack.app.MODES):
            if not preview:
                raise ValueError("missing shot or shirt readings")
            data["missing"].append(gs_pack.numbers.TAG)
        data["ground"]=gs_pack.collect(gs_modes,jersey,same and len(gs_modes)==len(gs_pack.app.MODES))
        board_modes=[m for m in gs_modes if not pending(gs_board_pack.audit.TAG+"/"+m,ng)]
        gs_board_pack.attach(data["ground"],board_modes)
        if gs_identity.DATA.exists() and len(jersey)==len(gs_pack.app.MODES):
            gs_identity.attach(data["ground"])
        elif preview:
            data["missing"].append(gs_identity.TAG)
        else:
            raise ValueError("missing identity timing check")
    if not pending(panorama_pack.actions.TAG,panorama_pack.N):
        video=not pending(panorama_pack.score.TAG,panorama_pack.N)
        data["panorama"]=panorama_pack.collect(video)
        if not pending(pan_link_pack.TAG,1):
            data["panorama"]["links"]=pan_link_pack.collect(not preview)
            if not data["panorama"]["links"]["ready"]:
                data["missing"].append(pan_link_pack.TAG+"/screen")
        if not pending(wide_pack.study.TAG,panorama_pack.N) and video:
            data["panorama"]["lab"]=wide_pack.collect()
            wide_pack.verify_grid(data["panorama"],data["panorama"]["lab"])
    modes=[m for m in tac_pack.app.MODES if not pending(tac_pack.TAG+"/"+m,425)]
    if "standard"in modes:
        data["tac"]=tac_pack.collect(modes)
    if modes and not pending(tac_event_pack.TAG,len(modes)):
        data["eventGates"]=tac_event_pack.collect(data["tac"],modes)
    conditions=[k for k in tac_gate_pack.measure.CONDITIONS if not pending(tac_gate_pack.TAG+"/"+k,356)]
    if "solo"in conditions:
        data["gate"]=tac_gate_pack.collect(conditions,data.get("tac"))
    if not any([pending(tac_transfer.TAG+"/"+part,15)for part in tac_transfer.PARTS]):
        data["transfer"]=tac_transfer.collect()
    if not pending(apidis_pack.TAG,14):
        data["angles"]=apidis_pack.collect()
        if not pending(depth_pack.TAG,2):
            data["depth"]=depth_pack.collect()
    if not pending(score_scale.TAG,5):
        data["basketResolution"]=score_scale.collect()
    if not pending(score_close.TAG,2):
        data["basketSize"]=score_close.collect()
    if not any([pending(k,n)for k,n in (*cold_pack.TAGS,(transfer_pack.TAG,12))]):
        football["external"]=transfer_pack.collect()
        football["history"]=cold_pack.collect()
    if not any([pending(k,n)for k,n in endpoint_pack.TAGS]):
        football["ends"]=endpoint_pack.collect()
    if not any([pending(f"{attack_pack.TAG}/{arm}/{kind}",20) for arm in attack_pack.ARMS for kind in attack_pack.TASKS]):
        football["alerts"]=attack_pack.collect()
        football["alertScenes"]=attack_scene.collect()
    if not any([pending(ussf_pack.TAG,2),pending(ussf_pack.TRANSFER,2)]):
        football["ussf"]=ussf_pack.collect()
    if not pending(groningen_pack.TAG,2):
        football["groningen"]=groningen_pack.collect()
    if not pending(pass_pack.TAG,48):
        football["clocks"]=pass_pack.collect()
        if not pending(motion_pack.TAG,48):
            football["motion"]=motion_pack.collect(football["clocks"])
    if not pending(elastic_pack.TAG,7):
        football["retime"]=elastic_pack.collect()
    if not pending(score_style.TAG,20):
        football["styles"]=score_style.combine()
        if not pending(phase_pack.check.TAG,20):
            football["phases"]=phase_pack.combine(football["styles"])
            if not any([pending(f"{counter_pack.TAG}/{arm}",20)for arm in counter_pack.ARMS]):
                football["conditions"]=counter_pack.collect()
                if not any([pending(f"{route_pack.TAG}/{arm}",20)for arm in route_pack.ARMS]):
                    football["routes"]=route_pack.collect()
    if not any([pending(f"{phase_pack.action.TAG}/{k}",20)for k in phase_pack.ACTION_CELLS]):
        football["actions"]=phase_pack.action_set()
        football["actionReview"]=action_scene.collect(football["actions"])
    if not any([pending(f"{score_combinations.TAG}/{key}",1 if key.startswith("metrica") else 20)
                for key in ("metrica-10-all","metrica-5-all","skill-10-all","skill-5-all",
                            "skill-10-observed","skill-5-observed")]):
        football["combinations"]=combo_detail.inspect()
        for key,q in football["combinations"].items():
            group=football["groups"][key]["summary"]
            if (q["pred"],q["all"])!=(group["pred"],group["ref"]):
                raise ValueError("combinations replay changed the pass count")
    if not pending(score_layout.TAG,2):
        football["layouts"]=score_layout.collect()
    for name,tag in MOT.items():
        if not pending(tag,15,True):
            data["mot"][name]=dict(**video_group(entries(tag,15)),continuity=continuity(tag))
    for name,tag in FILM.items():
        n=19 if name=="soccer"else 15
        if not pending(tag,n,True):
            video=footage(tag,n)
            if "audit" not in video or video["audit"]["timing"]["verified"]!=video["samples"]:
                raise ValueError("source frame check")
            data["film"][name]=dict(**video,continuity=continuity(tag))
    for mode,clock in PRO:
        if not pending(f"proball-{mode}-{clock}",10):
            data["footballBall"][mode+"-"+str(clock)]=pro_ball(mode,clock)
    data["specialist"]=None
    if not pending("specialist",10):
        data["specialist"]=score_candidates.aggregate()
        if data["specialist"]["total"]["before"]!=data["footballBall"]["standard-0"]["image"]:
            raise ValueError("specialist denominator mismatch")
        for arm, row in data["specialist"]["serial"].items():
            if row["after"]!=data["footballBall"][arm]["image"]:
                raise ValueError("clock denominator mismatch")
    for mode in ("auto","detail"):
        if not pending("deepsport-"+mode,37):
            data["instant"][mode]=deep(mode)
    if len(data["instant"]) == 2:
        data["instantPairs"] = deep_pairs()
        for name, group in (("before","auto"), ("after","detail")):
            if data["instantPairs"][name] != data["instant"][group]["thresholds"]["12"]:
                raise ValueError("instant comparison mismatch")
    data["broadcast"] = None
    if not any([pending(f"{score_broadcast.TAG}/{mode}", 15) for mode in score_broadcast.GROUPS]):
        data["broadcast"] = score_broadcast.collect()
    if not any([pending(f"{score_controls.TAG}/{cell}",15) for cell in score_controls.ORDER]):
        controls = score_controls.collect()
        for key in score_broadcast.GROUPS:
            a=controls["cells"][key]
            b=data["broadcast"][key]
            if a["counts"]!=b["counts"] or a["stages"]!=b["stages"]["both"]:
                raise ValueError("grid disagrees with baseline")
        data["controls"]=controls
        if not any([pending(f"{decision_trace.TAG}/{cell}",15) for cell in score_controls.ORDER]):
            d=decision_trace.collect()
            for name,q in d["cells"].items():
                c=controls["cells"][name]["counts"]
                if q["summary"]["linked"]!=c["linked"] or q["examined"]["linked"]!=c["predicted"]:
                    raise ValueError("different decision totals")
            for a,b in zip(d["changes"],controls["pairs"],strict=True):
                if (a["left"],a["right"],sum(a["lost"].values()),sum(a["gained"].values()))!=(
                        b["left"],b["right"],b["first"],b["second"]):
                    raise ValueError("different decision pairing")
            data["trace"]=d
    if not any([pending(f"{score_remap.TAG}/{cell}",15) for cell in score_remap.CELLS]):
        data["remap"]=score_remap.collect()
    if not any([pending(f"{align_check.TAG}/{cell}",15) for cell in align_check.CELLS]):
        data["aligned"]=align_check.collect()
        for key,q in data["aligned"].items():
            if q["labels"]!=78 or q["applied"]<data["remap"][key]["updated"]["n"]:
                raise ValueError("calibration comparison sample")
            if data.get("controls"):
                x=data["controls"]["cells"][key]["counts"]
                if any(x[k]!=q["original"][k] for k in ("linked","predicted","unlinked","tight","loose")):
                    raise ValueError("camera replay changed the decisions")
    if not any([pending(f"{trial_score.TAG}/{cell}",15) for cell in score_controls.ORDER]):
        data["trial"]=trial_score.collect()
        if data.get('controls'):
            data['joint']=panel_pair.collect(data['controls'],data['trial'])
    data["rallies"] = None
    if not pending(score_rally.TAG, 15):
        data["rallies"] = score_rally.collect()
        if not pending(score_rally_rates.TAG,15):
            data["rallyRates"]=score_rally_rates.collect()
            for c in data["rallyRates"]["clips"]:
                if sum(q["clip"]==c["clip"]for q in data["rallies"]["rows"])!=len(c["rates"]["15"]["outcomes"]):
                    raise ValueError("different swing populations")
    data["registration"]=None
    if not pending("fieldmarks",5):
        placed = None
        if not pending(score_marks.TAG, 2):
            placed = dict(tag=score_marks.TAG, tests=score_marks.series(25))
        data["registration"] = registration.collect(placed)
        if placed:
            data["registration"]["placed"] = score_marks.collect()
    if not pending(contact_pack.TAG,1):
        data["contact"]=contact_pack.collect()
    if not pending("rv-auto",401):
        data["tennis"]=racket()
    if not pending(tennis_context.TAG,401):
        data["tennisContext"]=tennis_context.collect()
        if not data.get("tennis"):
            raise ValueError("missing ball evaluation")
        for key in ("all", *tennis_context.PARTITIONS):
            base = data["tennis"] if key=="all" else data["tennis"]["split"][key]
            context = data["tennisContext"][key]
            b = context["bins"]
            if (sum(b[k]["tp"] for k in tennis_context.BINS),context["labels"],
                    context["extra"]["hidden"]) != (base["tp"],base["labels"],base["hidden"]):
                raise ValueError("different tennis comparisons")
    if not any([pending(k,n)for k,n in slam_pack.TAGS]):
        data["majors"]=slam_pack.collect()
    if not any([pending(k,n)for k,n in hawk_pack.TAGS]):
        data["placements"]=hawk_pack.collect()
    if not any([pending(tag,1) for tag in ("tracknet-labels","tracknet-align")]):
        data["broadcastTennis"]=tracknet_pack.collect(not pending(tracknet_pack.TAG,1))
    if not pending(codec_score.TAG,1):
        data["codec"]=codec_score.collect()
    if not pending(racket_pack.TAG,1):
        data["tennisOverlap"]=racket_pack.collect()
        if not pending(racket_repeat.HISTORY,1):
            data["tennisOverlap"]["review"]=racket_repeat.collect(not pending(racket_repeat.IMPACT,1))
    if not pending("tennis-strokes",432):
        data["strokes"]=tennis_strokes()
    return data


def assemble(preview=True):
    data=prepare(preview)
    data['inventory']=source_summary.collect()
    data['structure']=tacsim_files.collect()
    directory=PREVIEW if preview else DELIVERY
    files=dataset_files(data,directory/"csv")
    if data.get("spacing"):
        full=data["spacing"]
        data["spacing"]=spacing_score.compact(full)
        if full.get("explain"):
            data["spacing"]["explain"]=full["explain"]
    data["files"]=files
    data["evidence"]=results_check.collect(directory/"csv",data)
    for part in results_check.TOPICS:
        name=f"evidence-{part}.csv"
        files[name]=export_csv(directory/"csv"/name,results_check.rows_for(data["evidence"],part))
    save(directory/"summary.json",data)
    print("complete","preview"if preview else "final",files,"pending",data["missing"],flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--preview",action="store_true",help="scratch directory only, never publish partial results")
    assemble(cli.parse_args().preview)
