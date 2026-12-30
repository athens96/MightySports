"""Display only the first image of each TS test sequence, with marginal pixel rulers."""
from __future__ import annotations

import argparse
import json
import subprocess
from zipfile import ZipFile

import cv2 as cv
import numpy as np

from common import ROOT, SOCCER
from field import TS, test_sequences, picture


def options():
    module = (SOCCER / "web/landmarks.mjs").as_uri()
    command = "import {points} from " + json.dumps(module) + ";console.log(JSON.stringify(points))"
    points = json.loads(subprocess.check_output(["node","--input-type=module","-e",command]))
    if len(points) != 33:
        raise ValueError("pitch mark menu")
    return points


def ticks(img, left=0, top=0, scale=1):
    h,w = img.shape[:2]
    ysize,xsize = int(h*scale), int(w*scale)
    arr = np.full((ysize + 48,xsize + 76,3),27,np.uint8)
    arr[24:24+ysize,38:38+xsize] = cv.resize(img,(xsize,ysize),interpolation=cv.INTER_CUBIC)
    for i in range(0,w,10):
        x = int(i*scale)+38
        if (left+i)%50 == 0:
            for y in (14,ysize+46):
                cv.putText(arr,str(left+i),(x-10,y),0,.36,(240,240,245),1,cv.LINE_AA)
        for y,d in ((23,-1),(ysize+24,1)):
            cv.line(arr,(x,y),(x,y+d*(7 if (left+i)%50 == 0 else 3)),(138,194,255))
    for j in range(0,h,10):
        y = int(j*scale)+24
        if (top+j)%50 == 0:
            for x in (0,xsize+50):
                cv.putText(arr,str(top+j),(x,y+4),0,.36,(240,240,245),1,cv.LINE_AA)
        for x,d in ((37,-1),(xsize+38,1)):
            cv.line(arr,(x,y),(x+d*(7 if (top+j)%50 == 0 else 3),y),(138,194,255))
    return arr


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("which", type=int, choices=range(10))
    parser.add_argument("--focus", type=int, nargs=4, default=(0,0,1280,720))
    parser.add_argument("--scale", type=int, choices=range(1,4), default=1)
    args = parser.parse_args()
    cv.setNumThreads(1)
    with ZipFile(TS) as z:
        name = list(test_sequences(z).values())[args.which][0]
        img = picture(z.read(name), "ts")
    x,y,xe,ye = args.focus
    result = ticks(img[y:ye,x:xe], x, y, args.scale)
    out = ROOT / "inspection" / "pitch.png"
    out.parent.mkdir(parents=True,exist_ok=True)
    if not cv.imwrite(str(out),result):
        raise ValueError("missing inspection image")
    print(args.which,name)
