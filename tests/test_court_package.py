"""A portable workspace must include the paths required by each tactical view."""

from pathlib import PurePosixPath

import package


def test_coaching_modules_are_mandatory_and_user_media_excluded():
    entries = dict(package.members())
    required = {
        "COURTS.md",
        "VALIDATION.md",
        "soccer-vision/TACTICS.md",
        "soccer-vision/PROGRESSION.md",
        "courts/small-ball-v1.json",
        "courts/hoop-v1.onnx",
        "courts/autocourt.py",
        "soccer-vision/src/football/possession.py",
        "soccer-vision/src/football/air.py",
        "soccer-vision/tools/coordinate_match.py",
        "soccer-vision/tools/report.mjs",
        "web/hoops.svg",
        "web/racket.svg",
        "tools/court-report.mjs",
        "tools/check-motion.mjs",
        "tools/court_training/README.md",
        *(
            f"tools/court_training/{module}.py"
            for module in (
                "racket_data",
                "racket_train",
                "racket_mine",
                "racket_check",
                "basket_data",
                "basket_train",
                "basket_mine",
            )
        ),
        "tools/court_audit.py",
        "tools/racket_audit.py",
        "tools/train_small_ball.py",
        *(
            f"web/{p.name}"
            for p in (package.HERE / "web").glob("court*")
            if p.is_file() and p.suffix != ".mp4"
        ),
        *(f"courts/{p.name}" for p in (package.HERE / "courts").glob("*.py")),
        *(
            f"soccer-vision/web/{p}.mjs"
            for p in (
                "progression",
                "progression-view",
                "control-review",
                "orientation",
                "runs",
                "runs-view",
                "transitions",
                "transition-view",
                "transition-demo",
                "strategy-report",
            )
        ),
    }
    assert required <= package.REQUIRED
    assert package.REQUIRED <= entries.keys()
    for name, source in entries.items():
        path = PurePosixPath(name)
        assert path.suffix.lower() not in {".mp4", ".webm", ".mov", ".m4v", ".mkv"}
        assert not path.is_absolute() and not source.is_symlink()
        assert set(path.parts).isdisjoint(
            {"..", ".venv", "models", "data", "reports", "node_modules"}
        )
        if path.suffix in {".onnx", ".bin"}:
            assert name in package.MEDIA
