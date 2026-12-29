"""Names on the ground: summits and craters with their heights, parks, and road numbers -> GeoJSONSeq.

    python pipeline/10_names.py        # -> data-work/overture/{landmarks,parks,park_names,road_refs}.geojsonl

Everything comes from the pinned Overture release, whose land, land use and roads are OpenStreetMap's, except the road
numbers: Overture keeps a number only where a road belongs to a mapped route, seven roads in this whole area. Its roads
do say which OpenStreetMap way each came from, so the `ref` tag is read by way id through Overpass, like the trails.

    landmarks   point   name, name_he, ele, kind (peak, crater, range), rank (0 best known, 1 notable, 2 the rest)
    parks       area    city parks. Nature reserves are not in it: green on this map means plants, and most are desert
    park_names  point   name, name_he, kind (park, reserve), ha
    road_refs   line    ref, class: motorways, trunk and primary roads that have a number

Heights are above mean sea level as OpenStreetMap has them, and only where SRTM agrees (ELE_TOLERANCE_M).
"""
from __future__ import annotations

import importlib.util
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request

import orjson
import pyarrow.compute as pc
import shapely

from config import BBOX, CONTEXT_BBOX, OVERPASS_SERVERS, OVERTURE_DIR


def load(filename: str):
    spec = importlib.util.spec_from_file_location(filename[3:-3], os.path.join(os.path.dirname(__file__), filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


overture = load("01_overture_extract.py")

# The best known, by Wikidata id or, without one, by OpenStreetMap's Hebrew name; and the English name where
# OpenStreetMap's is not the one a visitor would look for.
BEST_KNOWN = {
    "Q215471": "Mount Hermon",        # the main summit, 2814 m
    "Q540520": None,                  # Meron
    "Q193785": "Mount Tabor",
    "Q819281": "Mount Arbel",
    "Q185318": None,                  # Carmel
    "Q26768870": None,                # Masada
    "Q1571275": "Mount Ramon",
    "Q5636381": "The Small Crater",
    "מכתש רמון": "Makhtesh Ramon",
    "המכתש הגדול": "The Large Crater",
}
ENGLISH = {"Q122509012": "Hermon Summit in Israel"}  # as its Hebrew name says; it is not the mountain's top
CRATER = re.compile("^ה?מכתש ")

# OpenStreetMap's summit heights run 3 m above SRTM's (its cells smooth a summit), and 93% lie within this. The rest are
# mistakes or misplaced points, up to 332 m off: those summits keep their name and show no height.
ELE_TOLERANCE_M = 25.0

PARK_CLASSES = {"park"}
RESERVE_CLASSES = {"national_park", "nature_reserve"}
EXTENSION = re.compile(r"הרחבה|harhava|extension", re.I)
PARK_NAME_HA = 5.0
ROAD_REF_CLASSES = {"motorway": 7, "trunk": 7, "primary": 9}  # and the zoom their numbers start at


def tidy_name(name: str | None) -> str | None:
    """OpenStreetMap often has the height in front of a summit's English name: "1204 Mt. Avital"."""
    return re.sub(r"^\d{3,4}\s+", "", name).strip() or None if name else None


def trusted_height(ele: float | None, ground: float) -> int | None:
    """The mapped height when SRTM's highest cell around the point agrees with it."""
    return round(ele) if ele is not None and abs(ele - ground) <= ELE_TOLERANCE_M else None


def landmark(row: dict, ground) -> dict | None:
    """Properties of a summit or a crater, or None. `ground()` gives SRTM's highest cell near it."""
    names, wikidata = row.get("names"), row.get("wikidata")
    he, en = overture.hebrew_name(names), tidy_name(overture.english_name(names))
    if not he and not en:
        return None
    crater = row["class"] == "valley" and bool(he and CRATER.match(he))
    if not crater and row["class"] not in ("peak", "volcano", "mountain_range"):
        return None
    key = next((k for k in (wikidata, he if crater else None) if k in BEST_KNOWN), None)
    if row["class"] == "mountain_range" and key is None:
        return None  # drawn as lines along the ridge, mostly unnamed in English; the summits carry the names
    kind = "crater" if crater else "range" if row["class"] == "mountain_range" else "peak"
    rank = 0 if key else 1 if crater or wikidata else 2
    return {
        "name": (key and BEST_KNOWN[key]) or ENGLISH.get(wikidata) or en, "name_he": he, "kind": kind, "rank": rank,
        "ele": trusted_height(row.get("elevation"), ground()) if kind == "peak" and row.get("elevation") is not None else None,
        "_minzoom": (8, 10, 12)[rank],
    }


def hectares(geom) -> float:
    """Area on the ground, near enough to rank parks: degrees scaled at the shape's own latitude."""
    return geom.area * 111_320 * 110_900 * math.cos(math.radians(geom.centroid.y)) / 10_000


def park_name(row: dict, ha: float) -> dict | None:
    he, en = overture.hebrew_name(row.get("names")), overture.english_name(row.get("names"))
    if not (he or en) or EXTENSION.search(f"{he} {en}"):
        return None
    if row["class"] in PARK_CLASSES:
        return {"name": en, "name_he": he, "kind": "park", "ha": round(ha), "_minzoom": 12} if ha >= PARK_NAME_HA else None
    if row["class"] in RESERVE_CLASSES and ha >= 100:
        return {"name": en, "name_he": he, "kind": "reserve", "ha": round(ha), "_minzoom": 10 if ha >= 5000 else 11 if ha >= 1000 else 12}
    return None


def one_per_name(features: list[tuple[dict, object]]) -> list[tuple[dict, object]]:
    """The largest of the areas that share a name: a reserve is often mapped in several pieces."""
    best: dict[str, tuple[dict, object]] = {}
    for props, geom in features:
        key = props["name_he"] or props["name"]
        if key not in best or props["ha"] > best[key][0]["ha"]:
            best[key] = (props, geom)
    return list(best.values())


def road_number(ref: str | None) -> str | None:
    """One number for a sign: the first of a list ("90;1"), and only digits, with a letter before them abroad (M51)."""
    first = (ref or "").split(";")[0].strip()
    return first if re.fullmatch(r"[A-Z]{0,2}\d{1,4}", first) else None


def way_ids(sources: list[dict] | None) -> list[int]:
    """The OpenStreetMap ways a road was made from: record ids look like "w331982554@18"."""
    found = (re.match(r"w(\d+)@", s.get("record_id") or "") for s in sources or [] if s.get("dataset") == "OpenStreetMap")
    return [int(m[1]) for m in found if m]


def number_of(sources: list[dict] | None, refs: dict[int, str]) -> str | None:
    """A road's number, when every way it came from that has a number has the same one."""
    numbers = {n for n in (road_number(refs.get(i)) for i in way_ids(sources)) if n}
    return numbers.pop() if len(numbers) == 1 else None


def fetch_refs() -> dict[int, str]:
    """{way id: ref} of the numbered main roads, from OpenStreetMap."""
    w, s, e, n = CONTEXT_BBOX
    classes = "|".join(f"{c}|{c}_link" for c in ROAD_REF_CLASSES)
    query = f'[out:json][timeout:300];way[highway~"^({classes})$"][ref]({s},{w},{n},{e});out tags qt;'
    body = urllib.parse.urlencode({"data": query}).encode()
    for attempt in range(3):
        for url in OVERPASS_SERVERS:
            try:
                req = urllib.request.Request(url, data=body, headers={"User-Agent": "israel-3d-pipeline"})
                with urllib.request.urlopen(req, timeout=330) as resp:
                    answer = json.loads(resp.read())
                refs = {el["id"]: el["tags"]["ref"] for el in answer.get("elements", []) if el.get("type") == "way"}
                if len(refs) < 1000:
                    raise RuntimeError(answer.get("remark") or f"only {len(refs)} numbered ways")
                print(f"overpass: {len(refs):,} numbered ways")
                return refs
            except Exception as exc:  # noqa: BLE001 - any failure means "try the next server"
                print(f"  {url} failed: {repr(exc)[:200]}", flush=True)
        time.sleep(20 * (attempt + 1))
    sys.exit("every Overpass server failed: the map would lose its road numbers")


def read(theme: str, typ: str, columns: list[str], keep, box=CONTEXT_BBOX):
    w, s, e, n = box
    inside = ((pc.field("bbox", "xmin") <= e) & (pc.field("bbox", "xmax") >= w)
              & (pc.field("bbox", "ymin") <= n) & (pc.field("bbox", "ymax") >= s))
    for batch in overture.open_type(theme, typ).to_batches(columns=[*columns, "geometry"], filter=inside & keep):
        rows = batch.to_pylist()
        yield from zip(rows, shapely.from_wkb([r.pop("geometry") for r in rows]))


def write(name: str, features) -> int:
    with open(os.path.join(OVERTURE_DIR, f"{name}.geojsonl"), "wb") as out:
        n = 0
        for props, geom in features:
            minzoom = props.pop("_minzoom", None)
            extra = b',"tippecanoe":{"minzoom":%d}' % minzoom if minzoom is not None else b""
            out.write(b'{"type":"Feature"' + extra + b',"properties":' + orjson.dumps(overture.clean(props)) + b',"geometry":' + shapely.to_geojson(geom).encode() + b"}\n")
            n += 1
    print(f"{n:,} {name}")
    return n


def point_of(geom):
    if geom.geom_type == "Point":
        return geom
    return geom.interpolate(0.5, normalized=True) if geom.geom_type == "LineString" else geom.representative_point()


def highest_near(dem, lon: float, lat: float, r: int = 5) -> float:
    """SRTM's highest cell within `r` cells (about 160 m) of a point."""
    k = 2**dem.MAX_ZOOM * 256
    cx, cy = int((lon + 180) / 360 * k), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k)
    cells = dem.srtm_cells(dem.MAX_ZOOM, cx // 256, cy // 256)
    row, col = cy % 256, cx % 256
    return float(cells[max(0, row - r):row + r + 1, max(0, col - r):col + r + 1].max())


def main() -> None:
    os.makedirs(OVERTURE_DIR, exist_ok=True)
    dem = load("02_dem_tiles.py")

    landmarks = []
    kinds = pc.field("class").isin(["peak", "volcano", "mountain_range", "valley"])
    for row, geom in read("base", "land", ["names", "class", "elevation", "wikidata"], kinds):
        at = point_of(geom)
        props = landmark(row, lambda: highest_near(dem, at.x, at.y))
        if props:
            landmarks.append((props, at))
    found = sum(p["rank"] == 0 for p, _ in landmarks)
    if found != len(BEST_KNOWN):
        sys.exit(f"{found} of the {len(BEST_KNOWN)} best known landmarks found: their ids or names have changed")
    write("landmarks", landmarks)

    parks, names = [], []
    for row, geom in read("base", "land_use", ["names", "class"], pc.field("class").isin(sorted(PARK_CLASSES | RESERVE_CLASSES))):
        if geom.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        if row["class"] in PARK_CLASSES:
            parks.append(({}, geom))
        props = park_name(row, hectares(geom))
        if props:
            names.append((props, geom.representative_point()))
    write("parks", parks)
    write("park_names", one_per_name(names))

    refs = fetch_refs()
    numbered = []
    for row, geom in read("transportation", "segment", ["class", "sources"], pc.field("class").isin(sorted(ROAD_REF_CLASSES)), BBOX):
        ref = number_of(row["sources"], refs)
        if ref:
            numbered.append(({"ref": ref, "class": row["class"], "_minzoom": ROAD_REF_CLASSES[row["class"]]}, geom))
    write("road_refs", numbered)
    print(f"{len({p['ref'] for p, _ in numbered})} different road numbers")


if __name__ == "__main__":
    main()
