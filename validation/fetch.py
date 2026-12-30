"""Exact, resumable copies of published benchmark inputs. Never import remote code."""

from __future__ import annotations

import argparse
import csv
import concurrent.futures
import hashlib
import json
import os
import re
import subprocess
import time
import zipfile
from pathlib import Path
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ROOT = Path(os.environ.get("LAB", Path.cwd() / "validation-work"))
RAW = ROOT / "raw"
HEAD = {"User-Agent": "MightySports-Validation/1.0"}
OLD_RACKET = {100,101,102,105,106,107,111,112,114,115,117,118,119,120,121,125,127,130,131,133,135,139,140,142,143,145,146,147,148,149}
HF = {
 "tacdec":("SimulaMet-HOST/TACDEC","b46c0af74a078a02cf171f68c0d673eda7da6cb2"),
 "snCal":("SoccerNet/SN-Calibration-2023","bb74e1a888e33f839bcf8b7c6b87604a770f1da4"),
 "kbo":("slothman3878/kbo_playbyplay","e2cd82b064902a4d42de128de6bf9043e62c6d80"),
 "proball":("infactory-ai/ball-tracking","75854a5837dd3302cbb1843355ecc1a6f124f818"),
 "oslCl":("OpenSportsLab/OSL-cls-tennis-public","54fe0e195c21007fe481e868938e38dd17e0dcc6"),
 "sportsRoot":("MCG-NJU/SportsMOT","1b0b418ea611a8e934f1e773313e719e4fa1265e"),
 "idsse":("pysport/idsse-data","a715a38dfbaf5f58e431727c2b78d174101a703c"),
 "rack":("linfeng302/RacketVision","85157ca21faa2abca96d837dd2b963738029bcc8"),
 "boxball":("Totorotibo84/box2boxcam-football-ball-detection-dataset","c05935cde371b2aa19f078c70852cfcca1d3764f"),
 "ace":("XSpaceCoderX/ACE-Rallies","6d44f4ea65415990429092b81e5fc0be201d65f9"),
 "basepitch":("berkimren/baseball-pitch-ball-yolo","5f78a920c53e095d92916ee90081a55ec3beff5d"),
 "ebi":("GabrieleGiudici/E-BARD-detection","00563215490c9a9642797b1495ea178535b3f59c"),
 "h3":("UniqueData/basketball_tracking","2e646ed7624adaca55b282e8692f4c9d2c3cb88f"),
 "h2":("emirsahin/basketball-ball","e849389aac2a7637e2d64d972dfe006426d98e0d"),
 "teambench":("trackbench/teamtrack","284b3fc7318da887b4eefbeb935c23f2605c4008"),
 "sbasket":("sumeetn/sportsmot-basketball-detection","50d91b99e54427f29715c92a6132c081d7a31cfd"),
}
GRONINGEN="1c9ba798f98a9fffb16081a5d3965774d4e5662c"
ACB_VERSION="4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66"
SKILL_VERSION="4340d274572876239c154c90bc507a9b3250a656"
def request(url,timeout=90):
    if not url.startswith('https://'):raise ValueError("HTTPS required")
    reply = urlopen(Request(url,headers=HEAD),timeout=timeout)
    if not reply.geturl().startswith('https://'):
        reply.close()
        raise ValueError("HTTPS required")
    return reply

def metadata(key, url):
    path=RAW/(key+'.json')
    if not path.exists():
        RAW.mkdir(parents=True,exist_ok=True)
        with request(url) as res:
            data=res.read(32100000)
        json.loads(data)
        path.write_bytes(data)
    return json.loads(path.read_bytes())

def is_valid(path,size,signature):
    if not path.is_file() or path.stat().st_size!=size:return False
    d=hashlib.sha256() if len(signature)==64 else hashlib.sha1(f"blob {size}\0".encode())
    with path.open('rb') as f:
        while buf:=f.read(1024*1024):d.update(buf)
    return d.hexdigest()==signature

