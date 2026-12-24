"""Audit the rack's device art: what the rack needs, what ships, and whether
each picture is fit to ship. The `rack-art-qc` flow of the flow-skill
playbook runs it; `rack-art` makes what it finds missing or failing.

  python scripts/device-art/audit.py inventory
      Every rack-mountable type at every height it is commonly racked, and
      what the rack draws for it: its ports (a faceplate), a picture made for
      that height, a 1U plate sliced to the height, or NOTHING (a gap).

  python scripts/device-art/audit.py check [--json out.json]
      Measures every shipped picture: size (1086 px wide, 100 px a unit),
      real transparency around the chassis, a chassis that spans ear to ear,
      no translucent metal (the first blank plate was 12% half-transparent:
      the rack showed through it as mottled "trees") and no isolated
      speckles keyed out of it; then flags any picture whose tone or
      brightness stands apart from the rest of the set. Screw holes and
      vents are real openings and pass.

  python scripts/device-art/audit.py sheet <out.png>
      A contact sheet of every picture at the size the rack draws it (44 px
      a unit) and at full size, on the app's light page, on the rack's dark
      interior, and on white, labeled, for judging by eye.

Pictures are named `<type>.webp` (drawn at their own height, 1U unless the
name says otherwise) or `<type>-<N>u.webp` (made for N units).
"""

import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
ART_DIR = ROOT / "public" / "device-art"
RACK_CSS = ROOT / "src" / "components" / "RackElevation.module.css"

UNIT_PX = 100
WIDTH_PX = round(UNIT_PX * 19 / 1.75)  # 1086: 19 in across, 1.75 in a unit
ALPHA_SOLID = 250
ALPHA_CLEAR = 8
# Half-transparent pixels inside the chassis: the anti-aliased rims of the
# screw holes and vents come to about 2%; the mottled first blank was 12%.
TRANSLUCENT_MAX = 0.05
# Clear pixels with almost no clear neighbours: bites keyed out of the metal.
SPECKLES_MAX = 40

# The heights each rack-mountable type is commonly racked at, and how the rack
# draws it when it has no port face. "ports" types draw a faceplate once their
# ports are recorded and a picture until then; "plate" types may be drawn from
# a 1U plate sliced to any height (a blank's ears keep their screw holes).
# Wall-hung kit (alarm, fire, access panels), phones, and desk kit are not racked.
RACKED = {
    "patch_panel": {"heights": [1, 2], "kind": "ports", "fallback": "blank_panel"},
    "switch": {"heights": [1, 2], "kind": "ports", "fallback": "appliance"},
    "router": {"heights": [1, 2], "kind": "ports", "fallback": "appliance"},
    "firewall": {"heights": [1, 2], "kind": "ports", "fallback": "appliance"},
    "controller": {"heights": [1], "kind": "ports", "fallback": "appliance"},
    "modem_ont": {"heights": [1], "kind": "ports", "fallback": "appliance"},
    "media_converter": {"heights": [1, 2], "kind": "ports", "fallback": "appliance"},
    "splitter": {"heights": [1], "kind": "ports", "fallback": "appliance"},
    "other": {"heights": [1, 2], "kind": "ports", "fallback": "appliance"},
    "blank_panel": {"heights": [1, 2, 3, 4], "kind": "plate", "fallback": None},
    "cable_manager": {"heights": [1, 2], "kind": "picture", "fallback": None},
    "shelf": {"heights": [1, 2], "kind": "picture", "fallback": None},
    "drawer": {"heights": [1, 2, 3, 4], "kind": "picture", "fallback": None},
    "power_strip": {"heights": [1], "kind": "picture", "fallback": None},
    "pdu": {"heights": [1, 2], "kind": "picture", "fallback": None},
    "ups": {"heights": [1, 2, 3], "kind": "picture", "fallback": None},
    "server_nas": {"heights": [1, 2, 4], "kind": "picture", "fallback": None},
    "computer": {"heights": [1, 2, 4], "kind": "picture", "fallback": "server_nas"},
    "nvr": {"heights": [1, 2, 4], "kind": "picture", "fallback": None},
    "amplifier": {"heights": [1, 2, 3], "kind": "picture", "fallback": None},
    "receiver": {"heights": [1, 2], "kind": "picture", "fallback": None},
    "screen": {"heights": [1], "kind": "picture", "fallback": None},
}


