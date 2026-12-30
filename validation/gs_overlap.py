"""Count reuse between two public releases. Do not double-count a second label file as a game."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from configparser import ConfigParser
from contextlib import contextmanager
import hashlib
from zipfile import ZipFile

from common import HERE, OUT, RAW, file_hash, guard, load, save
import gs_source as src
import gs_reference as reference

TAG = "gamestate-overlap"
MOT = "https://huggingface.co/datasets/SoccerNet/SN-Tracking-2023/resolve/3777f456d908570e10b19e7354744640e77c351e/"
COVERED = ("train","test")
CLOCK = ("gameID","clipStart","clipStop","gameTimeStart","gameTimeStop")
ACTION = ("actionPosition","actionClass","visibility")
SEQUENCE = dict(imDir="img1",frameRate="25",seqLength="750",imWidth="1920",imHeight="1080",imExt=".jpg")


def revision():
    return guard(TAG, [HERE/f for f in ("gs_overlap.py","gs_source.py","gs_reference.py","GAMESTATE.md")])


def targets(split):
    with src.open_split(split,verify=False) as (_,names,_digest):
        return names


@contextmanager
def tracking(split, names):
    filename=split+".zip"
    f=RAW/"broadcastmot"/filename
    entry=load(OUT/"broadcastmot-inputs.json")["broadcastmot/"+filename]
    if (entry["url"]!=MOT+filename or entry["size"]!=f.stat().st_size or entry["digest"]!=file_hash(f)):
        raise ValueError("unexpected tracking release")
    with ZipFile(f) as z:
        members=[p.filename for p in z.infolist() if not p.is_dir()]
        if len(set(members))!=len(members):
            raise ValueError("repeated tracking member")
        clips={p.split("/")[1].replace("SNMOT","SNGS")for p in members if p.endswith("/seqinfo.ini")}
        if clips!=set(names):
            raise ValueError(("different clip ranges",sorted(clips-set(names)),sorted(set(names)-clips)))
        yield z


def ini(z,path):
    cfg=ConfigParser(interpolation=None)
    cfg.read_string(src.bounded(z,path,40_000).decode("utf8"))
    return cfg["Sequence"]


def original(z,prefix):
    seq=ini(z,prefix+"/seqinfo.ini")
    meta=ini(z,prefix+"/gameinfo.ini")
    if (any(seq[k]!=v for k,v in SEQUENCE.items()) or seq["name"]!=prefix.split("/")[-1] or
        meta["name"]!=seq["name"]):
        raise ValueError("invalid sequence")
    tracks={}
    for field,v in meta.items():
        if field.startswith("trackletid_"):
            tid=int(field[11:])
            role,_,attr=v.partition(";")
            kind=role.split(" ")[0].removesuffix("s").lower()
            side=role.split()[-1] if kind in ("player","goalkeeper") else None
            tracks[tid]=(kind,side,attr if attr.isdigit() else None)
    boxes={}
    lines=src.bounded(z,prefix+"/gt/gt.txt",5_000_000).decode("ascii").splitlines()
    for ln in lines:
        row=list(map(int,ln.split(",")))
        i,j=row[:2]
        if len(row)!=10 or not 1<=i<=src.N or j not in tracks or (i,j) in boxes or row[6:]!=[1,-1,-1,-1]:
            raise ValueError(("invalid tracker row",prefix,ln))
        boxes[i,j]=row[2:6]
    return meta,tracks,boxes


def paired(z, sample):
    key=sample["clip"]
    split=sample["split"]
    prefix=split+"/"+key.replace("SNGS","SNMOT")
    meta,tracks,boxes=original(z,prefix)
    info={k.replace("_",""):str(v) for k,v in sample["meta"].items()}
    def same(columns):
        return all(meta[c]==info[c.lower()]for c in columns)
    data=Counter()
    current={}
    for i,(h,row) in enumerate(zip(sample["frames"],sample["rows"],strict=True)):
        v=hashlib.sha256(src.encoded(z,prefix,i)).hexdigest()
        data["bytesEqual"]+=h==v
        for a in row["objects"]:
            ident=a["id"]
            current[ident]=(a["role"],a["side"],a["jersey"])
            old=boxes.get((i+1,ident))
            data["gsBoxes"]+=1
            data["sharedKeys"]+=old is not None
            data["sameBoxes"]+=a["box"]==old
    for k,val in current.items():
        if k not in tracks:
            continue
        data["sharedTracks"]+=1
        role,side,n=tracks[k]
        data["sameRole"]+=role==val[0]
        if val[0] in ("player","goalkeeper"):
            data["pairedAthletes"]+=1
            data["sameSide"]+=side==val[1]
            data["sideDifference"+val[0].title()]+=side!=val[1]
            if val[0]=="player":
                data["fieldPlayers"]+=1
                data["oldDigit"]+=n is not None
                data["newDigit"]+=val[2] is not None
                if n is not None and val[2] is not None:
                    data["bothNumbers"]+=1
                    data["sameNumber"]+=int(n)==int(val[2])
    data.update(motBoxes=len(boxes),motTracks=len(tracks),gsTracks=len(current),
                images=src.N,clocks=int(same(CLOCK)),actions=int(same(ACTION)),clips=1)
    return dict(data)


def pair_split(split):
    version=revision()
    data={}
    clips=targets(split)
    rev=reference.version()
    with tracking(split, clips) as z:
        for key in clips:
            sample=reference.read(key,split,rev)
            row=paired(z,sample)
            print(split,key,row["bytesEqual"],row["gsBoxes"]-row["sameBoxes"],flush=True)
            data[key]=row
    if revision()!=version or reference.version()!=rev:
        raise ValueError("implementation changed")
    save(OUT/TAG/(split+".json"),dict(version=version,data=data))


def reuse(entries):
    times=defaultdict(list)
    matches=defaultdict(set)
    frames=defaultdict(list)
    dup=Counter()
    for key,d in entries:
        info=d["meta"]
        game=info["game_id"]
        half=info["game_time_start"].split()[0]
        start,end=int(info["clip_start"]),int(info["clip_stop"])
        matches[game].add(d["split"])
        times[game,half].append((start,end,key))
        seen=set()
        for j,h in enumerate(d["frames"]):
            if h in seen:
                dup[key]+=1
            seen.add(h)
            frames[h].append((key,d["split"],j))
    runs=[]
    for (game,half),group in times.items():
        for i,(a,b,k) in enumerate(group):
            for c,d,m in group[:i]:
                overlap=min(b,d)-max(a,c)
                if overlap>0:
                    runs.append(dict(game=game,half=half,a=k,b=m,ms=overlap))
    between=sum(len(set(k for k,s,j in values))>1 for values in frames.values())
    leaked=sum(len(set(s for k,s,j in values))>1 for values in frames.values())
    return dict(games=len(matches),partition={k:sorted(x) for k,x in matches.items()},
                differentSets=sum(len(x)>1 for x in matches.values()),timeOverlaps=runs,
                frames=sum(len(v)for v in frames.values()),unique=len(frames),
                repeats=dict(dup),sharedBetweenClips=between,sharedBetweenSets=leaked)


def document():
    rev=reference.version()
    defs=revision()
    keys={k:targets(k) for k in src.SPLITS}
    checks={}
    for split in COVERED:
        part=load(OUT/TAG/(split+".json"))
        if part["version"]!=defs or set(part["data"])!=set(keys[split]):
            raise ValueError("wrong release pairing")
        checks.update(part["data"])
    summary=Counter()
    for entry in checks.values():
        summary.update(entry)
    repeated=reuse((k,reference.read(k,split,rev))for split in src.SPLITS for k in keys[split])
    return dict(pairs=checks,total=dict(summary),all=repeated)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--split",action="append",choices=COVERED)
    opt=cli.parse_args()
    for split in opt.split or COVERED:
        pair_split(split)
    if not opt.split:
        report=document()
        print(report["total"],report["all"])
        save(OUT/(TAG+".json"),report)

