"""Recheck every input against the fixed manifests, including original TeamTrack CSVs."""
from __future__ import annotations
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse
import gzip
import hashlib
import json
import re
import zipfile
from urllib.parse import urlparse

from common import OUT,RAW,STUDIO,ROOT,file_hash,load,save
from fetch import fetch,metadata
import source_lists

SIZES={"rvexcluded":30,"euro19":19,"skextra":7,"posture":3,"retroextra":8,"pitchmotion":3,"retrobook":2,"mlbyt":19,"footpass":5,"probooks":32,"ballpos":1,"tracknet":1,"ace-rallies":838,"ace-shots":3621,"ace-serves":369,"snframes":400,"snclock":500,"samba":1,"tacsim":3,"panlinks":2,"fifa":129,"calmarks":3,"pnl":2,"pnl-layout":3,"nba-plays":1,"nba-shots":2,"archive360":7,"roledata":8,"panorama":15,"pitchwide":15,"gamestate":3,"broadcastmot":2,"parisdraw":1,"slam":23,"matchcharts":7,"hawkeye":1614,"reread":7,"metrica12":7,"ussf":2,"mart":5,"fjel":9,"fd":6,"openfootball":8,"wyscout":7,"stats-lists":3961,"stats-more":3535,"tacdec":4,"battery":2,"baseballcv":4,"soccertrack":285,"sportec":8,"paris25":314,"rallybench":42,"apidis":59,"apraw1":24,"apraw2":18,"apindex":1,"ebi":1,"h3":2,"groningen":6,"acb":63,"basepitch":1,"fieldmarks":3,"boxball":794,"cuts":3,"deep":1,"idsse":21,"kbo":6,"metrica3":3,
       "oslCl":6,"proball":2338,"rack":802,"racket-splits":5,"racket-frames":3,"scorebook":5,"skill":80,"sportsRoot":5,"sportsTrain":2,
       "sportvu":636,"yearbook":3,"stats-doc":90,"stats360":852,"teambench":39}
DEFAULT_MANIFEST=STUDIO/"reports/real-validation/inputs.json.gz"
ALLOWED={"www.dropbox.com","www.retrosheet.org","statsdmz.nba.com","www.fifatrainingcentre.com","github.com","drive.usercontent.google.com","wtafiles.wtatennis.com","ussf-ssac-23-soccer-gnn.s3.us-east-2.amazonaws.com","www.football-data.co.uk","ndownloader.figshare.com","data.balldatalab.com","cgv.cs.nthu.edu.tw","raw.githubusercontent.com","media.githubusercontent.com","journals.plos.org",
         "huggingface.co","www.kaggle.com","zenodo.org"}


