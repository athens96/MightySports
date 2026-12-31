"""Isolate one floating-point threshold in a temporary, unmodified-dependency checkout."""
from __future__ import annotations

import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

import numpy as np

from common import HERE, OUT, CACHE, guard, file_hash, load, save
import field_play as p
from field_play import require

TAG="field-border"
BEFORE="next.t - f.t > 1.2 / r.fps"
AFTER=BEFORE+" + 1e-8"
STEPS=(0,1,2,3,4,5,6,7,8,9,10)


def version():
    return guard(TAG,[HERE/q for q in ("field_clock.py","field_play.py","field_play.mjs","CLOCK_BOUNDARY.md")]+
                 p.guarded_modules())


def modified(root):
    require(not root.is_symlink() and not any(root.iterdir()),"fresh temporary root")
    project=p.WEB.parents[1]
    for path in p.modules():
        dest=root/path.relative_to(project)
        dest.parent.mkdir(parents=True,exist_ok=True)
        if path==p.WEB/"pitch.mjs":
            txt=path.read_bytes()
            require(txt.count(BEFORE.encode())==1,"interpolation condition")
            dest.write_bytes(txt.replace(BEFORE.encode(),AFTER.encode()))
        else:
            shutil.copyfile(path,dest)
            require(file_hash(path)==file_hash(dest),"dependencies unchanged")
    return root/p.WEB.relative_to(project)


CONTROL="""
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const [before,after]=await Promise.all(process.argv.slice(2).map(p=>import(pathToFileURL(p).href)))
const frame=(t,x,scene=1)=>({t,state:'play',scene,p:[[1,'H','player',x,0,0,0,x,0]],b:[x,0,1,'coordinates',x,0],map:true})
let tests=0
for(const start of [0,1,2,12.5,1000,1001,1999,2000,3590,5400,7199]){
 for(const span of [.08,.12,.120001,.16]){
  for(const kind of ['same','other','excluded']){
   const r={frames:[frame(start,0),frame(start+span,5,kind==='other'?2:1)],settings:{start,end:start+1},fps:10,info:{sampleWidth:1050}}
   const ed={skip:kind==='excluded'?[[start+.02,start+.04]]:[]}
   const t=start+.06
   for(const [version,mod] of [before,after].entries()){
     const f=mod.interpolate(r,ed,t)
     if(kind==='excluded')assert.equal(f.state,'skip')
     else if(span>.12 || kind==='other')assert.equal(f.b[4],0)
     else if(version===1||span<.12){
       if(span===.12)assert.ok(Math.abs(f.b[4]-2.5)<1e-8)
       assert.ok(f.b[4]>0)
     }
     tests++
   }
  }
 }
}
console.log(tests)
"""


def controls(folder):
    proc=subprocess.run(["node","--input-type=module","-",p.WEB/"pitch.mjs",folder/"pitch.mjs"],
                        input=CONTROL,stdout=subprocess.PIPE,text=True,check=True)
    n=int(proc.stdout)
    require(n==len(STEPS)*4*3*2,"time and skip controls")
    return n


def runner(base):
    # Reuse the exact sampling, coordinate conversion and plain positions from the pre-existing runner.
    code=(HERE/"field_play.mjs").read_text()
    begin=code.index("const source=make(samples)")
    func=code.index("function writeAt")
    end=code.index("const mark=v=>")
    require(begin<func<end,"motion runner boundaries")
    segment=code[:begin]+"\nconst fields=4,span=fields*slots.length\n"+code[func:end]
    segment+="""
const source=make(samples)
const fd=openSync(destination,'wx')
const values=new Float32Array(clock.length*span)
try{
  for(let i=0;i<clock.length;i++)plain(values,i*span,source,clock[i])
  const bytes=Buffer.from(values.buffer)
  let start=0
  while(start<bytes.length){
    const n=writeSync(fd,bytes,start,bytes.length-start)
    assert.ok(n>0)
    start+=n
  }
}finally{closeSync(fd)}
"""
    dest=base/"clock-test.mjs"
    dest.write_text(segment)
    return dest


def path(key,hz,half):
    return CACHE/TAG/(p.name(key,hz,half)+".raw")


def receipt(key,hz,half):
    return OUT/TAG/(p.name(key,hz,half)+".json")


