"""Bake the original premium frame's foreground ornaments without its oval ring.

The source is Card_InPlay_Ally_Portrait_Premium_mesh (-5207193925168771455),
submesh 1, with its original transform and atlas UVs. Connected mesh islands
that contain a world-Y vertex above 0.14 are foreground ornaments: the two
oval-ring islands peak at Y=0.13861987. Keep whole selected islands to avoid
cutting off their roots, then retain only fragments visible in the full frame.
The two unselected low-depth curls are behind the foreground decorations.

Registration matches native-idle-frame-gold-actual.png exactly: 800x900,
origin (320,505), 360 pixels per native unit, +Y orthographic view, 2x SSAA.
No source geometry, UV, texture, or complete frame asset is modified.

Run from any directory with Python, NumPy, and Pillow installed. This script
loads only objload/render function definitions from the archived native bake;
it does not execute that bake's top-level code or its presentation adaptations.
"""

from pathlib import Path
import ast
import hashlib
import json

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "outputs/keyword-assets-research/card-frame-audit-2026-10-19"
DIST = ROOT / "dist/assets/battlegrounds"
REFERENCE = DIST / "native-idle-frame-gold-actual.png"
DESTINATION = DIST / "native-idle-frame-gold-ornaments.png"
VIEW = (800, 900, 360, (320, 505))
SS = 2
FRONT_DEPTH = 0.14
DEPTH_EPSILON = 1e-5