def validate_relative(name,entry):
    p=Path(name)
    url=urlparse(entry["url"])
    if url.hostname=="github.com" or p.parts[:1]==("pnl",):
        if (name not in ("pnl/SV_kp","pnl/SV_lines") or entry["url"]!=
                "https://github.com/mguti97/PnLCalib/releases/download/v1.0.0/"+p.name):
            raise ValueError("unexpected weights source "+name)
    if (not name or name.startswith(("/","~")) or ".."in p.parts or "\\"in name or p.as_posix()!=name
            or url.scheme!="https"or url.hostname not in ALLOWED or url.username or url.password
            or (not re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}",entry["digest"]))):
        raise ValueError("unrecognized public input "+name)
    if p.parts[0]not in (set(SIZES)|{"cutFeed.txt","spotFeed.txt","cutLabels.txt","teamcsv"}):
        raise ValueError("unknown source folder "+name)
    if not (RAW/name).resolve().is_relative_to(RAW.resolve()):
        raise ValueError(name)


def digest(name,size,signature,md5=None):
    p=RAW/name
    if not p.is_file()or p.stat().st_size!=size:
        raise ValueError("missing or size mismatch "+name)
    sha256=hashlib.sha256()
    git=hashlib.sha1(f"blob {size}\0".encode()) if len(signature)==40 else None
    fig=hashlib.md5(usedforsecurity=False) if md5 else None
    with p.open("rb")as stream:
        while block:=stream.read(2*1024*1024):
            sha256.update(block)
            if git:
                git.update(block)
            if fig:
                fig.update(block)
    if (git or sha256).hexdigest()!=signature or (fig and fig.hexdigest()!=md5):
        raise ValueError("checksum mismatch "+name)
    return sha256.hexdigest()


def catalogued():
    src={}
    for tag,n in SIZES.items():
        rows=load(OUT/f"{tag}-inputs.json")
        if len(rows)!=n or set(rows)&set(src):
            raise ValueError("unexpected inventory "+tag)
        for path,r in rows.items():
            src[path]=dict(r,collection=tag)
    team=load(OUT/"team-reference.json")
    if len(team)!=34:
        raise ValueError("team count")
    for seq,q in team.items():
        key=f"teamcsv/{seq}.csv"
        p=RAW/key
        if f"{zipfile.crc32(p.read_bytes()):08x}"!=q["crc32"]:
            raise ValueError("team CRC")
        src[key]=dict(size=p.stat().st_size,url=q["url"],digest=q["sha256"],collection="teamcsv",
                      member=q["source"],crc=q["crc32"])
    rec=metadata("figsource","https://api.figshare.com/v2/articles/28196177/versions/1")
    if rec["doi"]!="10.6084/m9.figshare.28196177.v1"or len(rec["files"])!=21:
        raise ValueError("DFL reference edition")
    for r in rec["files"]:
        item=src["idsse/"+r["name"]]
        if r["size"]!=item["size"]:
            raise ValueError("DFL size")
        item.update(figshare=r["computed_md5"])
    for aid,v in [(11743818,1),(11743836,1),(7765196,3),(7765310,3),(7765316,4),(7770422,1),(7770599,1)]:
        rec=metadata(f"wys-{aid}",f"https://api.figshare.com/v2/articles/{aid}/versions/{v}")
        if rec["doi"]!=f"10.6084/m9.figshare.{aid}.v{v}" or len(rec["files"])!=1:
            raise ValueError("Pappalardo reference edition")
        f=rec["files"][0]
        item=src["wyscout/"+f["name"]]
        if f["size"]!=item["size"] or f["download_url"]!=item["url"] or f["computed_md5"]!=f["supplied_md5"]:
            raise ValueError("Wyscout source mismatch")
        item.update(figshare=f["computed_md5"])
    return src


def audit():
    items=catalogued()
    totals=Counter()
    for name,r in sorted(items.items()):
        validate_relative(name,r)
        r["sha256"]=digest(name,r["size"],r["digest"],r.get("figshare"))
        totals[r["collection"]]+=r["size"]
        if r["size"]>300_000_000:
            print("verified",name,r["size"],flush=True)
    out=ROOT/'inputs.json.gz'
    obj=dict(version=1,payloadBytes=sum(totals.values()),count=len(items),groupBytes=dict(totals),inputs=items)
    grouped={tag:{}for tag in ALL_GROUPS}
    for name,row in items.items():
        grouped[row["collection"]][name]=row
    layouts={}
    for tag,selection in grouped.items():
        layouts[tag]=source_lists.description(OUT/source_lists.filename(tag))
        source_lists.build(tag,selection,layouts[tag])
    obj["lists"]=layouts
    raw=json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode("utf8")
    tmp=out.with_suffix(".staging")
    tmp.write_bytes(gzip.compress(raw,compresslevel=7,mtime=0))
    tmp.replace(out)
    print("inventory",len(items),sum(totals.values()),file_hash(out),flush=True)
    return out


ALL_GROUPS={**SIZES,"teamcsv":34}


def read_inventory(manifest):
    ref=json.loads(gzip.decompress(manifest.read_bytes()))
    if ref["version"]!=1 or ref["count"]!=sum(ALL_GROUPS.values()):
        raise ValueError("different manifest edition")
    items=ref["inputs"]
    if len(items)!=ref["count"] or Counter(q["collection"] for q in items.values())!=ALL_GROUPS:
        raise ValueError("unexpected source groups")
    totals=Counter()
    for name,q in items.items():
        validate_relative(name,q)
        # A zero-byte YOLO file is valid negative evidence in the smartphone set.
        if q["size"]==0 and not (name.startswith("boxball/labels/test/") and name.endswith(".txt")):
            raise ValueError("unexpected empty input "+name)
        if type(q["size"]) is not int or q["size"]<0 or not re.fullmatch("[0-9a-f]{64}",q["sha256"]):
            raise ValueError("invalid size or digest "+name)
        totals[q["collection"]]+=q["size"]
    if "lists" in ref and set(ref["lists"])!=set(ALL_GROUPS):
        raise ValueError("wrong source lists")
    if ref["groupBytes"]!=totals or ref["payloadBytes"]!=sum(totals.values()):
        raise ValueError("unexpected byte counts")
    return ref


def clasico_inputs(manifest,download,workers):
    """When run alone, the two-game comparison does not require thousands of unrelated fixtures."""
    files={"euro19/data/matches.json","stats360/data/matches/11/42.json"}
    for key,ref in (("2841","303596"),("3442","303470")):
        files.update(f"euro19/data/matches/{key}/{name}.json"for name in ("match_data","structured_data"))
        files.update(f"stats360/data/{name}/{ref}.json"for name in ("events","lineups"))
    inv=read_inventory(manifest)["inputs"]
    items=[(inv[f],f)for f in sorted(files)]
    if download:
        with ThreadPoolExecutor(workers)as pool:
            reqs=[(r["url"],name,r["size"],r["digest"])for r,name in items]
            if "failed" in list(pool.map(fetch,reqs)):
                raise RuntimeError("incomplete two-game selection")
    for r,name in items:
        if digest(name,r["size"],r["digest"])!=r["sha256"]:
            raise ValueError("local SHA-256 mismatch "+name)
    print("verified clasico",len(files),sum(r["size"]for r,_ in items),flush=True)


def verify_local(groups,manifest,write_lists=False):
    """No network access. Optionally repopulate the per-study input lists after a manual restore."""
    ref=read_inventory(manifest)
    for tag in groups:
        selection={path:q for path,q in ref["inputs"].items() if q["collection"]==tag}
        for path,q in selection.items():
            if digest(path,q["size"],q["digest"],q.get("figshare"))!=q["sha256"]:
                raise ValueError("local SHA-256 mismatch "+path)
            if tag=="teamcsv" and f"{zipfile.crc32((RAW/path).read_bytes()):08x}"!=q["crc"]:
                raise ValueError("TeamTrack CRC mismatch "+path)
        if write_lists:
            source_lists.write(OUT,tag,selection,ref.get("lists",{}).get(tag))
        print("verified locally",tag,len(selection),ref["groupBytes"][tag],flush=True)


def restore_many(groups,manifest,workers):
    """Combine large lists of Git blobs in a single stream when the full edition is requested."""
    ref=read_inventory(manifest)
    batch={"stats-more","stats-lists","stats360"}
    source_bundle=batch.issubset(groups)
    selected={}
    if source_bundle:
        from stats_bundle import stream
        inputs=ref["inputs"]
        selected={p:r for p,r in inputs.items()if r["collection"]in batch}
        stream(selected.items())
        for tag in sorted(batch):
            picked={p:{k:r[k]for k in ("url","size","digest")}for p,r in selected.items()if r["collection"]==tag}
            if len(picked)!=SIZES[tag]:raise ValueError("incomplete "+tag)
            save(OUT/f"{tag}-inputs.json",picked)
    for tag in groups:
        if not source_bundle or tag not in batch:
            restore(tag,manifest,workers)
        if "lists" in ref:
            items={k:v for k,v in ref["inputs"].items()if v["collection"]==tag}
            source_lists.write(OUT,tag,items,ref["lists"][tag])


def restore(tag,manifest,workers):
    # Names and hostnames are checked before rediscovering or fetching a source.
    inputs=read_inventory(manifest)["inputs"]
    if tag=="teamcsv":
        # Retrieve only the named annotations, with CRC check, via original ZIP ranges.
        import all_csv
        all_csv.main()
        for k,r in inputs.items():
            if r["collection"]==tag:
                if digest(k,r["size"],r["digest"])!=r["sha256"]:
                    raise ValueError("CSV mismatch")
        return
    selected={p:r for p,r in inputs.items() if r["collection"]==tag}
    if len(selected)!=SIZES[tag]:
        raise ValueError("incomplete selection")
    if tag=="pitchmotion":
        from pitchmotion_source import restore as bundle
        bundle(selected)
        return
    if tag=="samba":
        from samba_source import restore as graph_archive
        graph_archive(selected)
        return
    if tag=="tacsim":
        from tacsim_files import restore as archives
        archives(selected)
        return
    if tag=="panorama":
        from panorama_source import restore as annotations
        annotations(selected,workers)
        return
    if tag=="hawkeye":
        from hawkeye_source import unpack
        unpack(selected)
        save(OUT/f"{tag}-inputs.json",{p:{k:r[k]for k in ("url","size","digest")}for p,r in selected.items()})
        return
    if tag=="ussf":
        from ussf_fetch import SOURCE,get
        pinned=dict(get(k,True)for k in SOURCE)
        if {k:v["digest"]for k,v in pinned.items()}!={p:r["sha256"]for p,r in selected.items()}:
            raise ValueError("different USSF edition")
        save(OUT/f"{tag}-inputs.json",pinned)
        print("verified",tag,len(pinned),flush=True)
        return
    pace = tag.startswith("ace-")
    def accept(item):
        import time
        p,r=item
        started=time.monotonic()
        # The local SHA-256 also covers the sources that publish Git blob IDs.
        status=fetch((r["url"],p,r["size"],r["sha256"]))
        if status=="failed":
            raise ValueError("could not reproduce "+p)
        if pace and status!="reused":
            time.sleep(max(0,.64-(time.monotonic()-started)))
    with ThreadPoolExecutor(min(workers,2) if pace else workers)as pool:
        for i,_ in enumerate(pool.map(accept,sorted(selected.items())),1):
            if not i%50 or i==len(selected):
                print(tag,i,"/",len(selected),flush=True)
    save(OUT/f"{tag}-inputs.json",{p:{k:r[k]for k in ("url","size","digest")}for p,r in selected.items()})


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    modes=cli.add_mutually_exclusive_group()
    modes.add_argument("--restore",nargs="+",choices=ALL_GROUPS)
    modes.add_argument("--verify",nargs="*",choices=ALL_GROUPS,help="offline local check; no names checks all groups")
    cli.add_argument("--manifest",type=Path,default=DEFAULT_MANIFEST)
    cli.add_argument("--workers",type=int,choices=range(1,5),default=2)
    opts=cli.parse_args()
    if opts.verify is not None:
        verify_local(opts.verify or ALL_GROUPS,opts.manifest)
    elif opts.restore:
        restore_many(opts.restore,opts.manifest,opts.workers)
    else:
        audit()
