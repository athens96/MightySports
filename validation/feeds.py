"""Normalize public football tracking feeds. The inference path has no event-file dependency.

Each frame has its own period and physical time. A missing measurement remains NaN.
Index zero is the ball. No possession, clock corrections, pass end points or scores are copied.
"""
from __future__ import annotations

import argparse
import json
import mmap
import re
import time
from datetime import datetime
from pathlib import Path

import numpy as np
from lxml import etree as xml
from common import CACHE, RAW, file_hash, load, save

BASE = CACHE/("feeds-"+file_hash(Path(__file__))[:12])
METRICA = RAW/"metrica3"
DFL = RAW/"idsse"
SKILL = RAW/"skill"


def games():
    return ["M3"] + sorted(p.stem[-6:] for p in DFL.glob("*matchinformation*xml")) + sorted(p.name.split("_")[0] for p in SKILL.glob("*_match.json"))


def source(key):
    return "metrica" if key=="M3" else "dfl" if key.startswith("J03") else "skill"


def singleton(where, pattern):
    path, = where.glob(pattern)
    return path


def inputs(key):
    if source(key) == "metrica":
        return METRICA/"Sample_Game_3_metadata.xml", METRICA/"Sample_Game_3_tracking.txt"
    if source(key) == "skill":
        return SKILL/(key+"_match.json"), SKILL/(key+"_tracking_extrapolated.jsonl")
    return (
        singleton(DFL,f"*matchinformation*{key}.xml"),singleton(DFL,f"*positions*{key}.xml")
    )


def tree(path):
    return xml.parse(str(path),xml.XMLParser(resolve_entities=False,no_network=True))


def params(node):
    return {p.findtext("Name"):p.findtext("Value") for p in node.iter("ProviderParameter")}


def index(players):
    out = {p["key"]:i for i,p in enumerate(players,1)}
    if len(out) != len(players):
        raise ValueError("duplicate player")
    return out


def parse_metrica(info,data):
    x=tree(info)
    params0=params(x.find(".//ProviderGlobalParameters"))
    mid=int(params0["first_half_end"])
    last=int(params0["second_half_end"])
    assert int(params0["second_half_start"])==mid+1 and int(x.findtext(".//FrameRate"))==25
    assert [int(q.text)for q in x.find(".//FieldSize")]==[105,68]
    sides={"FIFATMA":"H","FIFATMB":"A"}
    players=[dict(key=p.get("id"),side=sides[p.get("teamId")],keeper=params(p)["position_type"]=="Goalkeeper",
                  number=int(p.findtext("ShirtNumber")))for p in x.iter("Player")]
    tags=index(players)
    channels={p.get("id"):(tags[p.get("playerId")],p.get("channelId"))for p in x.iter("PlayerChannel")}
    order=np.zeros((last,22),dtype=np.int32)
    first=1
    for q in x.iter("DataFormatSpecification"):
        start,end=(int(q.get(k+"Frame"))for k in ("start","end"))
        if start!=first:
            raise ValueError("gap in substitution map")
        ids=[]
        for pair in q.find("SplitRegister"):
            (a,x1),(b,y1)=[channels[ch.get("playerChannelId")]for ch in pair]
            if (a,x1,y1)!=(b,"x","y"):
                raise ValueError("channel pair")
            ids.append(a)
        assert len(set(ids))==22
        order[start-1:end]=ids
        first=end+1
    if first!=last+1:
        raise ValueError("missing substitution")
    pos=np.full((last,len(players)+1,2),np.nan,dtype="f4")
    with data.open("rb")as f:
        for i,line in enumerate(f):
            number,people,ball=line.strip().split(b":")
            if i+1!=int(number):
                raise ValueError("frame alignment")
            block=np.fromstring(people.replace(b";",b",")+b","+ball,sep=",").reshape(23,2)
            pos[i,order[i]]=block[:22]
            pos[i,0]=block[22]
    if i+1!=last:
        raise ValueError("truncated feed")
    pos*=[105.,68.]
    grid=np.arange(1,last+1)
    assert params(x.find(".//Team"))["attack_direction_first_half"]=="right_to_left"
    meta=dict(title="Metrica Sports · Sample Game 3",rate=25,sides=sides,players=players,
              directions=[-1,1],substitutionWindows=len(list(x.iter("DataFormatSpecification"))),pitch=[105,68])
    return meta,grid/25,(grid>mid).astype("i1")+1,pos,None


