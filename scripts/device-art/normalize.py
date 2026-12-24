"""Bring a cropped device strip to the true 19-inch rack aspect for its height
in U, without distorting what is drawn on it.

The strip is scaled uniformly so its height is U x 100 px, then widened or
narrowed to 1086 px (19 in / 1.75 in per U) by inserting or removing whole
columns where the image is flattest: a column's energy is the sum of its
horizontal gradient, and columns are picked lowest-energy first with a
minimum spacing between picks, so the change spreads across the plain metal
and the gaps between outlets rather than landing on any one feature.

usage: python normalize.py <in.png> <out.webp> <units>
"""

import sys

from PIL import Image

src, dst, units = sys.argv[1], sys.argv[2], float(sys.argv[3])
UNIT_PX = 100
RACK_ASPECT = 19 / 1.75
TARGET_W = round(UNIT_PX * RACK_ASPECT)  # 1086 for any height
EDGE = 0.04  # never touch the outer 4%: corners, ears, screw holes
QUALITY = 82

im = Image.open(src).convert("RGBA")
w, h = im.size
target_h = round(units * UNIT_PX)
im = im.resize((round(w * target_h / h), target_h), Image.LANCZOS)
w, h = im.size


def column_energy(image):
    g = image.convert("L").load()
    width, height = image.size
    return [
        sum(abs(g[x, y] - g[x - 1, y]) + abs(g[min(width - 1, x + 1), y] - g[x, y]) for y in range(height))
        if 0 < x < width - 1
        else 10**9
        for x in range(width)
    ]


def pick_columns(image, count):
    """`count` distinct columns, lowest energy first, spread out by a minimum gap."""
    width = image.size[0]
    edge = round(width * EDGE)
    energy = column_energy(image)
    order = sorted(range(edge, width - edge), key=lambda x: energy[x])
    picks = []
    gap = max(2, ((width - 2 * edge) // max(1, count)) // 2)
    while len(picks) < count and gap >= 1:
        for x in order:
            if len(picks) >= count:
                break
            if all(abs(x - p) >= gap for p in picks):
                picks.append(x)
        gap //= 2
    return sorted(picks[:count])


def widen(image, count):
    picks = pick_columns(image, count)
    px = image.load()
    width, height = image.size
    out = Image.new("RGBA", (width + len(picks), height))
    opx = out.load()
    ox = 0
    pickset = set(picks)
    for x in range(width):
        for y in range(height):
            opx[ox, y] = px[x, y]
        ox += 1
        if x in pickset:
            # The new column is the blend of its two neighbours.
            for y in range(height):
                a, b = px[x, y], px[min(width - 1, x + 1), y]
                opx[ox, y] = tuple((a[i] + b[i]) // 2 for i in range(4))
            ox += 1
    return out


def narrow(image, count):
    picks = set(pick_columns(image, count))
    px = image.load()
    width, height = image.size
    out = Image.new("RGBA", (width - len(picks), height))
    opx = out.load()
    ox = 0
    for x in range(width):
        if x in picks:
            continue
        for y in range(height):
            opx[ox, y] = px[x, y]
        ox += 1
    return out


# Work in passes so no pass changes the width by more than a quarter: the
# energy is recomputed on the result, and a gap already widened is less
# attractive next time round.
while im.size[0] != TARGET_W:
    delta = TARGET_W - im.size[0]
    step = max(1, min(abs(delta), im.size[0] // 4))
    im = widen(im, step) if delta > 0 else narrow(im, step)

im.save(dst, "WEBP", quality=QUALITY, method=6)
print(f"{src}: {units}U -> {im.size[0]}x{im.size[1]}")
