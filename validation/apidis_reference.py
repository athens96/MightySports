"""Verify APIDIS timestamps, independently marked positions and pseudo-synchronized references."""
from __future__ import annotations

from collections import Counter
from decimal import Decimal
import math
import re

from lxml import etree
import numpy as np
from scipy.io import loadmat

import apidis_raw as src
from common import HERE,CACHE,guard,save

TAG="apidis-reference"
PLAYERS=("A4","A5","A9","A10","A14","B4","B6","B7","B9","B15")


def timestamp(s):
    assert re.fullmatch(r"[0-9,]+\.[0-9]{6}s",s)
    seconds=Decimal(s[:-1].replace(",",""))
    return round((seconds-src.START)*1000)


def read_xml(path):
    src.checked(path)
    parser=etree.XMLParser(load_dtd=False,resolve_entities=False,no_network=True)
    return etree.parse(str(path),parser=parser).getroot()


def object_tracks(cam,sync):
    path=src.proxy(cam,"objects.xml")if sync else src.AP/f"camera{cam}/camera{cam}_20080409T184700+02.objects.xml"
    tracks=read_xml(path).find("tracks")
    assert tracks.findtext("stream")==f"camera{cam}"
    w,h=(800,600)if sync else(1600,1200)
    assert (int(tracks.findtext("framesize/width")),int(tracks.findtext("framesize/height")))==(w,h)
    rows={}
    for f in tracks.findall("frame"):
        t=timestamp(f.findtext("time"))
        pts=timestamp(f.findtext("unsync-time"))if sync else t
        players={};ball=None
        for b in f.findall("track"):
            cat=b.attrib["type"]
            if cat not in ("player","ball"):
                continue
            x,y,a,d=map(lambda key:int(b.findtext("position/"+key)),"xywh")
            if cat=="player":
                name=b.attrib["player-team"][-1]+b.attrib["player-id"]
                assert name in (*PLAYERS,"A0","B0")and name not in players
                assert min(x,y)>=0 and min(a,d)>0 and x+a<=w+10 and y+d<=h+10
                players[name]=[x,y,a,d]
            else:
                assert ball is None
                ball=[x+a/2,y+d/2]
        assert t not in rows
        rows[t]=dict(source=pts,boxes=players,ball=ball)
    return rows


def center_labels(cam):
    name=f"camera{cam}_20080409T184700+02.3min.ballposition.txt"
    path=src.AP/"all/ball/GroundTruth_Ball_184700_3min"/name
    src.checked(path)
    out={}
    for line in path.read_text().splitlines():
        if not line.strip()or line.lstrip().startswith("#"):
            continue
        code,x,y=line.split()
        assert re.fullmatch(r"18[45][7890][0-5][0-9]\.\d{3}",code)
        t=(int(code[2:4])-47)*60000+int(code[4:6])*1000+int(code[7:])
        assert t not in out and 0<=float(x)<1600 and 0<=float(y)<1200
        out[t]=[float(x),float(y)]
    held=({2:{59937:"missing"},6:{180000:"end"}}).get(cam,{})
    for ms in held:
        out.pop(ms)
    return out,held


def shots():
    game=read_xml(src.AP/"all/metadata/20080409Quarter2.events.xml")
    events=[]
    for row in game.iter("Clock-event"):
        ms=timestamp(row.attrib["Timestamp"])
        throws=row.findall("Throw")
        if not (throws and 0<=ms<180000):
            continue
        assert len(throws)==1
        label=throws[0].attrib
        kind=next(k for k in ("Three-point-field-goal","Layup","Free-throw")if label.get(k)=="YES")
        events.append(dict(ms=ms,kind=kind,score=int(label["Score"])))
    assert [e["ms"]for e in events]==[16250,26950,112150,153350,172450]
    return events


def clock(doc):
    """Keep a named index for lookups without changing the official association."""
    return {int(k):v for k,v in doc.items()}


def camera(cam):
    src.run_key(cam)
    src.run_key(cam,ps=True)
    parts={m:src.index(cam,m)for m in src.MINUTES}
    ticks=[ms for rows in parts.values()for k,us,ms,start,size in rows]
    assert ticks==sorted(set(ticks))
    synced=src.ps_clock(cam)
    centers,held=center_labels(cam)
    assert set(centers)<=set(ticks)
    tracks=object_tracks(cam,False)
    sync=object_tracks(cam,True)
    assert list(tracks)==ticks[:len(parts[47])]
    assert list(sync)==(synced[:-2]if cam==2 else synced)
    mismatch=Counter()
    offsets=[]
    for t,r in sync.items():
        base=tracks[r["source"]]
        offsets.append(t-r["source"])
        assert base["boxes"].keys()==r["boxes"].keys()
        for who,b in r["boxes"].items():
            mismatch[max(abs(u-2*v)for u,v in zip(base["boxes"][who],b))]+=1
    primary=[(t,tracks[t]["ball"])for t in centers if t<60000]
    residual=[math.dist(centers[t],b)for t,b in primary if b]
    mat=src.AP/f"all/calibration/CalibApidis/Cam{cam}_calib_court.mat"
    src.checked(mat)
    fisheye=loadmat(mat,variable_names=["Distortion_model"])["Distortion_model"].item()=="kannala"
    assert fisheye==(cam in (3,5))
    info=dict(
        camera=cam,fish=fisheye,frames=len(ticks),minGap=min(np.diff(ticks)).item(),maxGap=max(np.diff(ticks)).item(),
        marked=len(centers),held=len(held),first=len(tracks),sync=len(sync),syncDistinct=len(set(r["source"]for r in sync.values())),
        maxTimeError=max(map(abs,offsets)),pairs=sum(mismatch.values()),different=sum(n for size,n in mismatch.items()if size>1),
        playerBoxes=sum(len(r["boxes"])for r in tracks.values()),syncBoxes=sum(len(r["boxes"])for r in sync.values()),
        unknown=sum(bool({"A0","B0"}.intersection(r["boxes"]))for r in tracks.values()),
        firstLabels=len(primary),cross=len(residual),centerMedian=float(np.median(residual)),center90=float(np.quantile(residual,.9)))
    return dict(camera=cam,ticks=ticks,centers=centers,held=held,raw=tracks,sync=sync,info=info)


def main():
    guard(TAG,[HERE/"apidis_raw.py",HERE/"apidis_reference.py",HERE/"APIDIS.md"])
    stats=Counter()
    for cam in src.CAMERAS:
        data=camera(cam)
        save(CACHE/TAG/f"{cam}.json",data)
        q=data["info"]
        print(cam,q["frames"],q["marked"],q["sync"],q["cross"],flush=True)
        stats.update({k:q[k]for k in ("frames","marked","held","first","sync","syncDistinct","pairs","different",
                                   "playerBoxes","syncBoxes","unknown","firstLabels","cross")})
    assert (stats["frames"],stats["marked"],stats["held"],stats["sync"],stats["different"])==(26709,12900,2,10498,5)
    save(CACHE/TAG/"shots.json",shots())
    print("checked",dict(stats),flush=True)


if __name__=="__main__":
    main()