def identity(key,hz,half,code):
    return dict(code=code,source=file_hash(p.receipt(key,hz,half)),game=key,hz=hz,half=half)


def corrected(base,dest,data,hz,half):
    raw,clock=data["reference"],data["clock"]
    chosen=p.select(clock,hz)
    with tempfile.TemporaryDirectory(dir=dest.parent,prefix="check-")as folder:
        work=Path(folder)
        save(work/"meta.json",dict(fps=hz,half=half,slots=data["slots"]))
        clock.tofile(work/"clock")
        np.round(raw[chosen].astype("<f8"),3).tofile(work/"input")
        chosen.tofile(work/"selected")
        temp=work/"pred"
        subprocess.run(["node",base/"clock-test.mjs",base,work,temp],check=True)
        require(temp.stat().st_size==len(clock)*len(data["slots"])*16,"bytes")
        require(not dest.exists() and not dest.is_symlink(),"new clock output")
        temp.replace(dest)


def verify(data,hz,plain,fixed):
    t=data["clock"]
    chosen=p.select(t,hz)
    sq=np.searchsorted(chosen,np.arange(len(t)),side="right")-1
    left,right=chosen[sq],chosen[np.minimum(sq+1,len(chosen)-1)]
    miss=(t[right]-t[left]>1.2/hz)&(left!=np.arange(len(t)))
    require(np.all(np.isclose(t[right[miss]]-t[left[miss]],.12,rtol=0,atol=1.e-8)) and
        (hz==10 or not miss.any()),"only true border times")
    require(np.isfinite(fixed).all() and np.array_equal(plain[:,:,2:],fixed[:,:,2:]),"visibility changed")
    changed=np.any(plain[:,:,:2]!=fixed[:,:,:2],axis=-1)
    require(not changed[~miss].any(),"unexpected modifications")
    require(np.array_equal(plain[miss],plain[left[miss]]),"earlier sample held")
    difference=np.linalg.norm(plain[miss,:,:2].astype("f8")-fixed[miss,:,:2],axis=2)
    delta=difference>=.00001
    return dict(skipped=int(miss.sum()),changed=int(delta.any(axis=1).sum()),
                ball=int(delta[:,0].sum()),players=int(delta[:,1:].sum()))


def fixed_view(key,hz,half,data):
    shp=(*data["reference"].shape[:-1],4)
    f=path(key,hz,half)
    require(f.stat().st_size==int(np.prod(shp))*4,"stored shape")
    return np.memmap(f,dtype="<f4",mode="r",shape=shp)


def read(key,hz,half,data,code):
    q=load(receipt(key,hz,half))
    require(q["signature"]==identity(key,hz,half,code) and
            file_hash(path(key,hz,half))==q["digest"], "comparison receipt")
    return q,fixed_view(key,hz,half,data)


def run(keys,early):
    start=time.monotonic()
    code=version()
    original=p.version()
    (CACHE/TAG).mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE/TAG)as folder:
        base=modified(Path(folder))
        runner(base)
        checks=controls(base)
        print("checks",checks,flush=True)
        for key in keys:
            require(key in p.keys(),"game")
            sig=p.identity(key,original)
            for half in p.HALVES:
                if early and not any(p.receipt(key,hz,half).is_file()for hz in p.SPEEDS):
                    continue
                data=p.records(key,half)
                for hz in p.SPEEDS:
                    if early and not p.receipt(key,hz,half).is_file():continue
                    q,x=p.read(key,hz,half,data,sig)
                    out=path(key,hz,half)
                    where=receipt(key,hz,half)
                    if not where.exists():
                        stamp=identity(key,hz,half,code)
                        if not out.exists():
                            corrected(base,out,data,hz,half)
                        fixed=fixed_view(key,hz,half,data)
                        stats=verify(data,hz,x[:,0],fixed)
                        save(where,dict(signature=stamp,controls=checks,digest=file_hash(out),stats=stats))
                    saved,_=read(key,hz,half,data,code)
                    print(key,hz,half,saved["stats"],round(time.monotonic()-start,2),flush=True)
    require(version()==code and original==p.version(),"source changed")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--early",action="store_true")
    cli.add_argument("--key",action="append")
    args=cli.parse_args()
    run(args.key or p.keys(),args.early)

