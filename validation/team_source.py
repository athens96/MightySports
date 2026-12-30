"""Cross-check class order in the normalized TeamTrack annotations using the original CSV headers."""

import io
import zipfile
from urllib.request import Request, urlopen

from common import RAW, OUT, save
from fetch import HEAD, metadata


class RangeFile(io.RawIOBase):
    def __init__(self, source):
        self.offset = 0
        self.length = source["size"]
        self.url = source["links"]["self"]
        if not self.url.startswith("https://zenodo.org/api/records/8303931/files/"):
            raise ValueError("original TeamTrack source only")
        self.block = b""
        self.start = 0

    def seek(self, pos, whence=0):
        self.offset = (0, self.offset, self.length)[whence] + pos
        return self.offset

    def tell(self):
        return self.offset

    def seekable(self):
        return True

    def read(self, n=-1):
        a = self.offset
        b = self.length if n < 0 else min(self.length, a+n)
        if b <= a:
            return b""
        if not self.start <= a <= b <= self.start+len(self.block):
            self.start = max(0, a-131072 if b == self.length else a)
            end = min(self.length, max(self.start+512*1024, b))
            if end-self.start > 5*1024*1024:
                raise IOError("Only metadata or a CSV was expected")
            head = {**HEAD, "Range": f"bytes={self.start}-{end-1}"}
            with urlopen(Request(self.url, headers=head), timeout=75) as reply:
                if reply.status != 206 or reply.headers.get("content-range") != f"bytes {self.start}-{end-1}/{self.length}":
                    raise IOError("archive requires range requests")
                self.block = reply.read(end-self.start)
                if len(self.block) != end-self.start:
                    raise IOError("truncated")
        self.offset = b
        return self.block[a-self.start:b-self.start]


if __name__ == "__main__":
    original = metadata("teamzen", "https://zenodo.org/api/records/8303931")
    folder = RAW / "teamcsv"
    folder.mkdir(exist_ok=True, parents=True)
    names = {"D_Basketball_China_side": "Q4_side_480-510", "D_Basketball_China_top": "Q4_top_480-510",
             "D_Soccer_Tsukuba":"D_20220220_1_1530_1560", "F_Soccer_Tsukuba3":"F_20220220_1_1680_1710"}
    rows = []
    for src in original["files"]:
        series = src["key"].removesuffix(".zip")
        if series not in names:
            continue
        try:
            name = names[series]+".csv"
            with zipfile.ZipFile(RangeFile(src)) as zf:
                found = [q for q in zf.namelist() if q.endswith("/"+name) and "__MACOSX" not in q]
                if not found:
                    print("different names",series,[q for q in zf.namelist() if q.endswith(".csv")][:5])
                    continue
                print(found)
                data = zf.read(found[0])
                print(data[:175])
                (folder / name).write_bytes(data)
                rows.append({"archive":series, "key":found[0], "crc":zf.getinfo(found[0]).CRC})
        except Exception as error:
            print(series,repr(error))
    save(OUT/"teamtrack-headers.json", rows)
    if len(rows)!=len(names):
        raise SystemExit(1)

