"""Verify references after extracting the portable package outside the worktree."""

import posixpath
import re
from zipfile import ZipFile

import pytest

import package

WATCH_MODULES = {
    "soccer-vision/src/football/endview.py",
    "soccer-vision/web/finish.mjs",
    "web/court-result.mjs",
    "web/watch-plays.mjs",
    "web/court-poses.mjs",
    "web/court-tennis-display.mjs",
    "baseball-vision/broadcast/engine/wide-mound.mjs",
    "baseball-vision/broadcast/public/mound-motion.mjs",
    "baseball-vision/broadcast/public/park-pose.mjs",
    "baseball-vision/broadcast/public/park-uniform.mjs",
}


@pytest.mark.parametrize("missing", sorted(WATCH_MODULES))
def test_missing_watch_module_blocks_build(tmp_path, monkeypatch, missing):
    entries = dict(package.members())
    del entries[missing]
    monkeypatch.setattr(package, "members", lambda: entries.items())
    dest = tmp_path / "watch.zip"
    with pytest.raises(SystemExit, match=re.escape(missing)):
        package.build(dest)
    assert not dest.exists()


def test_watch_in_portable_folder(tmp_path):
    dest = tmp_path / "watch.zip"
    package.build(dest)
    expected = WATCH_MODULES | {
        "web/sport-motion.mjs", "web/sport-credits.mjs", "tools/convert_sport_motion.py",
        "web/sport-soccer.mjs", "web/sport-baseball.mjs", "web/sport-basketball.mjs", "web/sport-tennis.mjs",
        "tools/watch-book.mjs", "tools/watch-book-ui.mjs", "tools/watch-book.css", "tools/watch-book.html", "tools/watch-audit.mjs",
        "speech_assets.py", "tools/voice_example.py", "web/watch-voice.mjs", "web/voice-track.mjs",
        "web/voice-input.mjs", "web/voice-worker.mjs", "web/voice-tap.mjs", "web/voice-engine.mjs", "web/voice-pcm.mjs",
        "web/court-scenes.mjs", "web/court-traces.json",
        "validation/watch_hoops.mjs", "validation/watch_tennis.mjs", "validation/watch_choices.mjs",
        "WATCH.md", "web/watch.mjs", "web/watch-choice.mjs", "web/watch-repeat.mjs", "web/watch-map.mjs", "web/watch-mini.mjs", "web/watch-layout.mjs", "web/watch-motion.mjs", "web/watch-notes.mjs", "web/watch-response.mjs", "web/watch-capture.mjs", "web/watch.css", "web/court-watch.mjs",
        "baseball-vision/broadcast/watch-fixtures.mjs",
        "baseball-vision/broadcast/public/diamond-watch.mjs",
        "baseball-vision/broadcast/public/watch-pitches.mjs",
        "baseball-vision/broadcast/public/watch-examples.mjs",
        "soccer-vision/src/football/broadcast_wipe.py",
        "soccer-vision/web/commentary.mjs",
        "soccer-vision/web/real.mjs",
        "soccer-vision/web/ball-route.mjs",
        "soccer-vision/web/set-piece.mjs",
        "soccer-vision/web/spacing.mjs",
        "soccer-vision/web/screen-play.mjs",
        "soccer-vision/web/goal-replay.mjs",
        "soccer-vision/web/channel-run.mjs",
    }
    with ZipFile(dest) as z:
        def read(path):
            return z.read(f"{package.TOP}/{path}").decode("utf8")

        for path, context in (
            ("soccer-vision/web/app.mjs", "soccer-vision/web"),
            ("soccer-vision/tools/bundle.mjs", "soccer-vision/web"),
            ("baseball-vision/broadcast/public/app.mjs", "baseball-vision/broadcast/public"),
            ("baseball-vision/broadcast/bundle.mjs", "baseball-vision/broadcast"),
        ):
            href = re.search(r"""['"](\.\./[^'"]*watch\.(?:mjs|css))['"]""", read(path))
            assert href, path
            target = posixpath.normpath(posixpath.join(context, href[1]))
            assert target in expected and read(target)
        guide = read("README.md")
        for path in (
            "baseball-vision/broadcast/README.md",
            "soccer-vision/README.md",
            "soccer-vision/TACTICS.md",
        ):
            assert f"]({path}" in guide and read(path)
        shared = set()
        for entry in z.namelist():
            if not entry.endswith(".mjs"):
                continue
            for uri in re.findall(rb"""['"](\.\./[^'"]*/web/watch[^'"]*\.mjs)['"]""", z.read(entry)):
                module = posixpath.normpath(posixpath.join(posixpath.dirname(entry), uri.decode()))
                assert module in z.namelist(), (entry, module)
                shared.add(posixpath.basename(module))
        assert {"watch.mjs", "watch-choice.mjs", "watch-map.mjs", "watch-motion.mjs"} <= shared
        assert expected <= package.REQUIRED
        assert all(read(path) for path in expected)

def test_optional_spectator_files_are_explicit(tmp_path, monkeypatch):
    root = tmp_path / "source"
    reports = root / "reports"
    reports.mkdir(parents=True)
    (reports / "private.mp4").write_bytes(b"test")
    expected = {
        "validation/README.md",
        "validation/PLAYBACK_STATE.md",
        "validation/PHASES.md",
        "validation/GAMESTATE.md",
        "validation/ACB.md",
        "validation/TRACKNET_INPUT.md",
        "validation/RACKET_REVIEW.md",
        "validation/DIAMOND_MOTION.md",
        "validation/TACDEC.md",
        "WATCH_RESULTS.md", "validation/WATCH_METHOD.md", "validation/WATCH_REPLAY.md",
        "reports/Watch-Validation.json", "reports/MightySports-Watch.html", "reports/Watch-Replay.html",
    }
    for name in expected:
        dest = root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(name)
    entries = dict(package.members())
    monkeypatch.setattr(package, "members", lambda: entries.items())
    monkeypatch.setattr(package, "HERE", root)
    output = tmp_path / "watch.zip"
    package.build(output, with_watch=True)
    with ZipFile(output) as archive:
        names = {name.removeprefix(package.TOP + "/") for name in archive.namelist()}
        assert names.difference(entries) == expected | {"SHA256.json"}
        assert "reports/private.mp4" not in names


def test_spectator_extras_do_not_follow_links(tmp_path):
    (tmp_path / "reports").mkdir()
    (tmp_path / "validation").mkdir()
    for name in package.WATCH_EXTRAS:
        path = tmp_path / name
        if path.name == "Watch-Validation.json":
            path.symlink_to(tmp_path / "WATCH_RESULTS.md")
        else:
            path.write_text("test")
    with pytest.raises(ValueError, match="Watch-Validation"):
        package.watch_extras(tmp_path)


def test_packaged_code_does_not_embed_a_developers_home(tmp_path):
    archive = tmp_path / "sports.zip"
    package.build(archive)
    with ZipFile(archive) as built:
        assert "MightySports/baseball-vision/scripts/ball/extract.py" in built.namelist()
        for name in built.namelist():
            if name.endswith((".py", ".mjs", ".html", ".css")):
                content = built.read(name)
                assert not re.search(rb"/(?:Users|home)/[^/\s]+/|/var/fold[e]rs/", content), name
