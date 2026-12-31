"""Feed only the chosen clocks to the application's visual interpolation and smoothing."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import tempfile
import time

import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
import feeds

TAG="field-play"
ARMS=("linear","edge","buffer","review")
SPEEDS=(5,10)
HALVES=(1,2)
WEB=SOCCER/"web"


def require(ok,note):
    if not ok:raise ValueError("Motion test: "+note)


def keys():
    batch=[k for k in feeds.games()if feeds.source(k) in ("metrica","dfl")]
    require(len(batch)==8 and len(set(batch))==8,"8 high-rate feeds")
    return batch


# Parse static imports and re-exports without executing the modules.
MODULES="""
import {readFileSync,realpathSync} from 'node:fs'
import {SourceTextModule} from 'node:vm'
import {join,sep} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const web=process.argv[2], shared=join(web,'../../web')
const files=new Set(['motion','pitch','match'].map(name=>join(web,name+'.mjs')))
for(const file of files){
  if(![web,shared].some(dir=>file.startsWith(dir+sep)) ||
     !file.endsWith('.mjs') || realpathSync(file)!==file)
    throw Error('Unexpected field module: '+file)
  const mod=new SourceTextModule(readFileSync(file,'utf8'),{identifier:file})
  for(const spec of mod.dependencySpecifiers){
    if(spec.startsWith('node:'))continue
    if(!spec.startsWith('./') && !spec.startsWith('../'))
      throw Error('Expected a relative field import: '+spec)
    files.add(fileURLToPath(new URL(spec,pathToFileURL(file))))
  }
}
console.log(JSON.stringify([...files]))
"""


def modules():
    output=subprocess.check_output(["node","--experimental-vm-modules","--no-warnings",
                                    "--input-type=module","-",WEB],input=MODULES,text=True)
    return [Path(name) for name in json.loads(output)]


def guarded_modules():
    # Keep the existing soccer sources in the manifest as well.
    return sorted(set(WEB.glob("*.mjs")).union(modules()))


def version():
    return guard(TAG,[HERE/n for n in ("feeds.py","MOTION_PLAYBACK.md","field_play.py","field_play.mjs")]+
                 guarded_modules())


def identity(key,code):
    return dict(code=code,game=key,metadata=file_hash(feeds.BASE/(key+".json")),
                xy=file_hash(feeds.BASE/(key+".npz")))


def name(key,hz,half):
    return key+"-"+str(hz)+"-"+str(half)


def path(key,hz,half):
    return CACHE/TAG/(name(key,hz,half)+".raw")


def receipt(key,hz,half):
    return OUT/TAG/(name(key,hz,half)+".json")


def records(key,half):
    require(half in HALVES and feeds.source(key)!="skill","period sample")
    meta=load(feeds.BASE/(key+".json"))
    with np.load(feeds.BASE/(key+".npz"),allow_pickle=False)as src:
        mask=src["period"]==half
        xy=src["xy"][mask]
        t=src["t"][mask].astype("<f8")
    require(meta["rate"]==25 and len(t)==meta["halves"][half-1] and
            np.allclose(np.diff(t),.04,rtol=0,atol=1.e-7),"complete 25Hz period")
    require(xy.shape==(len(t),len(meta["players"])+1,2) and
            np.array_equal(np.isnan(xy[:,:,0]),np.isnan(xy[:,:,1])) and not np.isinf(xy).any(),"reference axes")
    return dict(clock=t,reference=xy,slots=[None]+[[p["side"],"keeper"if p["keeper"]else "player"]
                               for p in meta["players"]],title=meta["title"])


def select(t,hz):
    require(hz in SPEEDS and np.all(np.diff(t)>0),"monotonic clock")
    slots=np.floor(t*hz+1e-6).astype("i8")
    selected=np.flatnonzero(np.r_[True,np.diff(slots)>0]).astype("<i4")
    require(np.all(np.diff(slots[selected])==1), "skipped input slots")
    return selected


def expected(dataset,hz):
    t=dataset["clock"]
    shape=(len(t),len(ARMS),len(dataset["slots"]),4)
    slots=select(t,hz)
    return slots,shape


def send(folder,dataset,hz,half):
    keep,shape=expected(dataset,hz)
    save(folder/"meta.json",dict(fps=hz,half=half,slots=dataset["slots"]))
    dataset["clock"].tofile(folder/"clock")
    np.round(dataset["reference"][keep].astype("<f8"),3).tofile(folder/"input")
    keep.tofile(folder/"selected")
    target=folder/"pred"
    result=subprocess.run(["node",HERE/"field_play.mjs",WEB,folder,target],
                          stdout=subprocess.PIPE,text=True,check=True)
    doc=json.loads(result.stdout)
    require(doc["probes"]>0 and doc==dict(frames=len(dataset["clock"]),observed=len(keep),
            bodies=shape[2]-1,probes=doc["probes"],arms=list(ARMS),fields=shape[-1],half=half,fps=hz),
            "output structure")
    require(target.stat().st_size==4*int(np.prod(shape)), "bytes")
    return doc,target,shape


def validate(p):
    for lower in range(0,len(p),1024):
        a=p[lower:lower+1024]
        alpha=a[:,:,:,2]
        flags=a[:,:,:,3]
        require(np.isfinite(a).all() and np.all((alpha>=0)&(alpha<=1)) and
                np.all((flags>=0)&(flags<=3)&(flags==np.floor(flags))) and np.all(a[alpha==0]==0) and
                np.all(a[:,0,:,3]==0) and np.all((a[:,0,:,2]==0)|(a[:,0,:,2]==1)),"position stream")


def read(key,hz,half,data,source,check_bytes=True):
    mark=load(receipt(key,hz,half))
    selected,shape=expected(data,hz)
    target=path(key,hz,half)
    require(mark["signature"]==source and tuple(mark["shape"])==shape and mark["observed"]==len(selected)
            and mark["half"]==half and mark["fps"]==hz and mark["frames"]==shape[0]
            and mark["arms"]==list(ARMS) and mark["probes"]>=30 and
            target.stat().st_size==4*int(np.prod(shape)), "source identity")
    if check_bytes:
        require(file_hash(target)==mark["digest"],"prediction data changed")
    predictions=np.memmap(target,mode="r",dtype="<f4",shape=shape)
    return mark,predictions


def calculate(key,hz,half,data,source):
    mark=receipt(key,hz,half)
    if not mark.exists():
        dest=path(key,hz,half)
        dest.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest.parent,prefix="replay-")as sub:
            summary,temp,shape=send(Path(sub),data,hz,half)
            observations=np.memmap(temp,dtype="<f4",mode="r",shape=shape)
            validate(observations)
            del observations
            sig=file_hash(temp)
            require(not dest.is_symlink() and not mark.is_symlink(),"regular files")
            if dest.exists():
                require(file_hash(dest)==sig,"incomplete cache with other content")
            else:
                temp.replace(dest)
            save(mark,dict(signature=source,digest=sig,shape=shape,**summary))
    report,_=read(key,hz,half,data,source)
    return report


def run(chosen,periods,speeds):
    rev=version()
    start=time.monotonic()
    for key in chosen:
        require(key in keys(),"invalid 25Hz sample")
        source=identity(key,rev)
        for half in periods:
            data=records(key,half)
            for hz in speeds:
                doc=calculate(key,hz,half,data,source)
                print(key,"period",half,"Hz",hz,doc["observed"],doc["frames"],doc["probes"],
                      round(time.monotonic()-start,2),flush=True)
        require(version()==rev and identity(key,rev)==source,"implementation changed")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--key",action="append")
    cli.add_argument("--half",action="append",type=int,choices=HALVES)
    cli.add_argument("--hz",action="append",type=int,choices=SPEEDS)
    options=cli.parse_args()
    run(options.key or keys(),options.half or HALVES,options.hz or SPEEDS)

