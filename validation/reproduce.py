"""Small entry point for selecting and rerunning the independent real-data studies.

Each command runs in its own interpreter. The default prints the dependency list.
Downloading inputs and re-running the models are separate operations.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
MANIFEST = HERE.parent / "reports/real-validation/inputs.json.gz"


@dataclass(frozen=True)
class Study:
    inputs: str
    commands: tuple[str, ...]
    needs: str = ""


RATES = "--rates 10 5 25"
STUDIES = {
    "sample": Study("metrica3", ("feeds.py M3", f"playback.py M3 {RATES}", f"score_coordinates.py M3 {RATES}")),
    "football": Study("metrica3 idsse skill sportec", (
        "feeds.py", f"playback.py {RATES}", f"score_coordinates.py {RATES}",
        "sensitivity.py", "clock_alignment.py", "dfl_retime.py", "shapes.py", "score_shapes.py",
        "options.py", "score_options.py", "risk.py", "live_plan.py", "score_plans.py",
        "defence.py", "style_clock.py", "score_style.py", "phase_overlap.py",
        "combinations.py", "score_combinations.py", "action_trace.py", "action_score.py",
    )),
    "clocks": Study("", (
        "pass_grid.py", "score_pass_grid.py", "pass_pack.py", "pass_motion.py", "score_motion.py", "motion_pack.py",
    ), "football"),
    "usa": Study("ussf", ("ussf_table.py","ussf_quality.py","ussf_desk.py","ussf_score.py","ussf_outcomes.py","ussf_pack.py")),
    "endpoints": Study("metrica12 reread", ("metrica12.py","endpoint_score.py","range_replay.py",
                       "range_score.py","range_followup.py","endpoint_pack.py"), "clocks"),
    "external": Study("", ("transfer_training.py","transfer_echo.py","transfer_signals.py",
              "transfer_signals.py --repeat","transfer_score.py","transfer_pack.py","cold_features.py",
              "cold_model.py","cold_score.py","cold_bridge.py","cold_pack.py"),"alerts endpoints usa"),
    "alerts": Study("", ("attack_features.py","attack_models.py","attack_models.py --repeat --fold 1 --fold 18","attack_alerts.py","attack_score.py","attack_pack.py"), "conditions"),
    "evidence": Study("", ("route_trace.py", "route_score.py", "route_pack.py"), "conditions"),
    "offball": Study("", ("offball_replay.py", "offball_score.py", "offball_inputs.py", "offball_adjust.py",
                              "offball_pack.py"), "conditions"),
    "conditions": Study("", ("counter_board.py","counter_score.py","counter_pack.py"), "clocks"),
    "scores": Study("wyscout fd openfootball mart fjel stats-doc stats360 stats-more stats-lists", (
        "fixture_profile.py","fixture_run.py","score_fixture.py","fixture_diag.py","fixture_pack.py",
    )),
    "receivers": Study("", ("successor.py","successor_audit.py"), "scores"),
    "clasico": Study("euro19 stats-doc stats-more stats-lists", (
        "clasico_replay.py","clasico_score.py","clasico_clock.py","clasico_align.py","clasico_losses.py")),
    "cover": Study("euro19", ("cover_replay.py","euro_replay.py","cover_fit.py","cover_score.py"),"football"),
    "player-review": Study("skextra", ("player_half.py","player_table.py","player_score.py","player_bias.py"),"football"),
    "body-direction": Study("posture", ("posture_data.py","pose_alignment.py","pose_pass.py","pose_score.py",
        "pose_review.py","pose_stream.py"),"player-review"),
    "footpass": Study("footpass", ("footpass_clock.py","footpass_score.py","footpass_gap.py","footpass_pack.py"),"receivers"),
    "pass-sources": Study("", ("source_pass.py","source_actor.py","source_pass_pack.py"), "scores"),
    "cup": Study("fifa", ("fifa_extract.py","fifa_reference.py","fifa_frames.py","fifa_events.py",
                          "fifa_models.py","fifa_score.py"), "snapshots scores"),
    "responses": Study("samba", ("graph_tables.py","graph_clock.py","graph_match.py","graph_extra.py",
                      "graph_geometry.py","graph_checks.py","facing.py","shirt_sides.py","axis_checks.py","axis_pack.py","graph_pack.py"),"cup"),
    "corners": Study("", ("corner_extract.py","corner_tables.py","corner_events.py","corner_score.py","corner_pack.py"),"cup"),
    "wall": Study("", ("wall.py","wall_stream.py","wall_pack.py"),"responses playback"),
    "corner-review": Study("", ("corner_samples.py","corner_models.py","corner_report.py","corner_outcomes.py"), "corners wall"),
    "delivery": Study("", ("distribution_input.py","distribution_index.py","distribution_match.py",
             "distribution_totals.py","delivery_board.py","delivery_truth.py","delivery_score.py",
             "delivery_inputs.py","delivery_tuning.py","delivery_provider.py","delivery_span.py","delivery_gaps.py",
             "delivery_curve.py","delivery_recheck.py","delivery_display.py","delivery_receiver.py",
             "delivery_receiver_score.py","delivery_pack.py"),"cup endpoints evidence"),
    "restarts": Study("", ("restart_clock.py","restart_compare.py","restart_taker.py","restart_live.py"), "wall endpoints"),
    "restart-film": Study("", ("restart_video.py","restart_pack.py"),"restarts pitch-video"),
    "playback": Study("", ("field_play.py","field_clock.py","field_score.py","field_pack.py",
                       "field_changes.py","change_pack.py","pitch_status.py","display_state.py","state_pack.py",
                       "clock_follow.py","follow_pack.py"),"football"),
    "blocks": Study("", ("block_inputs.py","block_learning.py","block_learning.py --repeat 1 --repeat 18",
                "block_transfer.py","block_limits.py","block_score.py","block_pack.py"), "cup alerts"),
    "pressure": Study("", ("press_windows.py","press_pairs.py","press_audit.py","press_zones.py","press_pack.py"),"snapshots"),
    "snapshots": Study("stats-doc stats360", ("snapshot_audit.py", "snapshot_safe.py")),
    "retention": Study("", ("shape_history.py", "shape_forest.py", "shape_counts.py", "shape_cases.py", "shape_gallery.py"), "formation"),
    "formation": Study("", ("layout.py", "layout_limits.py", "score_layout.py"), "football snapshots"),
    "groningen": Study("groningen", ("groningen.py","groningen_replay.py","groningen_roles.py","score_groningen.py")),
    "moments": Study("archive360 stats-more", ("moment_source.py","moment_model.py","moment_alarm.py","moment_crosscheck.py","moment_score.py","moment_archive.py","moment_quality.py"), "formation"),
    "roles": Study("roledata", ("role_frame.py", "role_score.py")),
    "wide-data": Study("panorama pitchwide", ("panorama_media.py","panorama_bas.py","panorama_pixels.py")),
    "panorama": Study("", ("panorama_run.py","panorama_score.py","panorama_pack.py"),"wide-data"),
    "wide-tracks": Study("", ("wide_tiles.py --split validation","wide_score.py --tune",
                  "wide_tiles.py --split train --split test","wide_score.py","wide_pack.py"),"panorama"),
    "links": Study("panlinks", ("pan_links.py","pan_link_pack.py"),"wide-tracks"),
    "marks": Study("calmarks pnl pnl-layout", (
        "camera_inventory.py", "camera_apps.py valid train", "camera_reconcile.py",
        "camera_resize.py select train valid test score", "pitch_parity.py",
        "camera_predict.py train valid test wc ts", "camera_candidates.py train valid test wc ts",
        "camera_risk.py learn tune", "camera_check.py train valid test wc ts", "camera_pack.py",
    ), "field"),
    "pitch-video": Study("", (
        "camera_predict.py film-train film-valid film-test",
        "camera_candidates.py film-train film-valid film-test", "camera_video.py", "camera_video_pack.py",
    ), "marks ground"),
    "subjects": Study("snframes snclock", ("snframe_index.py","snframe_clock.py","snframe_run.py","snframe_run.py --compare","snframe_score.py"),
                          "marks ground-data"),
    "spacing": Study("", ("spacing_input.py","spacing_score.py","spacing_response.py"), "pitch-video"),
    "sideline": Study("", ("sideline_images.py","sideline_match.py","sideline_audit.py"), "subjects"),
    "wall-photo": Study("", ("wall_views.py train valid test film-test film-valid film-train",
                      "wall_fit.py","wall_compare.py","wall_transfer.py","snframe_pack.py"),"subjects pitch-video restart-film"),
    "ground-data": Study("gamestate broadcastmot", ("gs_reference.py","gs_overlap.py","gs_quality.py","gs_control.py","gs_board.py --stage labels")),
    "ground": Study("", ("gs_run.py","gs_score.py","gs_seconds.py","gs_shots.py","gs_shirts.py",
                         "gs_readings.py","gs_identity.py","gs_pack.py","gs_board.py --stage video","gs_board_score.py","gs_board_pack.py"),"ground-data"),
    "source-check": Study("tacsim", ("tacsim_files.py",)),
    "replays": Study("tacdec", (
        "tac_source.py", "tac_pixels.py", "tac_run.py", "tac_score.py", "tac_pack.py",
    )),
    "filter": Study("", (
        "tac_cues.py", "tac_fit.py --part fit tune", "tac_cue_score.py --part tune",
        "tac_fit.py --part test", "tac_cue_score.py --part test", "tac_gate_pack.py", "tac_event.py",
    ), "replays"),
    "transfer": Study("", ("tac_transfer.py",), "filter broadcast trial"),
    "apidis": Study("apidis apraw1 apraw2 apindex", (
        "apidis_reference.py", "apidis_clock.py", "apidis_run.py", "apidis_score.py", "apidis_pack.py", "apidis_depth.py",
    )),
    "acb": Study("acb", ("acb_source.py", "acb.py", "score_acb.py", "acb_trace.py", "screen_review.py", "acb_delay.py")),
    "possessions": Study("probooks ballpos nba-shots", (
        "probook_source.py","probook_box.py","probook_ledger.py",
        "possession_labels.py","possession_match.py","possession_shuffle.py",
        "possession_score.py","possession_pack.py")),
    "assists": Study("nba-plays nba-shots", (
        "assist_tracks.py","assist_refs.py","assist_parity.py","assist_play.py",
        "assist_score.py","assist_pack.py"),"nba"),
    "arcs": Study("", ("arc_data.py learn","arc_data.py tune","arc_model.py learn","arc_model.py tune",
        "arc_tune.py","arc_data.py check","arc_model.py check","arc_score.py","arc_pass.py","arc_pack.py"),"assists"),
    "nba": Study("cuts sportvu", ("nba_source.py", "nba.py", "score_nba.py")),
    "throws": Study("pitchmotion", ("diamond_flight.py","diamond_results.py","diamond_poses.py","diamond_order.py")),
    "season-check": Study("retrobook", ("retro_replay.py","retro_tampa.py","retro_credit.py","retro_moments.py"),"throws"),
    "extra-seasons": Study("retroextra", ("retro_holdout.py","retro_force.py"),"season-check"),
    "league-clips": Study("mlbyt", ("league_link.py","league_clock.py","league_film.py","league_burst.py","league_repair.py"),"season-check"),
    "battery": Study("battery", ("battery_run.py","score_battery.py","battery_pack.py")),
    "diamond": Study("baseballcv", ("diamond_data.py","diamond_features.py","diamond_cut.py",
        "diamond_train.py","diamond_transfer.py","score_diamond.py","diamond_pack.py"),"battery"),
    "pitch": Study("basepitch", ("baseball.py",)),
    "kbo": Study("kbo scorebook yearbook", (
        "kbo.py", "kbo_lines.py", "score_kbo_lines.py", "kbo_rule_check.py",
    )),
    "teamtrack": Study("teambench teamcsv", (
        "video.py soccer --mode standard", "score_video.py soccer --mode standard",
        "video.py basketball --mode auto", "score_video.py basketball --mode auto",
        "video.py basketball --mode auto --anchors", "score_video.py basketball --mode auto-anchors",
        "video.py basketball --mode detail --anchors", "score_video.py basketball --mode detail-anchors",
        "video.py basketball --mode detail", "score_video.py basketball --mode detail", "view_check.py",
    )),
    "aerial": Study("soccertrack", ("aerial_reference.py", "aerial_sensor.py", "aerial_run.py", "score_aerial.py"), "teamtrack"),
    "cells": Study("", ("aerial_cells.py","score_cells.py","cell_pack.py"), "aerial teams"),
    "remote": Study("", ("athlete_video.py --part tune","athlete_track.py --part tune","remote_read.py",
        "remote_compute.py","score_remote.py","remote_pack.py"), "orb athletes"),
    "orb": Study("", ("orb_samples.py --part learn tune","orb_train.py --part fit tune",
        "orb_samples.py --part val test","orb_train.py --part val test","score_orb.py","orb_pack.py"), "aerial"),
    "athletes": Study("", ("athlete_video.py --part val test", "athlete_track.py", "score_athlete.py", "athlete_pack.py"), "teams"),
    "teams": Study("", ("aerial_samples.py --parts learn tune", "aerial_train.py --part train",
        "aerial_samples.py --parts val test", "aerial_train.py --part evaluate", "score_training.py",
        "camera_team.py", "score_teams.py", "team_width.py"), "aerial"),
    "sportsmot": Study("sportsRoot", ("mot.py", "score_mot.py")),
    "stability": Study("", ("stability.py",), "teamtrack sportsmot"),
    "broadcast": Study("", (
        "mot_detail.py", "score_broadcast.py", "broadcast_controls.py", "score_controls.py",
        "decision_trace.py", "remap.py", "score_remap.py", "align_check.py",
    ), "sportsmot"),
    "trial": Study("sportsRoot sportsTrain", ("trial_infer.py", "trial_check.py", "trial_score.py")),
    "phone": Study("boxball", ("soccer_stills.py",)),
    "ball": Study("proball", ("proball.py", "score_proball.py", "candidates.py", "score_candidates.py")),
    "field": Study("fieldmarks", (
        "field.py wc ts sequences sn", "score_field.py wc ts sequences sn",
        "mark_transfer.py", "score_marks.py",
    )),
    "resolution": Study("ebi", ("basket_scale.py","size_gate.py","score_scale.py"), "size"),
    "size": Study("h3", ("basket_close.py", "score_close.py"), "basketball"),
    "basketball": Study("deep", ("deep.py reference", "deep.py auto", "deep.py detail")),
    "majors": Study("matchcharts hawkeye slam parisdraw", ("slam_index.py","slam_score.py","slam_review.py","slam_pack.py")),
    "placements": Study("", ("hawk_trace.py","hawk_symbols.py","hawk_compare.py","hawk_overlap.py","hawk_pack.py"), "majors"),
    "contacts": Study("paris25 rallybench", ("tennis_contact.py","contact_pack.py")),
    "codec": Study("", ("racket_codec.py","codec_score.py"), "racket"),
    "replicas": Study("", ("racket_repeat.py match","racket_repeat.py impact"), "overlap racket tracknet"),
    "overlap": Study("rvexcluded rack racket-splits tracknet", ("racket_views.py", "racket_pairs.py", "racket_pack.py")),
    "tracknet": Study("tracknet ace-rallies ace-shots ace-serves", (
        "tracknet_labels.py", "tracknet_align.py", "tracknet_replay.py",
        "tracknet_arcs.py", "tracknet_score.py", "tracknet_pack.py"), "contacts"),
    "strokes": Study("oslCl", ("strokes.py",)),
    "racket": Study("rack racket-splits racket-frames", ("tennis.py", "tennis_context.py")),
    "speeds": Study("", ("rally_rates.py", "score_rally_rates.py"), "rallies"),
    "rallies": Study("rack racket-splits", ("rally.py", "score_rally.py")),
}


def resolve(requested):
    """Keep first-use order so that original TeamTrack ZIP references can use the video index."""
    result = []
    def add(name):
        if name in result:
            return
        for parent in STUDIES[name].needs.split():
            add(parent)
        result.append(name)
    for name in requested:
        if name == "all":
            for key in STUDIES:
                if key != "sample":
                    add(key)
        else:
            add(name)
    if "football" in result and "sample" in result:
        result.remove("sample")
    return result


def groups(selected):
    return list(dict.fromkeys(k for s in selected for k in STUDIES[s].inputs.split()))


def run(command, **extra):
    print(">", command, flush=True)
    parts = command.split()
    if parts[0].endswith(".py"):
        parts.insert(0, sys.executable)
    subprocess.run(parts, env={**os.environ, **extra}, cwd=HERE, check=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=("plan","restore","verify","run","report"), nargs="?", default="plan")
    cli.add_argument("studies", nargs="*", help="study keys or all, see plan for names")
    cli.add_argument("--workers", type=int, choices=range(1,5), default=2)
    cli.add_argument("--manifest", type=Path, default=MANIFEST)
    cli.add_argument("--device",choices=("auto","cpu","mps"),default="auto",
                     help="device for extra pitch calibration experiments only")
    args = cli.parse_args()
    unknown = set(args.studies) - set(STUDIES) - {"all"}
    if unknown:
        cli.error("unknown study: " + ", ".join(sorted(unknown)))
    if args.action == "report" and args.studies:
        cli.error("report requires all studies and takes no selection")
    if not args.studies and args.action in ("run", "restore"):
        cli.error("select a study or explicitly specify all")
    selected = resolve(args.studies or ("all",))
    if args.action == "plan" and not args.studies:
        selected.insert(0, "sample")
    if args.action == "plan":
        if selected==["clasico"]:
            print("Two fixtures only: 10 required files from the groups below")
        for k in selected:
            q = STUDIES[k]
            print(k.ljust(13), "inputs", q.inputs or "-", "| requires", q.needs or "-")
        return
    if not os.environ.get("LAB"):
        cli.error("set LAB to a directory dedicated to these studies")
    os.environ["LAB"] = str(Path(os.environ["LAB"]).expanduser().resolve())
    for k in ("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS"):
        os.environ[k] = "1"
    os.environ["PYTHONUNBUFFERED"] = "1"
    from verify_sources import restore_many, verify_local
    if selected==["clasico"]:
        from verify_sources import clasico_inputs
        clasico_inputs(args.manifest,args.action=="restore",args.workers)
        if args.action=="restore":
            return
    else:
        if args.action=="restore":
            restore_many(groups(selected), args.manifest, args.workers)
            return
        verify_local(groups(selected),args.manifest,write_lists=args.action=="run")
    if args.action == "report":
        run("study.py")
        run("results_check.py")
        run("render.py")
        run("render.py --coordinates")
        run("node --test report.test.mjs", SV_PREVIEW="0", SV_COORDINATES="0")
        run("node --test report.test.mjs", SV_PREVIEW="0", SV_COORDINATES="1")
    elif args.action == "run":
        device=args.device
        if "marks" in selected and device=="auto":
            import torch
            device="mps" if torch.backends.mps.is_available() else "cpu"
        use_device={"pitch_parity.py","camera_predict.py","camera_candidates.py","camera_risk.py",
                    "camera_check.py","camera_pack.py","camera_video.py","camera_video_pack.py","spacing_input.py"}
        for key in selected:
            print("---", key, flush=True)
            for cmd in STUDIES[key].commands:
                if cmd.split()[0] in use_device:
                    cmd+=" --device "+device
                run(cmd)


if __name__ == "__main__":
    main()

