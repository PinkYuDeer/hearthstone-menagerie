"""Restore keyword geometry and state from local Hearthstone source evidence.

Run with Python 3.12 (matching the research UnityPy dependencies):
    py -3.12 tools/native-effects/update-source-state.py
    py -3.12 tools/native-effects/update-source-state.py --check

This reads the installed client and the ignored research exports. It does not
extract or modify client files. Only native-keywords.json is written; --check
rebuilds in memory and verifies that the committed data is already current.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
from pathlib import Path
import struct
import sys
import warnings


REPO = Path(__file__).resolve().parents[2]
IDENTITY = [[float(r == c) for c in range(4)] for r in range(4)]


def multiply(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]


def inverse(m):
    a = [list(row) + IDENTITY[i] for i, row in enumerate(m)]
    for c in range(4):
        pivot = max(range(c, 4), key=lambda r: abs(a[r][c]))
        if abs(a[pivot][c]) < 1e-15:
            raise ValueError("Singular source transform")
        a[c], a[pivot] = a[pivot], a[c]
        v = a[c][c]
        a[c] = [x / v for x in a[c]]
        for r in range(4):
            if r != c:
                factor = a[r][c]
                a[r] = [x - factor * y for x, y in zip(a[r], a[c])]
    return [row[4:] for row in a]


def transform_point(m, v):
    return [sum(m[r][c] * v[c] for c in range(3)) + m[r][3] for r in range(3)]


def matrix(node):
    x, y, z, w = (node["rotation"][k] for k in "xyzw")
    rotation = [
        [1 - 2 * (y*y + z*z), 2 * (x*y - z*w), 2 * (x*z + y*w)],
        [2 * (x*y + z*w), 1 - 2 * (x*x + z*z), 2 * (y*z - x*w)],
        [2 * (x*z - y*w), 2 * (y*z + x*w), 1 - 2 * (x*x + y*y)],
    ]
    return [[rotation[r][c] * node["scale"]["xyz"[c]] for c in range(3)]
            + [node["position"]["xyz"[r]]] for r in range(3)] + [[0., 0., 0., 1.]]


def hierarchy(nodes, path):
    result = copy.deepcopy(IDENTITY)
    parts = path.split("/")
    for end in range(1, len(parts) + 1):
        result = multiply(result, matrix(nodes["/".join(parts[:end])]))
    return result


def read_json(path):
    if not path.is_file():
        raise FileNotFoundError(f"Required local source evidence is missing: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def legacy_vector(action, action_index):
    """Decode literal XYZ fields, preserving the serialized float32 values."""
    start = action["actionStartIndex"][action_index]
    end = (action["actionStartIndex"] + [len(action["paramName"])])[action_index + 1]
    result = {}
    for index in range(start, end):
        name = action["paramName"][index]
        if name not in "xyz" or len(name) != 1:
            continue
        pos = action["paramDataPos"][index]
        raw = bytes(action["byteData"][pos:pos + action["paramByteDataSize"][index]])
        if len(raw) != 5 or raw[4] != 0:
            raise ValueError(f"Expected a literal float32 for source {name}")
        result[name] = struct.unpack("<f", raw[:4])[0]
    if set(result) != set("xyz"):
        raise ValueError("Incomplete source state transform")
    return result


def stealth_profiles(evidence, nodes, runtime):
    doc = read_json(evidence / "client-effects/Card_Play_Ally_Stealth.json")
    fsm = next(obj["tree"]["fsm"] for obj in doc["objects"].values() if "fsm" in obj["tree"])
    states = {state["name"]: state for state in fsm["states"]}
    regular = states["regular"]["actionData"]
    assert regular["actionNames"] == ["HutongGames.PlayMaker.Actions.SetPosition", "HutongGames.PlayMaker.Actions.SetScale"]
    container_path = "Card_Play_Ally_Stealth/GameObjectContainer"
    container_id = next(pid for pid, obj in doc["objects"].items() if obj.get("name") == "GameObjectContainer")
    assert all(str(p["gameObject"]["value"]["m_PathID"]) == container_id for p in regular["fsmOwnerDefaultParams"])
    # Golden has no explicit event: ActorPremiumEventAction calls Finish(),
    # and the FINISHED transition selects the same regular state as Normal.
    selector = states["IsDiamond"]["actionData"]
    golden = selector["paramName"].index("m_GoldenEvent")
    assert selector["paramByteDataSize"][golden] == 0
    assert any(t["fsmEvent"]["name"] == "FINISHED" and t["toState"] == "regular"
               for t in states["IsDiamond"]["transitions"])
    changed = copy.deepcopy(nodes)
    changed[container_path]["position"] = legacy_vector(regular, 0)
    changed[container_path]["scale"] = legacy_vector(regular, 1)
    delta = multiply(hierarchy(changed, container_path), inverse(hierarchy(nodes, container_path)))
    # This source change is axis aligned; derive its screen affine exactly.
    assert all(abs(delta[r][c]) < 1e-10 for r in range(3) for c in range(3) if r != c)
    sx, sy = delta[0][0], delta[2][2]
    affine = [sx, sy, 420 * (1 - sx) + 360 * delta[0][3], 505 * (1 - sy) - 360 * delta[2][3]]
    for node in runtime["Stealth"]:
        source_matrix = hierarchy(nodes, node["path"])
        assert max(abs(a-b) for x, y in zip(source_matrix, node["world_matrix"]) for a, b in zip(x, y)) < 1e-8
        target_matrix = hierarchy(changed, node["path"])
        for local in node["local_positions"]:
            before, after = transform_point(source_matrix, local), transform_point(target_matrix, local)
            projected = [(before[0]*360+420)*affine[0]+affine[2], (505-before[2]*360)*affine[1]+affine[3]]
            expected = [after[0]*360+420, 505-after[2]*360]
            assert max(abs(a-b) for a, b in zip(projected, expected)) < 1e-8
    runtime["stealth_state_transforms"] = {"normal": affine, "gold": list(affine)}
    return {"state": "regular", "position": changed[container_path]["position"],
            "scale": changed[container_path]["scale"], "gold": "IsDiamond/FINISHED -> regular"}


def restore_fragments(evidence, client, nodes, runtime):
    sys.path.insert(0, str(evidence / "client-effects/python-deps"))
    try:
        import UnityPy
        from UnityPy.helpers.MeshHelper import MeshHandler
    except ImportError as error:
        raise RuntimeError("UnityPy dependencies unavailable. Run with py -3.12 and restore client-effects/python-deps.") from error
    UnityPy.config.FALLBACK_UNITY_VERSION = "6000.3.11f1"
    warnings.simplefilter("ignore")
    bundles = {}
    restored = []
    for node in runtime["Reborn"][2:]:
        source = nodes[node["path"]]
        asset = source["mesh"]
        bundle = client / asset["bundle"]
        if not bundle.is_file():
            raise FileNotFoundError(f"Required installed client bundle is missing: {bundle}")
        if bundle not in bundles:
            bundles[bundle] = UnityPy.load(str(bundle))
        mesh = next(obj for obj in bundles[bundle].objects if obj.path_id == asset["path_id"])
        handler = MeshHandler(mesh.parse_as_object())
        handler.process()
        vertices = [list(v[:3]) for v in handler.m_Vertices]
        normals = [list(v[:3]) for v in (handler.m_Normals or [[0, 1, 0]]*len(vertices))]
        colors = [list(v[:4]) for v in (handler.m_Colors or [[1, 1, 1, 1]]*len(vertices))]
        if max(max(v) for v in colors) > 1:
            colors = [[c/255 for c in v] for v in colors]
        triangles = [list(face) for group in handler.get_triangles() for face in group]
        world = hierarchy(nodes, source["path"])
        # localEulerAnglesRaw is an absolute node rotation. The installed
        # seventeen rest rotations are identity, so world * animatedRotation
        # is equivalent to parent * translation * animatedRotation * scale.
        assert all(abs(source["rotation"][k]) < 1e-9 for k in "xyz") and source["rotation"]["w"] == 1
        assert all(source["scale"][k] == 1 for k in "xyz")
        node.update({"positions": [transform_point(world, v) for v in vertices],
                     "local_positions": vertices, "normals": normals,
                     "uv0": [list(v[:2]) for v in (handler.m_UV0 or [[0, 0]]*len(vertices))],
                     "uv1": [list(v[:2]) for v in (handler.m_UV1 or [[0, 0]]*len(vertices))],
                     "colors": colors, "triangles": triangles,
                     "world_matrix": world, "world_inverse": inverse(world),
                     "animation_transform": {
                         "rotation_property": "localEulerAnglesRaw", "rotation_mode": "absolute", "euler_order": "ZXY",
                         "parent_matrix": hierarchy(nodes, source["path"].rsplit("/", 1)[0]),
                         "local_position": [source["position"][k] for k in "xyz"],
                         "local_scale": [source["scale"][k] for k in "xyz"],
                         "rest_rotation": [source["rotation"][k] for k in "xyzw"],
                     },
                     "mesh_source": {"bundle": asset["bundle"], "path_id": str(asset["path_id"]),
                                     "winding": "original Unity MeshHandler indices", "has_vertex_colors": bool(handler.m_Colors)}})
        assert all(0 <= i < len(vertices) for triangle in triangles for i in triangle)
        assert all(math.isfinite(x) for v in vertices + normals + colors for x in v)
        restored.append({"name": source["path"].split("/")[-1], "vertices": len(vertices), "triangles": len(triangles),
                         "vertex_colors": bool(handler.m_Colors), "uv1": bool(handler.m_UV1)})
    assert len(restored) == 17
    hashes = {bundle.name: hashlib.sha256(bundle.read_bytes()).hexdigest() for bundle in bundles}
    return restored, hashes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=REPO / "outputs/keyword-assets-research")
    parser.add_argument("--client-dir", type=Path, default=Path("C:/Program Files (x86)/Hearthstone/Data/Win"))
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    output = REPO / "dist/assets/battlegrounds/native-fx/native-keywords.json"
    data = read_json(output)
    original = copy.deepcopy(data)
    source = read_json(args.source_dir / "native-audit-2026-10-19/effect-nodes-and-states.json")
    by_path = lambda key: {node["path"]: node for node in source[key]["nodes"]}
    stealth = stealth_profiles(args.source_dir, by_path("Stealth"), data)
    fragments, hashes = restore_fragments(args.source_dir, args.client_dir, by_path("Reborn"), data)
    data.pop("web_projection", None)
    data.pop("web_projection_profiles", None)
    data["source_state_restoration"] = {
        "evidence": "outputs/keyword-assets-research", "stealth": stealth, "reborn_mesh_bundle_sha256": hashes,
        "reborn_projection": "Original hierarchy in the shared x*360+420, -z*360+505 projection; no image-fitted scaling",
        "reborn_winding": "MeshHandler indices replace reversed OBJ exporter faces; original colors and UV channels restored",
    }
    if args.check:
        if data != original:
            raise ValueError("native-keywords.json differs from the restored source state; run without --check")
    else:
        output.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"checked" if args.check else "updated": str(output), "stealth_state_transforms": data["stealth_state_transforms"],
                      "fragments": fragments}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (FileNotFoundError, ImportError, RuntimeError, ValueError) as error:
        raise SystemExit(str(error)) from error
