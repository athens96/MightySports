"""Controlled role diagnostic. No KPI, possession or phase labels available to the JS runner."""
from __future__ import annotations
import json
import subprocess
import tempfile
from collections import Counter
import numpy as np

from common import HERE,SOCCER,load,save,guard,file_hash
from groningen_replay import WEB_FILES,INDEX,BOX,RATES,destination,record,frames,CoordinateLog


def role_path(hz,h):
    return BOX/"roles"/f"{hz}-{h}.json"


def role_run(index,h,hz):
    rows=list(frames(index,h,hz))
    play=CoordinateLog(hz)
    for f in rows:
        play.step(f)
    events=[dict(e,id=f"g{h}-{i}")for i,e in enumerate(play.events)]
    data=record(dict(title="Groningen",directions=[1,1]),hz,rows,events)
    with tempfile.TemporaryFile(dir=BOX)as stream:
        stream.write(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode())
        stream.seek(0)
        output=json.loads(subprocess.check_output(
            ["node",str(HERE/"groningen_roles.mjs"),str(SOCCER/"web")],stdin=stream,timeout=600))
    first=load(destination(hz,h,False))
    assert first["owners"]==[r["owner"]for r in rows]
    assert [q["base"]for q in output["normal"]]==first["changes"]
    assert len(output["roles"])==2 and all(q["lead"]>=25 for q in output["roles"])
    assert {q["id"]for q in output["roles"]}=={888778,95573}
    keys=lambda key:[tuple(z["base"][field] for field in ("scene","id","side","t","known","track","other"))
                     for z in output[key]]
    assert keys("normal")==keys("keeper")
    return output


def main():
    version=guard("groningen-roles",[SOCCER/f"web/{name}.mjs"for name in WEB_FILES]+[
        HERE/"groningen_replay.py",HERE/"groningen_roles.py",HERE/"groningen_roles.mjs",HERE/"KEEPER.md"])
    with np.load(INDEX)as f:
        data=dict(f)
    for hz in RATES:
        for h in (1,2):
            path=role_path(hz,h)
            before=file_hash(destination(hz,h,False))
            if path.exists():
                old=load(path)
                assert old["version"]==version and old["source"]==before
                continue
            q=role_run(data,h,hz)
            save(path,dict(version=version,source=before,**q))
            print(hz,h,[(tag,dict(Counter(z["base"]["status"]for z in q[tag])))for tag in ("normal","keeper")],flush=True)


if __name__=="__main__":
    main()
