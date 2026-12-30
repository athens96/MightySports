"""Package the report and reproducibility materials. Never include media, logs or model weights."""
from __future__ import annotations

import argparse
from collections import Counter
import importlib.util
from pathlib import Path
import platform
import re
import shutil
import zipfile

from common import HERE, OUT, ROOT, STUDIO, SOCCER, BASEBALL, file_hash, load, save
from verify_sources import read_inventory
import verify_bundle as verifier
import results_check

# Names for discarded or interrupted prototypes in the original local scratch space.
# Never accept a code mismatch for a study in the delivery.
SUPERSEDED = frozenset((
    "orb-score", "rally-rates", "tac-video", "tac-cues", "speed-window", "remote-score",
    "source-passes", "panorama-reference", "moment-transfer", "moment-alarm", "moment-score",
    "fifa-pages", "fifa-print", "block-inputs", "field-errors", "spatial-clocks", "restart-broadcast",
    "axes", "corner-actions", "response-direction", "receipt-clock",
))
EXTENSIONS = (".py", ".md", ".mjs", ".json", ".csv")
DELIVERY = STUDIO / verifier.DELIVERY
PACKAGE = STUDIO / "reports" / (verifier.EDITION + ".zip")
INDEX = STUDIO / verifier.INPUTS
REPORTS = (verifier.DELIVERY+"index.html", verifier.DELIVERY+"summary.json",
           "reports/MightySports-Football-Audit.html")
require = verifier.require


def entry(path):
    require(path.is_file() and not path.is_symlink(), "missing regular file " + path.name)
    return {"bytes": path.stat().st_size, "sha256": file_hash(path)}


def implementation_files():
    src = [p for p in HERE.iterdir() if p.is_file() and
           (p.suffix in EXTENSIONS or p.name=="requirements.txt") and not p.name.startswith(".")]
    src.extend(p for p in (HERE/"report").iterdir() if p.is_file() and
               (p.suffix==".js" or p.name in ("page.html","design.css")) and not p.name.startswith("."))
    result = {}
    for p in sorted(src):
        key=p.relative_to(STUDIO).as_posix()
        require(verifier.local_file(STUDIO,key)==p, "unknown source path")
        require(not re.search(rb"/(?:Users|var/folders)/[A-Za-z0-9_.-]+/",p.read_bytes()), "local path in " + key)
        result[key]=entry(p)
    return result


def programs():
    package=importlib.util.find_spec("rapidocr_onnxruntime")
    require(package and package.origin, "install the RapidOCR dependency")
    ocr=Path(package.origin).resolve().parent
    where={"studio":STUDIO, "soccer":SOCCER, "baseball":BASEBALL.parent, "rapidocr":ocr}
    items={
        "studio":("paths.py","package.json","package-lock.json","courts/*.py","courts/small-ball-v1.json",
                  "models/basketball-yolox-m-640.onnx","models/tennis-ball.onnx","tools/court_audit.py",
                  "tools/racket_audit.py","web/court*.mjs","web/court-geometry.json"),
        "soccer":("src/football/*.py","src/football/foot-contact-v1.json","web/*.mjs",
                  "models/*.onnx","tools/coordinate_match.py","package.json","package-lock.json"),
        "baseball":("broadcast/package.json","broadcast/package-lock.json","broadcast/public/*.mjs",
                    "broadcast/engine/*.mjs","broadcast/engine/jersey.onnx","broadcast/prepare-vision.mjs",
                    "broadcast/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm","broadcast/engine/roles.bin","broadcast/engine/ball.onnx",
                    "scripts/kbo*.py","src/bbvision/__init__.py","src/bbvision/field.py",
                    "src/bbvision/pitches.py","src/bbvision/physics.py","out/broadcast/models/rtmo-s.onnx","out/broadcast/models/movenet-multipose.onnx"),
        "rapidocr":("models/ch_PP-OCRv4_rec_infer.onnx","config.yaml"),
    }
    # Only names, lengths and hashes leave the source tree, never actual weights or binaries.
    seen={}
    for part,patterns in items.items():
        root=where[part]
        for p in patterns:
            files=sorted(root.glob(p))
            require(files, "missing dependency "+part+"/"+p)
            for f in files:
                rel=f.relative_to(root).as_posix()
                verifier.local_file(root,rel)
                key=verifier.safe(part+"/"+rel)
                if key not in seen:
                    seen[key]=entry(f)
    return seen


