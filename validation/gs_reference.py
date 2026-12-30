"""Prepare independent per-tick comparison data and verify original SoccerNet images."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import math
import time

import numpy as np

from common import CACHE, HERE, guard, load, save
import gs_source as src

TAG = "gamestate-labels"
CATEGORIES = ("-", "player", "goalkeeper", "referee", "ball", "pitch", "camera", "other")


def version():
    return guard(TAG, [HERE/f for f in ("GAMESTATE.md", "gs_reference.py", "gs_source.py")])


def path(key):
    return CACHE/TAG/(key+".json")


def location(raw):
    if not raw:
        return None
    x,y=raw.get("x_bottom_middle"),raw.get("y_bottom_middle")
    if x is None or y is None:
        return None
    if not (math.isfinite(x) and math.isfinite(y)):
        raise ValueError("nonfinite projection")
    return [x + 52.5, y + 34.]


def on_pitch(xy):
    return xy is not None and 0 <= xy[0] <= 105 and 0 <= xy[1] <= 68


def athlete(q):
    label=q["category_id"]
    attrs=q["attributes"]
    role=attrs["role"]
    if CATEGORIES[label]!=role:
        raise ValueError("unexpected role")
    team=attrs.get("team")
    if label in (1,2) and team not in ("left","right"):
        raise ValueError("unknown athlete team")
    p=q["bbox_image"]
    rect=[p[x] for x in ("x","y","w","h")]
    x,y,w,h=rect
    if not (0<=x<x+w<=1920 and 0<=y<y+h<=1080):
        raise ValueError(("invalid rectangle",rect))
    if not (math.isclose(x+.5*w,p["x_center"],abs_tol=.001) and math.isclose(y+.5*h,p["y_center"],abs_tol=.001)):
        raise ValueError("box centre mismatch")
    return dict(id=q["track_id"],box=rect,side=team,role=role,jersey=attrs.get("jersey"),
                point=location(q.get("bbox_pitch")),raw=location(q.get("bbox_pitch_raw")))


def parse(d,key):
    info=d["info"]
    if (info["name"]!=key or int(info["frame_rate"])!=src.FPS or int(info["seq_length"])!=src.N
            or len(d["images"])!=src.N or info["im_dir"]!="img1" or info["im_ext"]!=".jpg"):
        raise ValueError("different GSR clock")
    if any(c["name"]!=CATEGORIES[c["id"]] for c in d["categories"]):
        raise ValueError("different label vocabulary")
    actors={}
    frames={}
    rows=[]
    figures=Counter()
    ids=set()
    for i,p in enumerate(d["images"]):
        name=p["image_id"]
        if (name in frames or p["file_name"]!=f"{i+1:06d}.jpg"
                or not p["is_labeled"] or not p["has_labeled_person"]
                or (p["width"],p["height"])!=(1920,1080) or p["ignore_regions_x"] or p["ignore_regions_y"]):
            raise ValueError(("unscorable frame",key,p))
        t=dict(camera=bool(p["has_labeled_camera"]), objects=[], pitch=bool(p["has_labeled_pitch"]))
        frames[name]=t
        rows.append(t)
    for r in d["annotations"]:
        if r["id"] in ids:
            raise ValueError("duplicate annotation identity")
        ids.add(r["id"])
        unit=frames[r["image_id"]]
        if r["supercategory"]=="object":
            a=athlete(r)
            if any(o["id"]==a["id"]for o in unit["objects"]):
                raise ValueError("repeated track")
            ident=(a["side"],a["role"],a["jersey"])
            if actors.setdefault(a["id"],ident)!=ident:
                raise ValueError("identity changed")
            unit["objects"].append(a)
            figures[a["role"]]+=1
        elif r["supercategory"] not in ("pitch","camera"):
            raise ValueError("unknown annotation kind")
    balls=Counter()
    for frame in rows:
        players=[q for q in frame["objects"] if q["role"] in ("player","goalkeeper")]
        figures["athletes"]+=len(players)
        figures["roleKnown"]+=sum(p["jersey"] is not None for p in players)
        figures["visiblePitch"]+=int(frame["pitch"])
        figures["hasCamera"]+=int(frame["camera"])
        figures["map"]+=sum(p["point"] is not None for p in players)
        figures["inside"]+=sum(on_pitch(p["point"]) for p in players)
        figures["cameraInside"]+=sum(frame["camera"] and on_pitch(p["point"]) for p in players)
        balls[sum(q["role"]=="ball" for q in frame["objects"])]+=1
    figures.update(ballSingle=balls[1],ballNone=balls[0],ballMultiple=src.N-balls[1]-balls[0],
                   athleteTracks=sum(role in ("player", "goalkeeper") for side,role,num in actors.values()),
                   jerseyTracks=sum(role in ("player","goalkeeper") and num is not None for side,role,num in actors.values()))
    return dict(meta=info, rows=rows, counts=dict(figures))



def record(z,key,digest,split,rev):
    info=parse(src.keyfile(z,key),key)
    hashes=[hashlib.sha256(src.encoded(z,key,i)).hexdigest() for i in range(src.N)]
    return dict(clip=key, source=digest, split=split, version=rev, **info, frames=hashes)


def read(key,split,rev):
    result=load(path(key))
    if ((result["version"],result["clip"],result["source"],result["split"])!=
        (rev,key,src.ids(split)["digest"],split) or len(result["frames"])!=src.N or len(result["rows"])!=src.N):
        raise ValueError("wrong GSR reference")
    return result


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--split",action="append",choices=src.SPLITS)
    opt=cli.parse_args()
    rev=version()
    start=time.monotonic()
    for subset in opt.split or src.SPLITS:
        with src.open_split(subset) as (pack,clips,digest):
            for key in clips:
                if not path(key).exists():
                    save(path(key),record(pack,key,digest,subset,rev))
                doc=read(key,subset,rev)
                print(subset,key,doc["meta"]["game_id"],doc["counts"]["athletes"],
                      doc["counts"]["ballSingle"],len(set(doc["frames"])),round(time.monotonic()-start,2),flush=True)
                del doc
    if rev!=version():
        raise ValueError("reference implementation changed")


if __name__=="__main__":
    main()