def shipped():
    """Every picture: {name: (path, type, units or None)}."""
    pictures = {}
    for path in sorted(ART_DIR.glob("*.webp")):
        match = re.fullmatch(r"(?P<type>[a-z_]+)(?:-(?P<units>\d)u)?", path.stem)
        if match is None:
            pictures[path.stem] = (path, None, None)
            continue
        units = int(match["units"]) if match["units"] else None
        pictures[path.stem] = (path, match["type"], units)
    return pictures


def picture_units(path):
    with Image.open(path) as image:
        return round(image.height / UNIT_PX)


def face_for(type_, units, pictures):
    """What the rack can draw for a type at a height without a port face."""
    candidates = [type_]
    fallback = RACKED[type_]["fallback"]
    if fallback:
        candidates.append(fallback)
    for name in candidates:
        exact = f"{name}-{units}u"
        if exact in pictures:
            return exact, "made for this height"
        if name in pictures and picture_units(pictures[name][0]) == units:
            return name, "made for this height"
    for name in candidates:
        if RACKED.get(name, {}).get("kind") == "plate":
            plate = next((p for p in (f"{name}-1u", name) if p in pictures), None)
            if plate:
                return plate, "1U plate sliced to the height"
    return None, "NOTHING"


def inventory():
    pictures = shipped()
    gaps = 0
    print(f"{'type':16} {'U':>2}  {'draws':40} how")
    for type_, rule in RACKED.items():
        for units in rule["heights"]:
            name, how = face_for(type_, units, pictures)
            ports = " (ports once recorded)" if rule["kind"] == "ports" else ""
            print(f"{type_:16} {units:>2}  {(name or '-') + ports:40} {how}")
            gaps += name is None
    unused = [
        name
        for name, (_, type_, _) in pictures.items()
        if type_ is None or (type_ not in RACKED and type_ != "appliance")
    ]
    print(f"\n{gaps} gap(s). Pictures no type uses by name: {', '.join(unused) or 'none'}")
    return gaps


def measure(path):
    image = Image.open(path).convert("RGBA")
    rgba = np.asarray(image).astype(np.float32)
    alpha = rgba[..., 3]
    height, width = alpha.shape
    solid = alpha >= ALPHA_SOLID
    clear = alpha <= ALPHA_CLEAR
    cols = np.where(solid.any(axis=0))[0]
    rows = np.where(solid.any(axis=1))[0]
    box = (int(cols.min()), int(rows.min()), int(cols.max()) + 1, int(rows.max()) + 1) if len(cols) else None
    findings = []
    units = height / UNIT_PX
    if width != WIDTH_PX:
        findings.append(f"width {width}, not {WIDTH_PX}")
    if abs(units - round(units)) > 0.01 or round(units) < 1:
        findings.append(f"height {height} is not a whole number of {UNIT_PX} px units")
    if image.mode != "RGBA" or clear.mean() < 0.0005:
        findings.append("no real transparency around the chassis")
    if box is None:
        findings.append("nothing solid in the picture")
        return {"file": path.name, "units": units, "findings": findings}
    if box[0] > 3 or box[2] < width - 3:
        findings.append(f"chassis spans x {box[0]}-{box[2]}, not ear to ear (0-{width})")
    inner = alpha[box[1] + 2 : box[3] - 2, box[0] + 2 : box[2] - 2]
    translucent = float(((inner > ALPHA_CLEAR) & (inner < ALPHA_SOLID - 3)).mean())
    if translucent > TRANSLUCENT_MAX:
        findings.append(f"{translucent:.1%} of the chassis is half-transparent (the rack would show through)")
    hole = inner <= ALPHA_CLEAR
    padded = np.pad(hole, 1)
    neighbours = sum(
        padded[1 + dy : padded.shape[0] - 1 + dy, 1 + dx : padded.shape[1] - 1 + dx]
        for dy in (-1, 0, 1)
        for dx in (-1, 0, 1)
        if dy or dx
    )
    speckles = int((hole & (neighbours <= 2)).sum())
    if speckles > SPECKLES_MAX:
        findings.append(f"{speckles} isolated speckles keyed out of the metal")
    mean = float(rgba[..., :3][solid].mean())
    tone = rgba[..., :3][solid].mean(axis=0)
    warmth = float(tone[0] - tone[2])
    return {
        "file": path.name,
        "units": round(units, 2),
        "box": box,
        "mean": round(mean, 1),
        "warmth": round(warmth, 1),
        "translucent": round(translucent, 4),
        "speckles": speckles,
        "findings": findings,
    }