def parse_skill(info,data):
    m=load(info)
    dims=[m["pitch_length"],m["pitch_width"]]
    scale=np.array([105,68])/dims
    sides={str(m[a+"_team"]["id"]):s for a,s in (("home","H"),("away","A"))}
    players=[dict(key=str(p["id"]),side=sides[str(p["team_id"])],keeper=p["player_role"]["acronym"]=="GK",
                  number=p["number"]) for p in m["players"]]
    tags=index(players)
    slots={int(key):idx for key,idx in tags.items()}
    last=max(p["end_frame"]for p in m["match_periods"])
    pos=np.full((last+2,len(players)+1,2),np.nan,dtype="f4")
    seen=np.zeros(pos.shape[:2],dtype=bool)
    period=np.zeros(len(pos),dtype="i1")
    prev=-1
    with data.open("rb")as f:
        for line in f:
            row=json.loads(line)
            if row["period"] not in (1,2):
                continue
            frame=row["frame"]
            if not prev<frame<len(pos):
                raise ValueError((frame,prev,last))
            period[frame]=row["period"]
            prev=frame
            ball=row["ball_data"]
            if ball and ball.get("x") is not None and ball.get("y") is not None:
                pos[frame,0]=ball["x"],ball["y"]
                seen[frame,0]=ball["is_detected"] is True
            present=set()
            for p in row["player_data"]:
                if p.get("x") is None or p.get("y") is None:
                    continue
                idx=slots[p["player_id"]]
                if idx in present:
                    raise ValueError("ambiguous player assignment")
                present.add(idx)
                pos[frame,idx]=p["x"],p["y"]
                seen[frame,idx]=p["is_detected"] is True
    pos*=scale*[1,-1]
    pos+=[52.5,34.]
    keep=period>0
    sign={"left_to_right":1,"right_to_left":-1}
    meta=dict(title=m["home_team"]["short_name"]+" – "+m["away_team"]["short_name"],rate=10,sides=sides,players=players,
              directions=[sign[k]for k in m["home_team_side"]],pitch=dims)
    return meta,np.flatnonzero(keep)/10,period[keep],pos[keep],seen[keep]


def iso(s):
    if isinstance(s,bytes):
        s=s.decode("ascii")
    dt=datetime.fromisoformat(s)
    if dt.tzinfo is None:
        raise ValueError("timestamps must include a zone")
    return dt.timestamp()


