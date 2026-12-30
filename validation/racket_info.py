"""Check provider split and metadata against the exact subset outside development."""
from common import RAW, load
from fetch import OLD_RACKET

BASE = RAW / "racket-splits"
TEST = [1, 10, 11, 12, 13, 103, 104, 108, 109, 110, 113, 116, 122, 123, 124, 126, 128, 129, 132, 134, 136, 137]


def metadata():
    source = load(BASE / "dataset_info.json")
    rows = {q["clip_uid"]: q for q in source["clips"] if q["sport"] == "tennis"}
    result = {}
    for name in ("train", "val", "test"):
        group = [rows[k] for k in source["splits"][name] if k in rows]
        if (sorted([[q["match_id"], q["round_id"]] for q in group]) != sorted(load(BASE / (name + ".json")))
                or any(q["round_id"] != "000" for q in group)):
            raise ValueError("inconsistent tennis split")
        for q in group:
            cid = int(q["match_id"].removeprefix("match"))
            if (cid in result or q["width"] != 1920 or q["height"] != 1080
                    or q["video_file_path"] != f"tennis/videos/match{cid}_000.mp4"):
                raise ValueError("inconsistent clip")
            result[cid] = dict(split=name, n=q["frame_number"], fps=q["fps"], prior=cid in OLD_RACKET)
    new = {i: q for i, q in result.items() if not q["prior"]}
    if (set(result) != set(range(1, 432)) or sorted(i for i, q in new.items() if q["split"] == "test") != TEST
            or len(new) != 401 or sum(q["split"] == "train" for q in new.values()) != 350):
        raise ValueError("unexpected split counts")
    return new

