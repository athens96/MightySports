"""Roster intervals and the tracking time axis, independent of proximity or action labels."""
from __future__ import annotations

import numpy as np
from common import load, file_hash
import feeds


def membership(raw,meta,ticks,period):
    if len(ticks)!=len(period) or len(meta["players"])!=len(raw["players"]):
        raise ValueError("incomplete membership")
    member=np.zeros((len(ticks),len(meta["players"])+1),dtype=bool)
    for j,(p,q) in enumerate(zip(raw["players"],meta["players"],strict=True),1):
        if str(p["id"])!=q["key"] or meta["sides"][str(p["team_id"])]!=q["side"]:
            raise ValueError("different players")
        for span in p["playing_time"]["by_period"] or []:
            phase=int(span["name"].rsplit("_",1)[1])
            use=(ticks>=span["start_frame"]) & (ticks<=span["end_frame"]) & (period==phase)
            if np.any(member[use,j]):
                raise ValueError("overlap in playing time")
            member[:,j]|=use
    return member


def tracking(key):
    meta=load(feeds.BASE/(key+".json"))
    path=feeds.SKILL/(key+"_match.json")
    raw=load(path)
    if meta["files"][path.name]!=file_hash(path) or meta["rate"]!=10:
        raise ValueError("wrong season metadata")
    with np.load(feeds.BASE/(key+".npz"),allow_pickle=False)as z:
        ticks=np.rint(z["t"]*10).astype(np.int64)
        p=z["period"]
        xy=z["xy"]
        seen=z["seen"]
    if np.any(np.diff(ticks)<=0) or xy.shape[:2]!=seen.shape:
        raise ValueError("tracker shape")
    positions=np.isfinite(xy).all(axis=-1)
    member=membership(raw,meta,ticks,p)
    if np.any(positions[:,1:]&~member[:,1:]) or np.any(seen & ~positions):
        raise ValueError("outside match assignment")
    return raw,meta,ticks,p,member,xy,seen

