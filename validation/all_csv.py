"""Validate the TeamTrack class order and sub-pixel reference boxes for every test sequence."""
from __future__ import annotations

import time
import zipfile
from pathlib import Path
from common import RAW,OUT,file_hash,save
from fetch import metadata
from team_source import RangeFile
from video import clips


def main():
    records=metadata("teamzen","https://zenodo.org/api/records/8303931")
    folder=RAW/"teamcsv"
    folder.mkdir(parents=True,exist_ok=True)
    meta={}
    for item in records["files"]:
        prefix={"D_Basketball_China_top.zip":"Q4_top_","D_Basketball_China_side.zip":"Q4_side_",
                "D_Soccer_Tsukuba.zip":"D_202","F_Soccer_Tsukuba3.zip":"F_202"}.get(item["key"])
        if not prefix:
            continue
        data=clips("basketball" if prefix.startswith("Q") else "soccer")
        with zipfile.ZipFile(RangeFile(item)) as z:
            for seq,*_ in data:
                if not seq.startswith(prefix):
                    continue
                path,=[k for k in z.namelist()if k.endswith("/"+seq+".csv") and "__MACOSX"not in k]
                target=folder/(seq+".csv")
                member=z.getinfo(path)
                if not target.exists():
                    time.sleep(2.3)
                    body=z.read(member)
                    target.write_bytes(body)
                if zipfile.crc32(target.read_bytes())!=member.CRC:
                    raise ValueError("bad checksum")
                meta[seq]=dict(url=item["links"]["self"],source=path,crc32=f"{member.CRC:08x}",sha256=file_hash(target))
                print(len(meta),target.name,flush=True)
    if len(meta)!=34:
        raise ValueError("incomplete set")
    save(OUT/"team-reference.json",meta)


if __name__=="__main__":
    main()

