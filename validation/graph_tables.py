"""Read six event categories and the match-disjoint graph metadata from the pinned ZIP."""
from __future__ import annotations

from collections import Counter,defaultdict
from csv import DictReader
from io import StringIO
import math
import re
import tempfile
from zipfile import ZipFile

import duckdb

from common import HERE, OUT, CACHE, guard, save, load, file_hash
import samba_source as origin
from samba_source import require

TAG="response-inputs"
PREFIX="curated_dataset_wc22/"
ANCHORS=("corner","shot","free_kick","foul_explicit","penalty","goal")
VIEWS={"full":("attack_windows_npz",""),"att":("attack_view_npz","_ATT"),"def":("defense_view_npz","_DEF")}
SPLITS=("train","val","test")
PERIODS=(0,2700,5400,6300)
TYPES=("pos_same","pos_retrieved_success","neg_hard_failure")
LABELS=("STOPPED_BY_DEFENSE","FOUL_STOP","UNKNOWN","SUCCESS")
TARGET=OUT/TAG/"index.json"


def version():
    return guard(TAG,[HERE/q for q in ("common.py","samba_source.py","graph_tables.py","GRAPH_INPUT.md")])


def gamefile(game,part):
    require(isinstance(game,int)and 0<game<1000000,"game")
    return PREFIX+f"game_{game}/"+part


def position_file(g,key,view):
    require(re.fullmatch(r"\d+_[1-4]_[a-z_]+_\d+",key),"episode syntax")
    folder,end=VIEWS[view]
    return gamefile(g,folder+"/"+key+end+".npz")


def fetch(arc,key,limit):
    item=arc.getinfo(key)
    require(0<item.file_size<=limit and not (item.flag_bits&1),"member size or type")
    payload=arc.read(item)
    require(len(payload)==item.file_size,"member size")
    return payload


def csv(arc,game,table):
    q=fetch(arc,gamefile(game,table+".csv"),12*1024**2)
    return list(DictReader(StringIO(q.decode("utf-8-sig"))))


def parquet(arc,table):
    record=PREFIX+"_global/step2_5_outputs/"+table+".parquet"
    data=fetch(arc,record,12*1024**2)
    require(data.startswith(b"PAR1")and data.endswith(b"PAR1"),"parquet")
    db=duckdb.connect(config=dict(threads=1,memory_limit="512MB",autoload_known_extensions=False,
                                   autoinstall_known_extensions=False))
    try:
        with tempfile.NamedTemporaryFile(suffix=".parquet",dir=CACHE)as f:
            f.write(data)
            f.flush()
            cursor=db.execute("select * from read_parquet(?)",[f.name])
            fields=[t[0]for t in cursor.description]
            return [dict(zip(fields,row,strict=True))for row in cursor.fetchall()]
    finally:
        db.close()


def stamp(t,phase):
    require(re.fullmatch(r"\d+:[0-5]\d",t)and 1<=phase<=4,"period clock")
    minute,second=map(int,t.split(":"))
    result=60*minute+second-PERIODS[phase-1]
    require(0<=result<4000,"time after kick-off")
    return result


