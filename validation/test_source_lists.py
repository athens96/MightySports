"""A sorted archive must preserve both data and byte-level study provenance."""
from __future__ import annotations

import tempfile
from pathlib import Path
import unittest

import source_lists as sources


class Listing(unittest.TestCase):
    def test_order_and_layout_survive_a_sorted_transport(self):
        with tempfile.TemporaryDirectory()as folder:
            target=Path(folder)
            path=target/sources.filename("study-one")
            rows={"z/1":dict(size=0,digest="a",url="z"),"a/2":dict(size=4,digest="b",url="a")}
            prepared={p:dict(url=q["url"],digest=q["digest"],sha256="excluded",size=q["size"])
                      for p,q in sorted(rows.items())}
            for style in ("compact","indented"):
                blob=sources.encoded(rows,style)
                path.write_bytes(blob)
                desc=sources.description(path)
                self.assertEqual(desc["order"],[1,0])
                self.assertEqual(sources.build("study-one",prepared,desc),blob)
                equality=target/"recreated"
                equality.mkdir(exist_ok=True)
                sources.write(equality,"study-one",prepared,desc)
                self.assertEqual((equality/path.name).read_bytes(),blob)
                for broken in (dict(order=[1,1]),dict(order=[0,1]),dict(style="other"),dict(fields=["url"]),
                               dict(sha256="f"*64),dict(order=[True,False])):
                    with self.assertRaises(ValueError):
                        sources.build("study-one",prepared,{**desc,**broken})

    def test_team_entry(self):
        row=dict(url="fixture",member="team/A.csv",crc="abcd",sha256="1234")
        self.assertEqual(sources.included("teamcsv",{"raw/A.csv":row}),
               {"A":dict(url="fixture",source="team/A.csv",crc32="abcd",sha256="1234")})
        with self.assertRaises(ValueError):
            sources.included("teamcsv",{"1/A.csv":row,"2/A.csv":row})

    def test_filename(self):
        for bad in (".","..","key/../../other","/","한글","a.b",""):
            with self.assertRaises(ValueError):
                sources.filename(bad)
        self.assertEqual(sources.filename("teamcsv"),"team-reference.json")


if __name__=="__main__":
    unittest.main()

