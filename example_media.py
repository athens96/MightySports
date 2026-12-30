"""Report optional sample availability without exposing the local filesystem."""

from pathlib import Path

from paths import BASEBALL, HERE, SOCCER

# Keys are internal identifiers shared by the four views. Never derive markup
# from a path supplied by a user or from the contents of a local directory.
CLIPS = {
    "demo": SOCCER / "web/demo.mp4",
    "kick": SOCCER / "web/kick.mp4",
    "example": BASEBALL / "public/sample.mp4",
    **{
        key: BASEBALL / f"public/{key}.mp4"
        for key in ("batting", "pitching", "practice")
    },
    **{
        key: HERE / f"web/court-{key}.mp4" for key in ("teamtrack", "overview", "davis")
    },
}


def page(path: Path) -> bytes:
    missing = [
        key
        for key, movie in CLIPS.items()
        if movie.is_symlink() or not movie.is_file() or not movie.stat().st_size
    ]
    body = path.read_bytes()
    if missing:
        attr = 'data-missing-clips="' + " ".join(missing) + '" '
        return body.replace(b"<html ", b"<html " + attr.encode("ascii"), 1)
    return body
