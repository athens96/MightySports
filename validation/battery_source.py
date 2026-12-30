"""Check BaseballCV's publicly indexed pitcher, hitter and catcher archive."""
from common import OUT,load,save
import diamond_source as src

TAG="battery"
SIZE=1417498049

if __name__=="__main__":
    src.JOBS["phc"]=("yolo",SIZE)
    src.TAG=TAG
    result=src.acquire("phc")
    dest=OUT/(TAG+"-inputs.json")
    if dest.exists()and load(dest)!=result:
        raise ValueError("source archive changed")
    save(dest,result)

