"""Convert local Booca All Sports e373472 data. Usage: python tools/convert_sport_motion.py SOURCE_DIR"""
import base64
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

SPORTS = {
    "soccer": ("Fußball", "torschuss bg_pass la_lauf la_traben tw_bereit kopfball la_dribbeln"),
    "baseball": ("Baseball", "baseball"),
    "basketball": ("Basketball", "basketball korbleger"),
    "tennis": ("Tennis", "tennis te_return te_volley"),
}
WEB = Path(__file__).resolve().parents[1] / "web"


def skeleton(source):
    data = (source / "app/a/muskel/muskel.glb").read_bytes()
    magic, version, size, length, tag = struct.unpack_from("<4sIII4s", data)
    if (magic, version, size, tag) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError("Invalid GLB")
    nodes = json.loads(data[20:20 + length])["nodes"][:66]
    joints = json.loads((source / "export/fussball.clips.json").read_bytes())["bones"]
    names = [node["name"].removeprefix("m_") for node in nodes]
    if len(set(joints)) != 22 or joints[0] != "Hips":
        raise ValueError(joints)
    return nodes, [names.index(joint) for joint in joints], joints


def positions(blob, nodes, indices):
    offset = 4 + struct.unpack_from("<I", blob)[0]
    meta = json.loads(blob[4:offset])
    count = meta["n"]
    if meta["fps"] != 60 or sorted(meta["frei"] + meta["fest"]) != list(range(66)):
        raise ValueError(meta)
    quat = np.empty((count, 66, 4))
    for group, frames in (("frei", count), ("fest", 1)):
        size = frames * len(meta[group]) * 4
        quat[:, meta[group]] = np.frombuffer(blob, "<i2", size, offset).reshape(frames, -1, 4)
        offset += size * 2
    root = np.frombuffer(blob, "<f4", count * 3, offset).reshape(count, 3)
    matrices = Rotation.from_quat(quat.reshape(-1, 4)).as_matrix().reshape(count, 66, 3, 3)
    points = np.zeros((count, 66, 3))
    points[:, 0, 1] = root[:, 1]
    queue = [0]
    for parent in queue:
        for child in nodes[parent].get("children", []):
            if child in queue:
                raise ValueError("Duplicate parent")
            queue.append(child)
            points[:, child] = points[:, parent] + matrices[:, parent] @ nodes[child]["translation"]
            matrices[:, child] = matrices[:, parent] @ matrices[:, child]
    xyz = points[:, indices] * 1000
    if len(queue) != 66 or not np.isfinite(xyz).all() or np.abs(xyz).max() > 4000:
        raise ValueError("Invalid skeleton or coordinates")
    return meta, xyz


def encode(xyz):
    # Retain frames until even the fastest joint stays within 2 mm after quantization.
    mm = np.rint(xyz)
    keep = {0, len(mm) - 1}
    spans = [(0, len(mm) - 1)]
    while spans:
        a, b = spans.pop()
        if b <= a + 1:
            continue
        t = np.arange(1, b - a)[:, None, None] / (b - a)
        error = np.linalg.norm(mm[a] + t * (mm[b] - mm[a]) - xyz[a + 1:b], axis=2)
        if error.max() > 1.99:
            i = a + 1 + error.max(axis=1).argmax()
            keep.add(i)
            spans.extend([(a, i), (i, b)])
    frames = sorted(keep)
    rows = np.column_stack((frames, mm[frames].reshape(len(frames), -1))).astype("<i2")
    decoded = np.frombuffer(rows.tobytes(), "<i2").reshape(-1, 67)
    restored = np.stack([np.interp(np.arange(len(mm)), decoded[:, 0], col) for col in decoded[:, 1:].T], axis=1)
    err = np.linalg.norm(restored.reshape(xyz.shape) - xyz, axis=2)
    if err.max() > 2:
        raise ValueError(err.max())
    print(f"{len(frames)}/{len(mm)} frames, mean {err.mean():.3f} mm, max {err.max():.3f} mm")
    return base64.b64encode(rows).decode("ascii")


def convert(source):
    nodes, indices, joints = skeleton(source)
    folder = source / "app/a/pakete"
    index = json.loads((folder / "index.json").read_bytes())
    catalog = {row["key"]: row["sport"] for row in json.loads((source / "app/a/daten.json").read_bytes())}
    flagged = (source / "FLAGGED.md").read_text()
    for sport, (label, keys) in SPORTS.items():
        clips = {}
        for key in keys.split():
            if catalog[key] != label or f"(`{key}`)" in flagged:
                raise ValueError(key)
            package, start, size = index[key]
            with (folder / (package + ".bin")).open("rb") as stream:
                stream.seek(start)
                blob = stream.read(size)
            meta, xyz = positions(blob, nodes, indices)
            print(key, end=" ")
            clips[key] = [meta["n"], meta.get("kontakt"), "kreis" in meta, encode(xyz)]
        text = "// Booca All Sports © 2026 Booca, Inc. CC BY 4.0 · see sport-credits.mjs\n"
        if sport == "soccer":
            text += "export const joints = /* @__PURE__ */ Object.freeze(" + json.dumps(joints) + ")\n"
        text += "export default /* @__PURE__ */ (() => Object.freeze({\n"
        for key, clip in clips.items():
            text += f"  {key}: Object.freeze({json.dumps(clip)}),\n"
        (WEB / f"sport-{sport}.mjs").write_text(text + "}))()\n")


if __name__ == "__main__":
    convert(Path(sys.argv[1]))