def unwrap_kaggle(path,filename,size):
    """Kaggle may wrap a requested individual file in a single-member ZIP."""
    if not zipfile.is_zipfile(path):
        return
    decoded=path.with_suffix(".unwrapped")
    with zipfile.ZipFile(path) as archive:
        entries=archive.infolist()
        if len(entries)!=1 or entries[0].filename!=filename or entries[0].file_size!=size:
            raise ValueError("unexpected Kaggle archive member")
        with archive.open(entries[0]) as source,decoded.open("wb") as stream:
            while chunk:=source.read(1024*1024):
                stream.write(chunk)
                if stream.tell()>size:
                    raise ValueError("unexpected Kaggle payload size")
    decoded.replace(path)


def fetch(job):
    url,name,size,sig=job
    if name.startswith("/") or ".." in Path(name).parts or not re.fullmatch(r'[0-9a-f]{40}|[0-9a-f]{64}',sig):raise ValueError(name)
    p=RAW/name
    if is_valid(p,size,sig):return 'reused'
    p.parent.mkdir(parents=True,exist_ok=True)
    tmp=p.with_suffix(p.suffix+'.partial')
    wrapped=Path(name).parts[0] in {"apidis","apraw1","apraw2","soccertrack"}
    limit=size+(65536+size//100 if wrapped else 0)
    error=None
    for attempt in range(3):
        try:
            with request(url, 150) as r,tmp.open('wb') as f:
                while buf:=r.read(1024*1024):
                    f.write(buf)
                    if f.tell()>limit:raise ValueError(f"long file, expected {size} bytes")
            if wrapped:
                unwrap_kaggle(tmp,p.name,size)
            if not is_valid(tmp,size,sig):raise ValueError(f"size or digest mismatch {tmp.stat().st_size}/{size}")
            tmp.replace(p)
            if size>30*1024*1024:print('verified',name,size,flush=True)
            return 'ok'
        except Exception as exc:
            error=f"{type(exc).__name__} {str(exc)[:80]}"
            if isinstance(exc,HTTPError) and exc.code in (401,403,404,451):break
            if attempt<2:
                pause=2**(attempt+1)
                if isinstance(exc,HTTPError) and exc.code==429:pause=min(390,int(exc.headers.get('retry-after','120')))
                time.sleep(pause)
    print('incomplete',name,error,flush=True)
    return 'failed'

def hf_files(key):
    repo,rev=HF[key]
    data=metadata(key,'https://huggingface.co/api/datasets/'+repo+'/revision/'+rev+'?blobs=true')
    if data['sha']!=rev or data.get('gated'):raise ValueError(key+' unexpected revision or access')
    for f in data['siblings']:
        s=f['rfilename']
        url='https://huggingface.co/datasets/'+repo+'/resolve/'+rev+'/'+quote(s)
        sig=f.get('lfs',{}).get('sha256',f['blobId'])
        yield url,s,f['size'],sig

def acb_jobs():
    repo = "SkillCorner/opendata-basketball"
    tree = metadata("acb-tree", f"https://api.github.com/repos/{repo}/git/trees/{ACB_VERSION}?recursive=1")
    if tree["sha"] != ACB_VERSION or tree["truncated"]:
        raise ValueError("incomplete basketball revision")
    for f in tree["tree"]:
        path = f["path"]
        if f["type"] != "blob" or path.startswith("."):
            continue
        if not re.fullmatch(r"LICENSE|README\.md|docs/[\w/]+\.md|data/[\w/]+\.(?:csv|json|jsonl\.gz)", path):
            raise ValueError("unexpected source name")
        url = f"https://raw.githubusercontent.com/{repo}/{ACB_VERSION}/{path}"
        size, sig = f["size"], f["sha"]
        if path.endswith(".jsonl.gz") and size < 256:
            with request(url) as r:
                pointer = r.read(512)
            if hashlib.sha1(f"blob {size}\0".encode() + pointer).hexdigest() != sig:
                raise ValueError("tracking metadata mismatch")
            size = int(re.search(rb"size (\d+)", pointer)[1])
            sig = re.search(rb"sha256:([0-9a-f]{64})", pointer)[1].decode()
            url = f"https://media.githubusercontent.com/media/{repo}/{ACB_VERSION}/{path}"
        yield url, "acb/" + path, size, sig


CHART_VERSION = "4d704ceefc1348940b5daaab15d8c424ee21d984"
HAWK_VERSION = "981c81204ffe846d1cfdedca1b61eb616511bfd4"
ELASTIC_VERSION = "004b45a9ca850ee91a296f43df887c7d46502ec3"
METRICA_CSV_VERSION = "e706dd506b360d69d9d123d5b8026e7294b13996"
PATHCRF_VERSION = "1b7c6f85a6b78c92e4543fde72ca2b86a933f997"
PARIS_VERSION = "714de6bc11505e1665f4b76f832ab34380bb60d2"
RALLY_VERSION = "ee2ee008cdda0e65fd3ce3dd4c511538d8dc45ce"


WYSCOUT = (
    (21385239, 'tags2name.csv', 1754, 'e0bc1bd8ff6ea5339586fdfc3e8e9b285a4a18f1ae2f5868ccc9ec9cecc8a922'),
    (21385245, 'eventid2name.csv', 1001, 'ce7bafb341b36ab4c6093bf1c09c967e9cea10d4223724a1fc679086e5d16842'),
    (15073721, 'players.json', 1737347, '877a111cb1005b73df5645e9338bd74fb4b496bace2fbc545a72abb3b73efa2e'),
    (15073697, 'teams.json', 27404, '9f7a4a3b3d92c0be33f40613ad6e6eb4316c3b9771ec74c61a22c9b8ece23a4d'),
    (15073685, 'competitions.json', 1209, '39a738d2bc97638502e1ead01d661b54c623d6d6b37f77de3846f9a94db7a3a1'),
    (14464622, 'matches.zip', 645097, 'c8f92bb7533e5c127e043cee764c991b5c25b4f5e70a65be931baae0b1765ce9'),
    (14464685, 'events.zip', 77323413, '877e015b716ffdeea18f04418e3f24fed307ed03c37ff305cabe1f47c4822a45'),
)
HUDL="4b73468fc5b0f1950f9f66fada70ad3a4f9327cb"


def jobs(key):
    if key in ("mart","fjel"):
        name,rev,selected={
          "mart":("martj42/international_results","ca84241bb3eed854a1956a2fab442fe4daad40dd",
                  ["README.md","LICENSE","results.csv","goalscorers.csv","shootouts.csv"]),
          "fjel":("jfjelstul/worldcup","35a8667f518b07469182ae16d35574dd0e7a00fb",
                  ["README.md","codebook/csv/variables.csv"]+
                  ["data-csv/"+s+".csv" for s in ("matches","bookings","goals","penalty_kicks","player_appearances","substitutions","squads")])
        }[key]
        tree=metadata(key+"-tree",f"https://api.github.com/repos/{name}/git/trees/{rev}?recursive=1")
        by_name={row["path"]:row for row in tree["tree"]}
        if tree["truncated"]or tree["sha"]!=rev:
            raise ValueError("unexpected "+key+" edition")
        for p in selected:
            f=by_name[p]
            yield f"https://raw.githubusercontent.com/{name}/{rev}/{p}",key+"/"+Path(p).name,f["size"],f["sha"]
        return
    if key=="fd":
        for name,size,sha in [
            ("notes.txt",7750,"02b5e76154adabd534a302f7a09d4e61d1bae62d24c1bd2bb6ec4c9c2185425b"),
            ("I1.csv",95137,"664a8874d3a33923036120c4162e72f13887e0897b51effe27f89969c79c335d"),
            ("E0.csv",100734,"4f3389365ef3f7ac966764ed8ba67cf3b79f5aebed18dd224099c4b2c98bc67b"),
            ("F1.csv",95353,"95997fd3c3e13be3101b216fe9b26a9ce6715ac6b76b115e44926c12b90977e6"),
            ("D1.csv",78641,"033227408247769568111af49de2a50f6951c87e6d43f9e1a01e73d647bced3e"),
            ("SP1.csv",96801,"5786719e06d1a5387cb90fac71597c890f496df19e8e1aa868bbc852f7e730fd"),
        ]:
            url="https://www.football-data.co.uk/"+("mmz4281/1718/"if name.endswith(".csv")else"")+name
            yield url,key+"/"+name,size,sha
        return
    if key=="openfootball":
        for short,repo,rev,files in (
            ("ofLeague","football.json","d2e7f3a19cc33c927bc094a6206e6251475cfa20",
             [f"2017-18/{code}.1.json"for code in ("en","es","de","it","fr")]),
            ("ofWorld","worldcup.json","80111f3af1dc58cadda66ac90f139cd440ad1dd4",["2018/worldcup.json","2018/worldcup-full.json"]),
            ("ofEUtxt","euro","88d150a6c8db43925ea327b87e990f653c999b11",["2016--france/euro.txt"]),
        ):
            tree=metadata(short+"-tree",f"https://api.github.com/repos/openfootball/{repo}/git/trees/{rev}?recursive=1")
            by_name={row["path"]:row for row in tree["tree"]}
            if tree["truncated"]or tree["sha"]!=rev:
                raise ValueError("unexpected openfootball edition")
            for p in files:
                f=by_name[p]
                url=f"https://raw.githubusercontent.com/openfootball/{repo}/{rev}/{p}"
                yield url,key+"/"+Path(p).name,f["size"],f["sha"]
        return
    if key=="wyscout":
        for ident,name,size,sig in WYSCOUT:
            yield f"https://ndownloader.figshare.com/files/{ident}",key+"/"+name,size,sig
        return
    if key=="parisdraw":
        yield ("https://wtafiles.wtatennis.com/pdf/draws/2019/903/MDS.pdf",key+"/women-2019.pdf",
             162968,"f92bb9ef49a738b537daf3998751950adde2b49ea30be331a58370a35346211c")
        return
    if key=="slam":
        repo="Aneeshers/tennis-sackmann-archive"
        pin="83733587353df8a41f2fd4f516147d5aa83f5a8d"
        tree=metadata("archiveTen-tree",f"https://api.github.com/repos/{repo}/git/trees/{pin}?recursive=1")
        if tree["sha"]!=pin or tree["truncated"]:
            raise ValueError("unrecognized match archive")
        for item in tree["tree"]:
            path=item["path"]
            if item["type"]=="blob"and(path in ("README.md","LICENSE","atp/matches_data_dictionary.txt","slam_pointbypoint/data_dictionary.txt")
                    or re.fullmatch(r"(atp|wta|slam_pointbypoint)/UPSTREAM_README\.md",path)
                    or re.fullmatch(r"(atp|wta)/\1_matches_(2019|202[01])\.csv",path)
                    or re.fullmatch(r"slam_pointbypoint/(2019-frenchopen|202[01]-(ausopen|frenchopen))-(matches|points)\.csv",path)):
                yield f"https://raw.githubusercontent.com/{repo}/{pin}/{path}",key+"/"+path,item["size"],item["sha"]
        return
    if key=="matchcharts":
        repo="JeffSackmann/tennis_MatchChartingProject"
        tree=metadata("tnShot-tree",f"https://api.github.com/repos/{repo}/git/trees/{CHART_VERSION}?recursive=1")
        if tree["sha"]!=CHART_VERSION or tree["truncated"]:
            raise ValueError("unrecognized chart release")
        for item in tree["tree"]:
            path=item["path"]
            if item["type"]=="blob"and(path=="README.md"or re.fullmatch(r"charting-[mw]-(matches|points-20[12]0s)\.csv",path)):
                yield f"https://raw.githubusercontent.com/{repo}/{CHART_VERSION}/{path}",key+"/"+path,item["size"],item["sha"]
        return
    if key=="hawkeye":
        repo="seracio/hawkeye"
        tree=metadata("tenOrigin-tree",f"https://api.github.com/repos/{repo}/git/trees/{HAWK_VERSION}?recursive=1")
        if tree["sha"]!=HAWK_VERSION or tree["truncated"]:
            raise ValueError("unrecognized rally sample")
        for item in tree["tree"]:
            path=item["path"]
            if item["type"]=="blob"and(path in ("ReadME.md","data_dictionary.md","misc/catalogue_all_matches_available.csv","misc/player_ids.csv")
                    or re.fullmatch(r"(ball_trajectory|play_by_play)/(atp|wta)_(australian_open|roland_garros)_20(19|20|21)[A-Z]{2}[0-9]{3}_(ball_trajectory|pbp)\.csv",path)):
                yield f"https://raw.githubusercontent.com/{repo}/{HAWK_VERSION}/{path}",key+"/"+path,item["size"],item["sha"]
        return
    if key in ("reread","metrica12"):
        if key=="reread":
            repo,pin,prefix="hyunsungkim-ds/elastic",ELASTIC_VERSION,"elastic24"
            match=r"benchmark/(gt|unsynced)/J03(?:WMX|WN1|WPY)\.parquet"
        else:
            repo,pin,prefix="metrica-sports/sample-data",METRICA_CSV_VERSION,"msSample"
            match=r"data/Sample_Game_([12])/Sample_Game_\1_Raw(?:TrackingData_(?:Home|Away)_Team|EventsData)\.csv"
        tree=metadata(prefix+"-tree",f"https://api.github.com/repos/{repo}/git/trees/{pin}?recursive=1")
        if tree["sha"]!=pin or tree["truncated"]:
            raise ValueError("unexpected event source version")
        for f in tree["tree"]:
            path=f["path"]
            if f["type"]=="blob" and (path=="README.md"or re.fullmatch(match,path)):
                yield f"https://raw.githubusercontent.com/{repo}/{pin}/{path}",key+"/"+path,f["size"],f["sha"]
        return
    if key=="sportec":
        repo = "hyunsungkim-ds/pathcrf"
        tree = metadata("pathCRF-tree", f"https://api.github.com/repos/{repo}/git/trees/{PATHCRF_VERSION}?recursive=1")
        if tree["sha"] != PATHCRF_VERSION or tree["truncated"]:
            raise ValueError("unexpected synchronized version")
        for f in tree["tree"]:
            path=f["path"]
            if f["type"]=="blob" and (path=="README.md" or re.fullmatch(r"data/sportec_synced/[A-Z0-9]+\.parquet",path)):
                yield f"https://raw.githubusercontent.com/{repo}/{PATHCRF_VERSION}/{path}",key+"/"+path.split("/")[-1],f["size"],f["sha"]
        return
    if key=="paris25":
        repo = "zcochran27/tennis_hit_bounce_detection"
        tree = metadata("tenHit", f"https://api.github.com/repos/{repo}/git/trees/{PARIS_VERSION}?recursive=1")
        if tree["sha"] != PARIS_VERSION or tree["truncated"]:
            raise ValueError("unexpected tracking revision")
        for f in tree["tree"]:
            path=f["path"]
            if f["type"]=="blob" and (path=="README.md" or re.fullmatch(r"data/per_point_v2/ball_data_\d+\.json",path)):
                yield f"https://raw.githubusercontent.com/{repo}/{PARIS_VERSION}/{path}",key+"/"+path.split("/")[-1],f["size"],f["sha"]
        return
    if key=="rallybench":
        repo = "David-dsv/tennis-bounce-hit-benchmark"
        tree = metadata(key+"-tree", f"https://api.github.com/repos/{repo}/git/trees/{RALLY_VERSION}?recursive=1")
        if tree["sha"] != RALLY_VERSION or tree["truncated"]:
            raise ValueError("unexpected event study")
        for f in tree["tree"]:
            path=f["path"]
            if f["type"]=="blob" and (path in {"eval/manifest.json","README.md","LICENSE-DATA","SOURCES.md",
                                                    "annotation/PROTOCOL.md","data/POLICY.md"} or
                    re.fullmatch(r"(?:data/(?:fixtures|gt)|eval/(?:preds|expected))/[a-zA-Z0-9_.]+\.json",path)):
                yield f"https://raw.githubusercontent.com/{repo}/{RALLY_VERSION}/{path}",key+"/"+path,f["size"],f["sha"]
        return
    if key=="groningen":
        repo="MatKempeGroningen/WCSF_SolutionRoom"
        tree=metadata("groningen-tree",f"https://api.github.com/repos/{repo}/git/trees/{GRONINGEN}?recursive=1")
        if tree["sha"]!=GRONINGEN or tree["truncated"]:
            raise ValueError("match data revision mismatch")
        for f in tree["tree"]:
            path=f["path"]
            if path.endswith((".csv",".csv.zip"))or path=="README.md":
                name="home.csv" if "HOME TEAM" in path else "away.csv" if "AWAY TEAM" in path else path
                yield f"https://raw.githubusercontent.com/{repo}/{GRONINGEN}/{quote(path)}","groningen/"+name,f["size"],f["sha"]
        return
    if key == "acb":
        yield from acb_jobs()
        return
    if key == "sportsTrain":
        for url, name, size, sig in hf_files("sportsRoot"):
            if name in ("dataset/train.tar","splits_txt/train.txt"):
                yield url,key+"/"+name,size,sig
        return
    if key == "racket-frames":
        for url, name, size, sig in hf_files("rack"):
            if re.fullmatch(r"tennis/info/(train|val|test)_coco\.json", name):
                yield url, key+"/"+Path(name).name, size, sig
        return
    if key == "racket-splits":
        for url, name, size, sig in hf_files("rack"):
            if name in ("tennis/info/train.json", "tennis/info/val.json", "tennis/info/test.json",
                        "annotations/dataset_info.json", "README.md"):
                yield url, key+"/"+Path(name).name, size, sig
        return
    if key=="fieldmarks":
        yield ("https://cgv.cs.nthu.edu.tw/KpSFR_data/TS-WorldCup.zip",
               "fieldmarks/ts-worldcup.zip",615281886,"19da4f365b410e5b2520aaa24d8cfca3ad8e2b5b7d9219da8b1c000caa924eee")
        yield ("https://raw.githubusercontent.com/nhoma/nhoma.github.io/4c204105f2c9511ec071fde42c842784447c7578/data/soccer_data.tar.gz",
               "fieldmarks/worldcup14.tar.gz",58788328,"9fc403fd64b5a3dd8acda02f1a7b344f6c9b305b")
        for url,name,size,digest in hf_files("snCal"):
            if name=="test.zip":
                yield url,"fieldmarks/sn-test.zip",size,digest
        return
    if key=="yearbook":
        data="https://raw.githubusercontent.com/juho127/KBO/303b2353baf571717d588bb25865c6fdbb2bcda9/"
        yield data+"kbo_hitter_stats_2000_2025.json","yearbook/hitters.json",3440610,"8dc0d4c2ad07d075a6401a9a6f1de53789b8d281a072a2a0e37d86feedff791b"
        yield data+"kbo_pitcher_stats_2000_2025.json","yearbook/pitchers.json",2736964,"83f64a12321cfb4bdcf3379cef4e4e6443d9fb0711d3b6e2fc7e3f2baca51245"
        yield ("https://raw.githubusercontent.com/hnb0229/kbo-compare/d17e12cbbcc151e23f1375408d84f0bd79a22001/docs/index.html",
            "yearbook/season.txt",2030261,"5bbb58b66894f02d72618683dd7133637e1d186992e583470e67ee1ccb953db6")
        return
    if key in ("stats-doc","stats360","stats-lists","stats-more"):
        rev=HUDL
        tree=metadata("sb360","https://api.github.com/repos/hudl/open-data/git/trees/"+rev+"?recursive=1")
        if tree["sha"]!=rev or tree["truncated"]:
            raise ValueError("unexpected StatsBomb release")
        allowed={q["path"]for q in tree["tree"]if re.fullmatch(r"data/three-sixty/\d+\.json",q["path"])}
        allowed.update([p.replace("/three-sixty/","/events/")for p in allowed])
        if len(allowed)!=852:
            raise ValueError("incomplete 360 sample")
        additional=key in ("stats-lists","stats-more")
        if additional:
            matches={r["match_id"] for p in (RAW/"stats360/data/matches").glob("*/*.json")for r in json.loads(p.read_bytes())}
            if len(matches)!=3961:
                raise ValueError("restore stats-doc first")
        for f in tree["tree"]:
            p=f["path"]
            if f["type"]!="blob":
                continue
            if additional:
                take="lineups" if key=="stats-lists"else"events"
                if p.startswith("data/"+take+"/") and p not in allowed and int(Path(p).stem) in matches:
                    url="https://raw.githubusercontent.com/hudl/open-data/"+rev+"/"+quote(p)
                    yield url,"stats360/"+p,f["size"],f["sha"]
                continue
            include=p in ("README.md","LICENSE.pdf","data/competitions.json")or p.startswith(("doc/","img/","data/matches/"))
            if (key=="stats-doc"and include)or (key=="stats360"and p in allowed):
                url="https://raw.githubusercontent.com/hudl/open-data/"+rev+"/"+quote(p)
                yield url,"stats360/"+p,f["size"],f["sha"]
        return
    if key=="scorebook":
        rev="399d27b99322ff6b9a28d4910ac61e9bf140a9ca"
        tree=metadata("kboDataTree","https://api.github.com/repos/dentearl/kbo-data/git/trees/"+rev+"?recursive=1")
        if tree["sha"]!=rev or tree["truncated"]:
            raise ValueError("unexpected KBO source")
        for f in tree["tree"]:
            if f["type"]=="blob" and re.fullmatch(r"data/kbo/(202[3456]|metadata)\.json",f["path"]):
                url="https://raw.githubusercontent.com/dentearl/kbo-data/"+rev+"/"+f["path"]
                yield url,key+"/"+Path(f["path"]).name,f["size"],f["sha"]
        return
    if key=="sportvu":
        version="f7d4cf2c7e607029abfd5715a0d4073bedae328e"
        repo="linouk23/NBA-Player-Movements"
        tree=metadata("nbatr","https://api.github.com/repos/"+repo+"/git/trees/"+version+"?recursive=1")
        if tree["sha"]!=version or tree["truncated"]:
            raise ValueError("unexpected NBA archive")
        for f in tree["tree"]:
            if f["type"]=="blob" and re.fullmatch(r"data/2016\.NBA\.Raw\.SportVU\.Game\.Logs/[^/]+\.7z",f["path"]):
                url="https://raw.githubusercontent.com/"+repo+"/"+version+"/"+quote(f["path"])
                yield url,"sportvu/"+Path(f["path"]).name,f["size"],f["sha"]
        return
    if key=="cuts":
        spec="https://journals.plos.org/plosone/article/file?type=supplementary&id=10.1371/journal.pone.0281467.s0"
        for code,name,size,digest in [
            ("31","cutLabels",406380,"9a51521b19e01c18d482146261b03da72876f54ef0eafa22dd9f9aa98dd3a158"),
            ("06","spotFeed",12774,"bc4e9b678fbe171aa2f8d150c7dfd48c5824809d65a34b6999be627bfbd30867"),
            ("07","cutFeed",9713,"91ba780d1b6e5f4cf08c406c87093e8f6aafb63a4dd35a65b73c0095895b1d11")]:
            yield spec+code,name+".txt",size,digest
        return
    if key=='skill':
        repo='SkillCorner/opendata'
        tree=metadata('skillTree','https://api.github.com/repos/'+repo+'/git/trees/'+SKILL_VERSION+'?recursive=1')
        if tree['sha']!=SKILL_VERSION:raise ValueError('Unexpected snapshot')
        for f in tree['tree']:
            path=f['path']
            if f['type']!='blob' or not re.fullmatch(r'data/matches/\d+/\d+_(match.json|dynamic_events.csv|phases_of_play.csv|tracking_extrapolated.jsonl)',path):continue
            url='https://raw.githubusercontent.com/'+repo+'/'+SKILL_VERSION+'/'+path
            size,sig=f['size'],f['sha']
            if path.endswith('.jsonl') and size<180:
                with request(url) as r: pointer=r.read(512).decode()
                if hashlib.sha1(f"blob {size}\0".encode()+pointer.encode()).hexdigest()!=sig:raise ValueError('LFS metadata')
                size=int(re.search(r'size (\d+)',pointer)[1])
                sig=re.search(r'sha256:([0-9a-f]{64})',pointer)[1]
                url='https://media.githubusercontent.com/media/'+repo+'/'+SKILL_VERSION+'/'+path
            yield url,'skill/'+Path(path).name,size,sig
        return
    if key=='metrica3':
        data=metadata('metri','https://api.github.com/repos/metrica-sports/sample-data/contents/data/Sample_Game_3')
        for f in data:
            if not f['download_url'].startswith('https://raw.githubusercontent.com/metrica-sports/sample-data/'):raise ValueError('unexpected url')
            yield f['download_url'],'metrica3/'+f['name'],f['size'],f['sha']
        return
    if key=="proball":
        admin=("metadata.csv","dataset_info.json","LICENSE","README.md")
        items=list(hf_files(key))
        allowed=set(admin)
        for url,s,size,sig in items:
            if s=="metadata.csv"and fetch((url,key+"/"+s,size,sig))=="failed":
                raise ValueError("proball metadata")
        with (RAW/key/"metadata.csv").open(encoding="utf8",newline="") as handle:
            for row in csv.DictReader(handle):
                allowed.add(row["file_path"])
                if row["visibility"]=="visible":
                    allowed.add(row["file_path"][:-3]+"txt")
        if len(allowed)!=2338 or not allowed<={s for _,s,_,_ in items}:
            raise ValueError("unexpected broadcast set")
        for url,s,size,sig in items:
            if s in allowed:
                yield url,key+'/'+s,size,sig
        return
    for url,s,size,sig in hf_files(key):
        if key=="sportsRoot" and s in ("dataset/val.tar","splits_txt/football.txt","splits_txt/basketball.txt","splits_txt/val.txt","README.md"):name=s
        elif key=="tacdec" and s in ("LICENSE","README.md","labels.zip","videos.zip"):name=s
        elif key=="oslCl" and (s.startswith("test/") or s in ("checksums.sha256","README.md","reports/conversion.json")):name=s
        elif key=="kbo" and (s.startswith("v0/")or s=="README.md"):name=s
        elif key=='idsse' and s.endswith('.xml'):name=s
        elif key=='h3' and s in ('data/basketball_tracking.csv','data/images.tar.gz'):name=s
        elif key in ('basepitch','h2','ebi') and s.endswith('.zip'):name=s
        elif key in ('teambench','sbasket') and s.endswith(('.parquet','.json','.mp4')):name=s
        elif key=='boxball' and re.fullmatch(r'(images|labels)/(test|val)/[^/]+\.(jpg|txt)|metadata.csv|stats.json',s):name=s
        elif key=='rack':
            m=re.fullmatch(r'tennis/(?:all|videos)/match(\d+)(/csv/000_ball.csv|_000.mp4)',s)
            if not m or int(m[1]) in OLD_RACKET:continue
            name=f'{int(m[1]):04}'+('.csv' if s.endswith('.csv') else '.mp4')
        elif key=='ace' and re.fullmatch(r'data/rally_\d+/[\w-]+.npy',s):name=s[5:]
        else:continue
        yield url,key+'/'+name,size,sig

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('dataset')
    ap.add_argument('--include',default='.')
    ap.add_argument('--limit',type=int)
    ap.add_argument('--workers',type=int,choices=range(1,5),default=2)
    args=ap.parse_args()
    items=sorted((job for job in jobs(args.dataset) if re.search(args.include,job[1])),key=lambda job:job[1])[:args.limit]
    if not items:raise ValueError("No files selected")
    print('files',len(items),'bytes',sum(j[2] for j in items),flush=True)
    admin=ROOT/'out'
    admin.mkdir(exist_ok=True,parents=True)
    path=admin/(args.dataset+'-inputs.json')
    manifest={s:dict(url=url,size=size,digest=sig)for url,s,size,sig in items}
    path.write_text(json.dumps(manifest,indent=1)+'\n')
    statuses={}
    with concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        for i,k in enumerate(pool.map(fetch,items),1):
            statuses[k]=statuses.get(k,0)+1
            if i%20==0 or i==len(items):print('processed',i,'/',len(items),statuses,flush=True)
    if statuses.get('failed'):raise SystemExit(1)

if __name__=='__main__':main()

