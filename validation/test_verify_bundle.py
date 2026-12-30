"""The archive verifier also runs on macOS's standalone system Python."""
from __future__ import annotations

import hashlib
from io import BytesIO
import json
import unittest
from zipfile import ZipFile

import verify_bundle as check


class Delivery(unittest.TestCase):
    def test_file_content_across_buffers(self):
        for length in (0, 1, 1 << 20, (1 << 20)+1):
            with self.subTest(length=length):
                data = b"x" * length
                info = dict(bytes=length,sha256=hashlib.sha256(data).hexdigest())
                check.check_file("payload",info,length,lambda:BytesIO(data))
                with self.assertRaises(ValueError):
                    check.check_file("payload",info,length+1,lambda:BytesIO(data+b"y"))
                if length:
                    with self.assertRaises(ValueError):
                        check.check_file("payload",info,length,lambda:BytesIO(data[:-1]+b"y"))

    def test_records_use_unique_paths(self):
        with self.assertRaises(ValueError):
            check.parse(b'{"files":{"example":1,"example":2}}')
        self.assertEqual(check.safe("reports/data.csv"),"reports/data.csv")
        for path in ("", "/", "../test", "a/../b", "/my-folder/x", "a//b", "a/./b"):
            with self.subTest(path=path),self.assertRaises(ValueError):
                check.safe(path)

    def test_archive_member_names_and_manifest_are_both_required(self):
        for name, ok in [(check.EDITION+"/"+check.RELEASE, True),
                         (check.EDITION+"/unrelated.txt", False), (check.RELEASE,False)]:
            contents=BytesIO()
            with ZipFile(contents,"w") as writer:
                writer.writestr(name,b"{}")
            with ZipFile(contents) as reader:
                if ok:
                    self.assertEqual(list(check.archive_files(reader)),[check.RELEASE])
                else:
                    with self.assertRaises(ValueError):
                        check.archive_files(reader)

    def test_stages_must_reference_delivered_versions(self):
        doc = {"files":{"validation/item.py":{"sha256":"1"*64}},
               "dependencies":{"studio/main.py":{"sha256":"2"*64}}}
        pins={"item.py":"1"*64,"main.py":"2"*64}
        serialized=(json.dumps(pins,separators=(",",":"))+"\n").encode()
        doc["studies"]={"study":{"code":{"item.py":"validation/item.py","main.py":"studio/main.py"},
                                 "guard":hashlib.sha256(serialized).hexdigest()}}
        check.stages(doc)
        doc["dependencies"]["studio/main.py"]["sha256"]="3"*64
        with self.assertRaises(ValueError):
            check.stages(doc)


if __name__=="__main__":
    unittest.main()

