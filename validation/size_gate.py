"""Collect the only input to the follow-up rule, maximum displayed person height."""
import time
import cv2 as cv
import basket_scale as scale
from common import HERE,CACHE,load,save,guard

KEY="basket-height"


def selected(tracks):
    return max((q["h"]for q in tracks),default=0)>=.5


def main():
    cv.setNumThreads(1)
    version=guard(KEY,[HERE/"size_gate.py",HERE/"SIZE_GATE.md",HERE/"basket_scale.py",
                       HERE/"basket_close.py"])
    nets=scale.Networks()
    cfg=scale.Settings.from_dict(dict(sport="basketball",mode="auto",camera="follow"))
    start=time.monotonic()
    for key in ("near","remote"):
        for i,(name,image)in enumerate(scale.frames(key),1):
            f=name.replace("/","_")+".json"
            path=CACHE/KEY/key/f
            ref=load(CACHE/scale.KEY/key/f)
            if path.exists():
                assert load(path)["version"]==version
                continue
            obs=scale.Session(cfg,nets).step(image,0.)
            assert scale.origin.packet(obs)=={k:ref["auto"][k]for k in ("ball","status","people")}
            heights=[q["h"]for q in obs["players"]]
            save(path,dict(version=version,name=name,heights=heights))
            if i%60==0 or i in (1,70,364):
                print(key,i,round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    main()