def parse_dfl(info,data):
    x=tree(info)
    g=x.find(".//General")
    sides={g.get("HomeTeamId"):"H",g.get("GuestTeamId"):"A"}
    players=[dict(key=p.get("PersonId"),side=sides[t.get("TeamId")],number=int(p.get("ShirtNumber")),
                  keeper=p.get("PlayingPosition")=="TW") for t in x.iter("Team") for p in t.iter("Player")]
    tags=index(players)
    pattern=re.compile(rb'<Frame N="(\d+)" T="([^"]+)" X="([^"]+)" Y="([^"]+)"')
    clocks=[]
    halves=[]
    cuts=[]
    missing=0
    signs=[]
    sections={"firstHalf":1,"secondHalf":2}
    with data.open("rb") as stream, mmap.mmap(stream.fileno(),0,access=mmap.ACCESS_READ) as src:
        pitch=xml.fromstring(src[src.find(b"<PitchSize "):src.find(b"/>",src.find(b"<PitchSize "))+2])
        dims=[float(pitch.get("X")),float(pitch.get("Y"))]
        if not 90<=dims[0]<=120 or not 55<=dims[1]<=78:
            raise ValueError(dims)
        for label,period in sections.items():
            parts=[]
            first,last=10**8,-1
            for batch in re.finditer(rb'<FrameSet ([^>]+)>',src):
                h=xml.fromstring(b"<FrameSet "+batch[1]+b"/>")
                if h.get("GameSection")!=label or h.get("TeamId")=="referee":
                    continue
                tag=0 if h.get("TeamId")=="BALL" else tags[h.get("PersonId")]
                if tag and sides[h.get("TeamId")]!=players[tag-1]["side"]:
                    raise ValueError("team mismatch")
                a=batch.end()
                b=src.find(b"</FrameSet>",a)
                if b<=a or b-a>30000000:
                    raise ValueError("unexpected frame set size")
                buf=src[a:b]
                values=pattern.findall(buf)
                if len(values)!=buf.count(b"<Frame ") or not values:
                    raise ValueError((tag,period,len(values),buf[:115]))
                nums,stamps,xs,ys=zip(*values)
                numbers=np.asarray(nums,dtype=np.int32)
                if np.any(np.diff(numbers)<=0):
                    raise ValueError("frame order")
                first=min(first,int(numbers[0]))
                last=max(last,int(numbers[-1]))
                epoch=iso(stamps[0])
                if abs(iso(stamps[-1])-epoch-(numbers[-1]-numbers[0])/25)>.002:
                    raise ValueError((period,"nonuniform timing"))
                if not tag:
                    # Check the source clock of every single ball sample. Game event timestamps
                    # are never used to warp or tune the source clock.
                    stamps_s=np.fromiter(map(iso,stamps),dtype=float)
                    if np.max(np.abs(stamps_s-epoch-(numbers-numbers[0])/25))>.002:
                        raise ValueError("irregular clock")
                parts.append((tag,numbers,np.asarray((xs,ys),dtype="f4").T,epoch))
            if not parts or not 50000<last-first<110000:
                raise ValueError((first,last))
            origins=[epoch-(int(k[0])-first)/25 for j,k,z,epoch in parts]
            if max(origins)-min(origins)>.002:
                raise ValueError("player timebases disagree")
            cuts.append(dict(period=period,first=first,last=last,utc=round(float(origins[0]),3)))
            n=last-first+1
            pos=np.full((n,len(players)+1,2),np.nan,dtype="f4")
            for tag,k,xy,_ in parts:
                if np.isfinite(pos[k-first,tag]).any():
                    raise ValueError("duplicate observation")
                pos[k-first,tag]=xy
            missing+=int(np.isnan(pos[:,0,0]).sum())
            # The initial goalkeeper locations establish orientation independently of events.
            def keeper_x(side):
                i=[j for j,p in enumerate(players,1)if p["keeper"] and p["side"]==side]
                return float(np.nanmedian(pos[:125,i,0]))
            home,away=keeper_x("H"),keeper_x("A")
            if not (home*away<0 and abs(home-away)>40):
                raise ValueError(("no reliable first goalkeeper orientation",home,away))
            signs.append(1 if home<away else -1)
            pos*=[105/dims[0],-68/dims[1]]
            pos+=[52.5,34.]
            halves.append(pos)
            clocks.append(np.round(cuts[-1]["utc"]-cuts[0]["utc"]+np.arange(n)/25,3))
    meta=dict(title=g.get("MatchTitle").replace(":"," – "),rate=25,sides=sides,players=players,directions=signs,pitch=dims,
              clocks=cuts,missing=missing)
    return (meta,np.concatenate(clocks),np.repeat([1,2],list(map(len,clocks))).astype("i1"),np.concatenate(halves),None)


def build(key):
    started=time.monotonic()
    paths=inputs(key)
    fingerprint={p.name:file_hash(p) for p in paths}
    base=BASE/(key+".json")
    target=BASE/(key+".npz")
    if base.exists() and target.exists():
        saved=load(base)
        if saved["files"]==fingerprint and saved["adapter"]==file_hash(Path(__file__)):
            return
        raise ValueError("input or adapter changed. Use a fresh cache for "+key)
    parse={"metrica":parse_metrica,"dfl":parse_dfl,"skill":parse_skill}[source(key)]
    meta,t,per,xy,seen=parse(*paths)
    if (not np.isfinite(t).all() or np.any(np.diff(t)<=0)
            or set(per)!={1,2} or np.any(np.diff(per)<0) or len(t)!=len(xy)
            or xy.shape!=(len(t),1+len(meta["players"]),2)
            or np.any(np.isfinite(xy[:,:,0])!=np.isfinite(xy[:,:,1]))):
        raise ValueError("observation schema")
    if seen is not None and np.any(seen & ~np.isfinite(xy[:,:,0])):
        raise ValueError("visibility mask")
    meta.update(key=key,source=source(key),files=fingerprint,adapter=file_hash(Path(__file__)),
                frames=len(t),halves=[int(np.count_nonzero(per==q))for q in [1,2]],end=float(t[-1]))
    BASE.mkdir(exist_ok=True,parents=True)
    part=target.with_suffix(".partial")
    with part.open("wb")as f:
        np.savez(f,t=t,period=per,xy=xy,**({"seen":seen} if seen is not None else {}))
    part.replace(target)
    save(base,meta)
    print("prepared",key,len(t),meta.get("missing",""),meta["directions"],round(time.monotonic()-started,1),flush=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("keys",nargs="*")
    a=ap.parse_args()
    for name in a.keys or games():
        if name not in games():
            raise ValueError(name)
        build(name)