def load_native_renderer():
    """Load the two original pure helpers, exposing the SSAA depth buffer."""
    source = (OUT / "bake_hand.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    namespace = {"OUT": OUT, "SS": SS, "np": np, "Image": Image}
    for name in ("objload", "render"):
        node = next(
            node for node in tree.body
            if isinstance(node, ast.FunctionDef) and node.name == name
        )
        code = ast.get_source_segment(source, node)
        if name == "render":
            old_return = (
                "return Image.fromarray(np.uint8(np.clip(result,0,255)))"
                ".resize((width,height),Image.Resampling.LANCZOS)"
            )
            if code.count(old_return) != 1:
                raise RuntimeError("Archived renderer's output contract changed")
            code = code.replace(old_return, "return result,depth")
            code = code.replace("def render(", "def render_depth(", 1)
            code = code.replace(
                "for face in gs[idx]:",
                "for face in (gs[idx] if SELECTED_FACES is None else SELECTED_FACES):",
                1,
            )
        exec(compile(code, str(OUT / "bake_hand.py"), "exec"), namespace)
    namespace["SELECTED_FACES"] = None
    return namespace


def foreground_components(faces, vertices):
    """Select complete topology islands seeded by native foreground depth."""
    parents = list(range(len(vertices)))

    def root(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    for face in faces:
        for point in face[1:]:
            parents[root(point[0])] = root(face[0][0])

    components = {}
    for face in faces:
        components.setdefault(root(face[0][0]), []).append(face)

    chosen = []
    summary = []
    for component in components.values():
        indices = sorted({point[0] for face in component for point in face})
        world = vertices[indices]
        selected = bool(np.any(world[:, 1] > FRONT_DEPTH))
        if selected:
            chosen.extend(component)
        screen = np.column_stack((world[:, 0] * 360 + 320, -world[:, 2] * 360 + 505))
        summary.append({
            "triangles": len(component),
            "foreground": selected,
            "depth_range": [float(world[:, 1].min()), float(world[:, 1].max())],
            "screen_bounds": [*screen.min(axis=0).tolist(), *screen.max(axis=0).tolist()],
        })
    return chosen, summary


def downsample(pixels):
    return Image.fromarray(np.uint8(np.clip(pixels, 0, 255))).resize(
        VIEW[:2], Image.Resampling.LANCZOS
    )


def main():
    reference_bytes = REFERENCE.read_bytes()
    native = load_native_renderer()
    record = json.loads((OUT / "actual-premium-renderers.json").read_text(encoding="utf-8"))[
        "idle"
    ]["targets"]["m_portraitMesh"][0]
    if record["mesh"]["id"] != -5207193925168771455:
        raise RuntimeError("Unexpected premium frame source mesh")
    texture = OUT / next(
        entry["asset"]["file"] for entry in record["materials"][1]["textures"]
        if entry["slot"] == "_MainTex"
    )
    vertices, _, groups = native["objload"](OUT / record["mesh"]["file"])
    world = (np.column_stack((vertices, np.ones(len(vertices)))) @ np.array(record["matrix"]).T)[:, :3]
    selected_faces, components = foreground_components(groups[1], world)

    frame, frame_depth = native["render_depth"](record, 1, texture, view=VIEW)
    _, portrait_depth = native["render_depth"](record, 0, view=VIEW)
    portrait_occludes = (portrait_depth >= frame_depth - DEPTH_EPSILON) & np.isfinite(portrait_depth)
    frame[portrait_occludes] = 0

    # Require byte-for-byte pixel registration with the existing complete frame.
    reference = np.asarray(Image.open(REFERENCE).convert("RGBA"))
    rebuilt = np.asarray(downsample(frame))
    if not np.array_equal(reference, rebuilt):
        raise RuntimeError("Native rebake differs from the existing full frame; refusing to publish")

    native["SELECTED_FACES"] = selected_faces
    _, ornament_depth = native["render_depth"](record, 1, texture, view=VIEW)
    visible = np.isfinite(ornament_depth) & (ornament_depth >= frame_depth - DEPTH_EPSILON)
    visible &= ~portrait_occludes
    ornaments = np.where(visible[..., None], frame, 0)
    coverage = np.asarray(downsample(ornaments))[..., 3]
    # Take RGB from the exact existing frame after deriving geometry coverage.
    # This avoids color shifts caused by filtering a newly transparent border.
    pixels = reference.copy()
    pixels[..., 3] = np.minimum(coverage, reference[..., 3])
    pixels[pixels[..., 3] == 0, :3] = 0
    result = Image.fromarray(pixels)
    if pixels[:470, :, 3].any():
        raise RuntimeError("Foreground selection unexpectedly includes the upper oval ring")
    if not pixels[:, :320, 3].any() or not pixels[:, 320:, 3].any():
        raise RuntimeError("Foreground selection must contain both side decorations")
    result.save(DESTINATION)
    if REFERENCE.read_bytes() != reference_bytes:
        raise RuntimeError("Reference frame changed during baking")

    opaque = pixels[..., 3] == 255
    report = {
        "output": str(DESTINATION.relative_to(ROOT)),
        "sha256": hashlib.sha256(DESTINATION.read_bytes()).hexdigest(),
        "canvas": list(result.size),
        "origin": list(VIEW[3]),
        "pixels_per_native_unit": VIEW[2],
        "view": "+Y orthographic, original prefab transform and atlas UV",
        "source_mesh": record["mesh"],
        "source_submesh": 1,
        "native_frame_rebake_identical": True,
        "reference_frame_unchanged": True,
        "component_count": len(components),
        "foreground_component_count": sum(part["foreground"] for part in components),
        "triangle_count": len(groups[1]),
        "foreground_triangle_count": len(selected_faces),
        "alpha_bbox": list(result.getbbox()),
        "opaque_pixels": int(opaque.sum()),
        "opaque_pixels_match_full_frame": bool(np.array_equal(pixels[opaque], reference[opaque])),
        "visible_rgb_matches_full_frame": bool(np.array_equal(
            pixels[pixels[..., 3] > 0, :3], reference[pixels[..., 3] > 0, :3]
        )),
        "limitations": (
            "Foreground native geometry only; two low-depth rear curls stay in the base frame. "
            "Original native bake's orthographic projection and texture-only lighting are retained. "
            "Only alpha changes at the new antialiased boundary; RGB comes from the exact existing full frame."
        ),
        "components": components,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
