"""Pack the trained weights for the browser: pack.py net.json roles.bin

The file is a length, a JSON list of names and shapes, then float32 numbers.
"""
import json
import struct
import sys

net = json.load(open(sys.argv[1]))
head = json.dumps([[k, v["s"]] for k, v in net.items()], separators=(",", ":")).encode()
head += b" " * (-len(head) % 4)
with open(sys.argv[2], "wb") as f:
    f.write(struct.pack("<I", len(head)) + head)
    for v in net.values():
        f.write(struct.pack(f"<{len(v['d'])}f", *v["d"]))