def check(out):
    results = [measure(path) for path, _, _ in shipped().values()]
    measured = [r for r in results if "mean" in r]
    if measured:
        means = np.array([r["mean"] for r in measured])
        warmths = np.array([r["warmth"] for r in measured])
        mean_mid, warm_mid = float(np.median(means)), float(np.median(warmths))
        for r in measured:
            if abs(r["mean"] - mean_mid) > 22:
                r["findings"].append(f"brightness {r['mean']} stands apart from the set ({mean_mid:.0f})")
            if abs(r["warmth"] - warm_mid) > 8:
                r["findings"].append(f"tone {r['warmth']:+} (red minus blue) stands apart from the set ({warm_mid:+.0f})")
    failing = 0
    for r in results:
        verdict = "FAIL" if r["findings"] else "pass"
        failing += bool(r["findings"])
        stats = (
            f"U{r['units']} mean {r.get('mean')} tone {r.get('warmth')} "
            f"translucent {r.get('translucent')} speckles {r.get('speckles')}"
        )
        print(f"{verdict}  {r['file']:24} {stats}")
        for finding in r["findings"]:
            print(f"      - {finding}")
    if out:
        Path(out).write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"\n{failing} of {len(results)} picture(s) fail the measured checks; every picture still needs the eye checks.")
    return failing


def sheet(out):
    pictures = list(shipped().values())
    unit_rack = 44
    grounds = [("light page", (243, 245, 248)), ("rack interior", (27, 32, 40)), ("white", (255, 255, 255))]
    try:
        font = ImageFont.truetype("arial.ttf", 14)
    except OSError:
        font = ImageFont.load_default()
    rows = []
    for path, _, _ in pictures:
        art = Image.open(path).convert("RGBA")
        units = art.height / UNIT_PX
        small = art.resize((round(WIDTH_PX * unit_rack / UNIT_PX), round(units * unit_rack)), Image.LANCZOS)
        cells = []
        for _, colour in grounds:
            cell = Image.new("RGBA", (small.width + 16, small.height + 16), colour + (255,))
            cell.alpha_composite(small, (8, 8))
            cells.append(cell)
        full = Image.new("RGBA", (art.width + 16, art.height + 16), grounds[1][1] + (255,))
        full.alpha_composite(art, (8, 8))
        row_h = max(full.height, max(c.height for c in cells)) + 28
        row_w = 260 + sum(c.width + 8 for c in cells) + full.width
        row = Image.new("RGBA", (row_w, row_h), (255, 255, 255, 255))
        draw = ImageDraw.Draw(row)
        draw.text((8, 8), f"{path.name}\n{art.width}x{art.height}  U{units:g}", fill=(17, 24, 39), font=font)
        x = 260
        for cell in cells:
            row.alpha_composite(cell, (x, 24))
            x += cell.width + 8
        row.alpha_composite(full, (x, 24))
        rows.append(row)
    width = max(r.width for r in rows)
    canvas = Image.new("RGB", (width, sum(r.height for r in rows)), (255, 255, 255))
    y = 0
    for row in rows:
        canvas.paste(row.convert("RGB"), (0, y))
        y += row.height
    canvas.save(out)
    print(f"{out}: {len(rows)} picture(s), {canvas.width}x{canvas.height}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("inventory")
    checker = sub.add_parser("check")
    checker.add_argument("--json")
    drawer = sub.add_parser("sheet")
    drawer.add_argument("out")
    args = parser.parse_args()
    if args.command == "inventory":
        sys.exit(1 if inventory() else 0)
    if args.command == "check":
        sys.exit(1 if check(args.json) else 0)
    sheet(args.out)


if __name__ == "__main__":
    main()
