"""Build the street-name file behind the street sign: Tel Aviv-Yafo and its neighbours, Hebrew and English.

The `roads` layer of the base tiles carries no names, and rebuilding the tiles is the data build's business. So this
is a stopgap of the same kind as public/search-index.json: a small committed file that deploys with the code that
reads it. Once the road tiles carry names, the sign can read those and cover the country.

    pip install pyarrow shapely
    python scripts/build-streets.py

Source: Overture Maps transportation segments, which hold OpenStreetMap's names (ODbL). Nothing municipal.

Output: public/streets-tlv.json
    {"version": 1, "attribution": "...", "bounds": [w, s, e, n], "scale": 100000,
     "streets": [[hebrew, english, line, ...], ...]}
    A line is [x, y, dx, dy, dx, dy, ...]: WGS84 degrees times `scale`, counted from the west and south bounds, each
    point as the step from the one before. A step is about 1 m. `english` is "" where OpenStreetMap has no English name.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
from collections import defaultdict

import pyarrow.compute as pc
import pyarrow.dataset as ds
import shapely
from shapely import affinity

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
from config import OVERTURE_BUCKET, OVERTURE_RELEASE  # noqa: E402

OUT_PATH = os.path.join(ROOT, "public", "streets-tlv.json")
BOUNDS = (34.735, 32.025, 34.855, 32.150)
SCALE = 100_000
SIMPLIFY_M = 2.0
M_PER_DEG = 111_320.0
CLASSES = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street", "pedestrian"}
HEBREW = re.compile(r"[\u05d0-\u05ea]")
INVISIBLE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]")


def tidy(name: str | None) -> str:
    return " ".join(INVISIBLE.sub("", name or "").split())


def names_of(names: dict | None) -> tuple[str, str]:
    """Hebrew and English name; "" where there is none."""
    names = names or {}
    common = names.get("common") or []
    common = common if isinstance(common, dict) else dict(common)
    primary = tidy(names.get("primary"))
    hebrew = tidy(common.get("he")) or (primary if HEBREW.search(primary) else "")
    english = tidy(common.get("en")) or (primary if primary.isascii() else "")
    return hebrew, english


def filesystem():
    import importlib.util
    spec = importlib.util.spec_from_file_location("extract", os.path.join(ROOT, "pipeline", "01_overture_extract.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.s3()


def encode(line: shapely.LineString) -> list[int]:
    points = [(round((x - BOUNDS[0]) * SCALE), round((y - BOUNDS[1]) * SCALE)) for x, y in line.coords]
    out = list(points[0])
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        if (ax, ay) != (bx, by):
            out += [bx - ax, by - ay]
    return out if len(out) > 2 else []


def main() -> None:
    w, s, e, n = BOUNDS
    dataset = ds.dataset(f"{OVERTURE_BUCKET}/release/{OVERTURE_RELEASE}/theme=transportation/type=segment/", filesystem=filesystem(), format="parquet")
    box = (pc.field("bbox", "xmin") <= e) & (pc.field("bbox", "xmax") >= w) & (pc.field("bbox", "ymin") <= n) & (pc.field("bbox", "ymax") >= s)
    lines: dict[tuple[str, str], list] = defaultdict(list)
    unnamed = 0
    area = shapely.box(*BOUNDS)
    for row in dataset.to_table(columns=["subtype", "class", "names", "geometry"], filter=box & (pc.field("subtype") == "road")).to_pylist():
        if row["class"] not in CLASSES:
            continue
        hebrew, english = names_of(row["names"])
        if not hebrew and not english:
            unnamed += 1
            continue
        lines[(hebrew, english)].append(shapely.from_wkb(row["geometry"]))

    # The same Hebrew name with and without an English one is one street mapped by two people: share the English name.
    known = {hebrew: english for hebrew, english in lines if hebrew and english}
    streets: dict[tuple[str, str], list] = defaultdict(list)
    for (hebrew, english), parts in lines.items():
        streets[(hebrew, english or known.get(hebrew, ""))] += parts

    # Simplified in a plane where a unit is a metre both ways, then put back.
    kx, ky = M_PER_DEG * math.cos(math.radians((s + n) / 2)), M_PER_DEG
    out = []
    for (hebrew, english), parts in sorted(streets.items()):
        merged = shapely.line_merge(shapely.intersection(shapely.union_all(parts), area))
        flat = affinity.scale(merged, kx, ky, origin=(0, 0)).simplify(SIMPLIFY_M)
        back = affinity.scale(flat, 1 / kx, 1 / ky, origin=(0, 0))
        encoded = [c for g in shapely.get_parts(back) if g.geom_type == "LineString" and (c := encode(g))]
        if encoded:
            out.append([hebrew, english, *encoded])

    if len(out) < 1000:
        raise SystemExit(f"only {len(out)} streets: not writing the file")
    document = {"version": 1, "attribution": f"Street names: Overture Maps transportation {OVERTURE_RELEASE}; © OpenStreetMap contributors",
                "bounds": BOUNDS, "scale": SCALE, "streets": out}
    with open(OUT_PATH, "w", encoding="utf-8", newline="\n") as f:
        json.dump(document, f, ensure_ascii=False, separators=(",", ":"))
    both = sum(1 for h, en, *_ in out if h and en)
    print(f"{len(out)} streets, {both} with both names, {unnamed} unnamed segments skipped, {os.path.getsize(OUT_PATH) / 1024:.0f} KB")


if __name__ == "__main__":
    main()