# Some methods also pin an earlier input inventory or a derived count table.
# Resolve these by experiment AND alias, never by searching arbitrary output folders.
STAGE_RECORDS={
    ("racket-codec","rv-auto-implementation.json"):"rv-auto-implementation.json",
    ("racket-codec-score","done.json"):"racket-codec/done.json",
    ("racket-recheck","pairs.json"):"racket-overlap-comparison/pairs.json",
    ("sideline-audit","report.json"):"sideline-match/report.json",
    ("sideline-images","calmarks-inputs.json"):"calmarks-inputs.json",
    ("sideline-images","gamestate-inputs.json"):"gamestate-inputs.json",
    ("sideline-images","report.json"):"marked-subjects/report.json",
    ("spacing-review","all.json"):"spacing-input/all.json",
}
STAGE_ROOT=verifier.DELIVERY+"stages/"


def stage_ref(study,name,digest):
    local=STAGE_RECORDS.get((study,name))
    if local is None:
        return None
    source=verifier.local_file(OUT,local)
    meta=entry(source)
    require(meta["sha256"]==digest and meta["bytes"]<2_000_000,"changed intermediate table "+local)
    raw=source.read_bytes()
    require(isinstance(verifier.parse(raw),dict) and not re.search(rb"/(?:Users|var/folders)/[A-Za-z0-9_.-]+/",raw),
            "unexpected stage data "+local)
    return STAGE_ROOT+local,meta


def stage_files(code):
    expected={STAGE_ROOT+name for name in STAGE_RECORDS.values()}
    selected={k for k in code if k.startswith(STAGE_ROOT)}
    require(expected==selected,"missing intermediate records")
    for member in sorted(selected):
        local=member.removeprefix(STAGE_ROOT)
        src=verifier.local_file(OUT,local)
        target=STUDIO/member
        require(target.resolve().is_relative_to(DELIVERY.resolve()) and not target.is_symlink(),"stage target")
        target.parent.mkdir(parents=True,exist_ok=True)
        temp=target.with_suffix(".partial")
        require(not temp.is_symlink(),"stage temporary path")
        shutil.copyfile(src,temp)
        require(entry(temp)==code[member],"changed intermediate while copying")
        temp.replace(target)


def experiments(code,dependencies):
    lookup={}
    for group,values in (("source",code),("program",dependencies)):
        for key,record in values.items():
            local=key if group=="source" else key.split("/",1)[1] if key.startswith("studio/") else Path(key).name
            lookup.setdefault((local,record["sha256"]),[]).append(key)
            if group=="program":
                part,rel=key.split("/",1)
                if part in ("soccer","baseball"):
                    lookup[(part+"-vision/"+rel,record["sha256"])]=[key]
    index={}
    unknown=[]
    for marker in sorted(OUT.glob("*-implementation.json")):
        study=marker.name.removesuffix("-implementation.json")
        if study in SUPERSEDED:
            continue
        names={}
        for name,digest in load(marker).items():
            approved=stage_ref(study,name,digest)
            if approved:
                record,meta=approved
                code[record]=meta
                names[name]=record
                continue
            refs=lookup.get((name,digest),[])
            if len(refs)!=1:
                unknown.append([study,name,digest[:12],len(refs)])
            else:
                names[name]=refs[0]
        index[study]=dict(guard=file_hash(marker),code=names)
    require(not unknown, "code not matched "+str(unknown[:12]))
    require(index and all(v["code"]for v in index.values()), "empty study markers")
    return index