def examples(arc,game,by_key):
    played=csv(arc,game,"attacks")
    chosen=csv(arc,game,"attack_anchors")
    labeled=csv(arc,game,"episodes_with_response")
    occur=csv(arc,game,"events_flat")
    times={int(q["period"]):float(q["eventTime"])for q in occur if q["gameEventType"]in
              {"FIRSTKICKOFF","SECONDKICKOFF","THIRDKICKOFF","FOURTHKICKOFF"}}
    require(set(times)in ({1,2},{1,2,3,4}),"opening timestamps")
    labels={q["attack_id"]:q for q in labeled}
    belong={}
    names={}
    all_records=[]
    for g,e in zip(played,chosen,strict=True):
        phase=int(g["period"])
        event=int(g["gameEventId"])
        label=g["anchor_type"]
        number=int(g["n_frames"])
        tick=float(g["anchor_time"])
        att=int(g["attacker_team"])
        require(str(game)==g["game_id"]==e["gameId"]and str(event)==e["gameEventId"]and
                str(phase)==e["period"]and phase in times and label in ANCHORS and label==e["anchor_type"]and
                0<=number<=1024 and att in (0,1)and(g["attacker_is_home"]=="True")== (att==0) and
                math.isfinite(tick)and tick==float(e["eventTime"]),"aligned anchors")
        key=f"{game}_{phase}_{label}_{event}"
        require(g["attack_id"]==key and bool(number)==(key in by_key)==(key in labels),"window coverage")
        if e["teamName"]:
            require(belong.setdefault(att,e["teamName"])==e["teamName"] and
                    names.setdefault(att,e["teamId"])==e["teamId"],"team assignment")
        sec=stamp(e["gameClock"],phase)
        note=dict(id=key,period=phase,event=event,kind=label,frames=number,time=tick,
                  second=sec,offset=round(tick-times[phase]-sec,6),team=att,marked=bool(e["teamName"]),
                  flip=g["flip_x"]=="True")
        if number:
            r=by_key[key]
            match=labels[key]
            a,b=r["window_t0"],r["window_t1"]
            require(r["attacker_team"]==att and r["period"]==phase and r["game_id"]==game and r["gameEventId"]==event
                and r["anchor_type"]==label and r["flip_x"]==note["flip"] and r["split"]in SPLITS and
                r["coarse_label"]in LABELS and r["response_label"]==match["response_label"]and
                a<tick<b and a==float(match["window_t0"])and b==float(match["window_t1"]),"episode manifest")
            note.update(start=a,end=b)
        all_records.append(note)
    require(set(belong)==set(names)=={0,1} and len(set(belong.values()))==len(set(names.values()))==2,
            "two teams")
    split,={by_key[q["id"]]["split"]for q in all_records if q["frames"]}
    require(len({r["id"]for r in all_records})==len(all_records)and len(labels)==len(labeled)==
            sum(bool(r["frames"])for r in all_records),"unique candidates")
    return dict(game=game,split=split,teams=[belong[0],belong[1]],candidates=all_records)


def associations(pairs,by_key):
    found=set()
    result={s:{k:Counter()for k in TYPES}for s in SPLITS}
    for v in pairs:
        l,r,t=(v[k]for k in ("attack_id","defense_id","pair_type"))
        a,b=by_key[l],by_key[r]
        require(t in TYPES and a["split"]==b["split"]and (l,r,t)not in found and math.isfinite(v["weight"]),
                "pairs refer to the same partition")
        found.add((l,r,t))
        same=a["game_id"]==b["game_id"]
        event=same and a["gameEventId"]==b["gameEventId"]
        overlaps=same and a["period"]==b["period"]and max(a["window_t0"],b["window_t0"])<=min(a["window_t1"],b["window_t1"])
        result[a["split"]][t].update(dict(n=1,selfPair=int(l==r),source=int(event),overlap=int(overlaps),game=int(same)))
    return result


def make(arc):
    keys=arc.namelist()
    require(len(keys)==len(set(keys))==26182 and sum(q.file_size for q in arc.infolist())<3_000_000_000,
            "known release")
    primary=parquet(arc,"master_episodes_with_coarse")
    pairs=parquet(arc,"formal_pairs")
    mapping={q["attack_id"]:q for q in primary}
    games=sorted({q["game_id"]for q in primary})
    require(len(mapping)==len(primary)==4070 and len(pairs)==26270 and len(games)==64,"published counts")
    expected={position_file(q["game_id"],q["attack_id"],v)for q in primary for v in VIEWS}
    require(set(n for n in keys if n.endswith(".npz")and n.startswith(PREFIX+"game_"))==expected,
            "full and split arrays")
    records=[examples(arc,g,mapping)for g in games]
    require({q["id"]for r in records for q in r["candidates"]if q["frames"]}==set(mapping),
            "all episodes")
    labels=Counter(q["coarse_label"]for q in primary)
    return dict(groups=records,labels=labels,pairs=associations(pairs,mapping))


def read():
    q=load(TARGET)
    require(q["version"]==version()and q["source"]==origin.PIN,"release signature")
    study=q["study"]
    require(len(study["groups"])==64 and sum(study["labels"].values())==4070 and
            sum(o["n"]for v in study["pairs"].values()for o in v.values())==26270,"summary count")
    return study


def run():
    sig=version()
    require(file_hash(origin.SOURCE)==origin.PIN,"known raw input")
    if not TARGET.exists():
        with ZipFile(origin.SOURCE)as arc:
            study=make(arc)
        require(sig==version(),"input code")
        save(TARGET,dict(source=origin.PIN,version=sig,study=study))
    d=read()
    for partition in SPLITS:
        games=[g for g in d["groups"]if g["split"]==partition]
        entries=[q for g in games for q in g["candidates"]]
        print(partition,len(games),len(entries),sum(q["frames"]>0 for q in entries),d["pairs"][partition],flush=True)


if __name__=="__main__":
    run()

