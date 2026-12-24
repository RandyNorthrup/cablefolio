"""Crop ChatGPT device illustrations out of their charcoal canvas.

A canvas holds one or more full-width device strips separated by bands of the
flat background color. Each strip is cropped to its own PNG and the
background around it keyed to transparent (flood-filled from the border, so a
charcoal panel inside the device keeps its color).

On a magenta ground (bg ff00ff, flow rack-art since 2026-11-12) every pixel is
keyed by how magenta it is instead, not only the ground joined to the border:
the screw holes in the ears and a shelf's vent holes are real openings, and
the ground shows through them. Nothing on rack kit is magenta; red, amber,
green, and blue lights all fail the test (red and blue both well above green).
Edge pixels are despilled back to the neutral gray they were blended from.

usage: python crop.py <in.png> <out-prefix> [name1,name2,...] [bg hex] [tol]
"""

import sys

import numpy as np
from PIL import Image

src, prefix = sys.argv[1], sys.argv[2]
names = sys.argv[3].split(",") if len(sys.argv) > 3 and sys.argv[3] else []
bg_hex = sys.argv[4] if len(sys.argv) > 4 else "2b3038"
tol = int(sys.argv[5]) if len(sys.argv) > 5 else 18
bg = tuple(int(bg_hex[i : i + 2], 16) for i in (0, 2, 4))
MIN_GAP = 12
MIN_BAND = 24
CHROMA = bg == (255, 0, 255)
# Magenta share of a pixel (min(red, blue) - green, 0-1) below SOLID keeps it
# opaque, above CLEAR makes it transparent, with a ramp between.
SOLID, CLEAR = 0.1, 0.85

im = Image.open(src).convert("RGBA")
w, h = im.size
px = im.load()


def is_bg(p):
    return all(abs(p[i] - bg[i]) <= tol for i in range(3))


busy = [any(not is_bg(px[x, y]) for x in range(0, w, 2)) for y in range(h)]

# Contiguous busy row bands, merging bands split by a gap thinner than MIN_GAP.
bands = []
y = 0
while y < h:
    if busy[y]:
        start = y
        while y < h and (busy[y] or any(busy[y : y + MIN_GAP])):
            y += 1
        if y - start >= MIN_BAND:
            bands.append((start, y))
    else:
        y += 1
if not bands:
    raise SystemExit("nothing but background found")

for index, (top, bottom) in enumerate(bands):
    cols = [x for x in range(w) if any(not is_bg(px[x, yy]) for yy in range(top, bottom, 2))]
    left, right = cols[0], cols[-1]
    pad = 2
    box = (max(0, left - pad), max(0, top - pad), min(w, right + pad + 1), min(h, bottom + pad + 1))
    out = im.crop(box)
    if CHROMA:
        rgba = np.asarray(out).astype(np.float32)
        r, g, b = rgba[..., 0], rgba[..., 1], rgba[..., 2]
        share = np.clip((np.minimum(r, b) - g) / 255, 0, 1)
        alpha = np.clip((CLEAR - share) / (CLEAR - SOLID), 0, 1)
        spilled = share > SOLID / 2
        grey = np.clip(g / np.maximum(alpha, 0.05), 0, 255)
        for channel in (0, 1, 2):
            rgba[..., channel] = np.where(spilled, grey, rgba[..., channel])
        rgba[..., 3] = alpha * 255
        name = names[index] if index < len(names) else f"band{index + 1}"
        dst = f"{prefix}{name}.png"
        Image.fromarray(rgba.astype(np.uint8), "RGBA").save(dst, optimize=True)
        print(f"{dst} {out.size[0]}x{out.size[1]} from rows {top}-{bottom} (chroma key)")
        continue
    ow, oh = out.size
    opx = out.load()
    seen = bytearray(ow * oh)
    stack = [(x, 0) for x in range(ow)] + [(x, oh - 1) for x in range(ow)]
    stack += [(0, yy) for yy in range(oh)] + [(ow - 1, yy) for yy in range(oh)]
    while stack:
        x, yy = stack.pop()
        if x < 0 or yy < 0 or x >= ow or yy >= oh or seen[yy * ow + x]:
            continue
        seen[yy * ow + x] = 1
        p = opx[x, yy]
        if not is_bg(p):
            continue
        opx[x, yy] = (p[0], p[1], p[2], 0)
        stack.extend(((x + 1, yy), (x - 1, yy), (x, yy + 1), (x, yy - 1)))
    name = names[index] if index < len(names) else f"band{index + 1}"
    dst = f"{prefix}{name}.png"
    out.save(dst, optimize=True)
    print(f"{dst} {ow}x{oh} from rows {top}-{bottom}")