def catalog():
    code=implementation_files()
    dependencies=programs()
    audits=experiments(code,dependencies)
    print(len(code),"sources,",len(dependencies),"program/model references,",len(audits),"stage records",flush=True)
    return code,dependencies,audits



def index():
    reference=ROOT/"inputs.json.gz"
    inventory=read_inventory(reference)
    counts=Counter(v["collection"] for v in inventory["inputs"].values())
    path=INDEX.with_suffix(".staging")
    require(not INDEX.is_symlink() and not path.is_symlink(),"unexpected inventory path")
    shutil.copyfile(reference,path)
    require(entry(path)==entry(reference),"failed inventory copy")
    path.replace(INDEX)
    return dict(files=inventory["count"],bytes=inventory["payloadBytes"],groups=dict(sorted(counts.items())))


def release_files():
    summary=load(DELIVERY/"summary.json")
    require(not summary.get("preview",True) and summary.get("missing")==[], "final run is not complete")
    results_check.verify_results(DELIVERY,summary)
    csvs=summary["files"]
    names=set(REPORTS)
    for name,n in csvs.items():
        require(re.fullmatch(r"[a-zA-Z0-9._-]+[.]csv",name) and type(n)is int and n>0,"unpublished CSV "+name)
        names.add(verifier.DELIVERY+"csv/"+name)
    require(set(csvs)=={p.name for p in (DELIVERY/"csv").glob("*.csv")},"unexpected CSVs in delivery")
    for name in REPORTS:
        if name.endswith(".html"):
            head=verifier.local_file(STUDIO,name).read_bytes()
            require(b"connect-src 'none'"in head and '검증 진행 중'.encode() not in head[:1200],
                    "preview or missing offline policy")
    return {name:entry(verifier.local_file(STUDIO,name))for name in sorted(names)}


def archive(root,target,doc):
    """All archive names come from the allowlist. Never recursively walk a project tree."""
    interim=target.with_suffix(".zip.partial")
    require(not interim.is_symlink() and not target.is_symlink(),"unexpected output path")
    with zipfile.ZipFile(interim,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=7)as z:
        for key in sorted([*doc["files"],verifier.RELEASE]):
            name=verifier.EDITION+"/"+verifier.safe(key)
            info=zipfile.ZipInfo(name)  # constant ZIP epoch for reproducible archives
            info.external_attr=0o100644<<16
            info.create_system=3
            info.compress_type=zipfile.ZIP_DEFLATED
            with verifier.local_file(root,key).open("rb") as src,z.open(info,"w")as dst:
                shutil.copyfileobj(src,dst,length=1<<20)
    require(verifier.verify(archive=interim)==doc,"unexpected archive contents")
    interim.replace(target)
    return entry(target)


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check-code",action="store_true",help="verify calculation records only, no release")
    opts=cli.parse_args()
    sources,dependencies,calculations=catalog()
    if opts.check_code:
        verifier.stages(dict(studies=calculations,files=sources,dependencies=dependencies))
        print("Verified all stage records")
        return
    outputs=release_files()
    stage_files(sources)
    materials=index()
    outputs[verifier.INPUTS]=entry(INDEX)
    doc=dict(edition=verifier.EDITION,version=1,environment=dict(python=platform.python_version(),
         arch=platform.machine(),system=platform.system()),inputs=materials,studies=calculations,
         files={**sources,**outputs},dependencies=dependencies)
    save(STUDIO/verifier.RELEASE,doc)
    require(verifier.verify(root=STUDIO)==doc,"unverified release")
    verifier.project(STUDIO,doc)
    data=archive(STUDIO,PACKAGE,doc)
    digest=PACKAGE.with_suffix(".zip.sha256")
    require(not digest.is_symlink(),"unexpected checksum path")
    digest.write_text(data["sha256"]+"  "+PACKAGE.name+"\n",encoding="ascii")
    print(PACKAGE.name,data,flush=True)


if __name__=="__main__":
    main()

