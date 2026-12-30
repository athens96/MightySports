"""Run the file analyzer on the original challenge clips. No label input."""
from __future__ import annotations

import argparse
import time

from common import CACHE, HERE, SOCCER, guard, load, save
from football.analysis import run
from football.net import Vision
import panorama_media as m

TAG = "panorama-product"
MODES = {"standard":6, "detail":10}


def revision():
    return guard(TAG, [*(SOCCER/"src/football").glob("*.py"), *(SOCCER/"models").glob("*.onnx"),
                      *(HERE/f for f in ("PANORAMA.md", "panorama_media.py", "panorama_run.py", "panorama_items.json"))])


def path(mode, key):
    return CACHE / TAG / mode / (key + ".json")


def verify(q, meta, mode, rev):
    result = q["result"]
    if (not result["complete"] or q["version"] != rev or q["sport"] != "soccer"
            or q["mode"] != mode or result["fps"] != MODES[mode] or any(q[k]!=v for k,v in meta.items())):
        raise ValueError("unexpected video result")
    cfg = result["settings"]
    if (cfg["mode"] != mode or cfg.get("ocr") or cfg.get("shirts") or cfg.get("pose","off") != "off"
            or cfg.get("colors") or cfg.get("region") or cfg.get("views") or cfg.get("skip") or cfg["start"]):
        raise ValueError("unexpected annotations or auxiliary detector input")
    info = result["info"]
    if (abs(info["duration"]-meta["n"]/25.)>.011 or info["width"]!=q["width"] or info["height"]!=q["height"]
            or info["sampleWidth"] != 1280 or abs(info["sampleHeight"]-q["height"]*1280/q["width"])>1.01):
        raise ValueError("incorrect sample geometry")
    n = len(result["frames"])
    needed = (meta["n"] * MODES[mode]+24)//25
    if n not in (needed, needed-1) or any(abs(f["t"]-i/MODES[mode])>.00011 for i,f in enumerate(result["frames"])):
        raise ValueError(("sample time mismatch", q["seq"], mode, n, needed))
    return q


def read(mode, meta, rev):
    return verify(load(path(mode, meta["seq"])), meta, mode, rev)


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode", choices=MODES, action="append")
    options=cli.parse_args()
    start=time.monotonic()
    engine=revision()
    for mode in options.mode or MODES:
        model=None
        for k,meta in m.media().items():
            f=path(mode,k)
            m.timing(meta)
            if not f.exists():
                model=model or Vision(mode,cpu=True)
                result=run(m.filename(k),dict(sport="soccer",mode=mode,ocr=False,shirts=False,pose="off"),vision=model)
                doc=dict(**meta,version=engine,mode=mode,sport="soccer",result=result)
                save(f,verify(doc,meta,mode,engine))
            loaded=read(mode,meta,engine)["result"]
            print(mode,k,len(loaded["frames"]),round(time.monotonic()-start,1),flush=True)
    if engine!=revision():
        raise ValueError("different application")


if __name__=="__main__":
    main()

