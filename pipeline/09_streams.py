"""The derived stream network, cut down to what lies in the valleys of this map's own terrain.

    python pipeline/09_streams.py [--source DIR]     # DIR: already downloaded hydrology files

Reads   network.bin.gz, lookup.bin.gz, area.geojson and validation.json of Zeevmala/3D-hydrology (streams of 1 km2 or
        more of upstream area, from Copernicus GLO-30), OUT_DIR/terrain/12 (the ground the map draws), and
        data-work/overture/water.geojsonl and waterways.geojsonl (01_overture_extract.py water waterways).
Writes  OUT_DIR/streams/streams.pmtiles   layers `streams`, `osm` (OpenStreetMap lines that stay), `rivers` (flow all year),
                                          `names`
        OUT_DIR/streams/network.bin.gz    as published, for the rain trace
        OUT_DIR/streams/lookup.bin.gz     as published
        OUT_DIR/streams/fit.bin.gz        one byte per network vertex: 1 when the line from it to the next one fits
        OUT_DIR/streams/rivers.json       the rivers of known direction, for the moving water
        OUT_DIR/streams/report.json       what was measured

The two elevation models differ, so a stream can lie beside its valley here. Every 25 m the ground is read across the
stream, 150 m to each side, stopping where it climbs 5 m above the stream. The stream fits where nothing on the way is more than
VALLEY_TOLERANCE_M lower. A stretch that does not fit is not drawn, and OpenStreetMap's line, where there is one, stays.

On flat ground that test passes everything, so it proves nothing there. A stream of MAPPED_KM2 or more is one that
OpenStreetMap can be expected to have, so on flat ground it is drawn only where OpenStreetMap has a line beside it.

Elevations are compared only with elevations a few metres away in the same tiles, so no vertical datum is involved.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import struct
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import numpy as np
import orjson
import shapely
from PIL import Image

from config import CONTEXT_BBOX, HYDROLOGY_URL, OUT_DIR, OVERTURE_DIR, PERENNIAL_RIVERS, VALLEY_MIN_SHARE, VALLEY_TOLERANCE_M, WORK_DIR

ZOOM, TILE = 12, 512
WORLD_PX = 2**ZOOM * TILE
EARTH_M = 40_075_016.686
NO_DATA = -32768
STEP_M = 25.0          # between two readings along a stream
REACH_M, ACROSS_M = 150, 10
WALL_M = 5.0           # ground this much above the stream ends the valley, so the next valley is not looked into
CRUMB_M = 700.0        # times the Strahler order: a stretch that hangs together with less than this is a stray, and left out
SMOOTH = 9             # readings (about 200 m) that vote on whether a place fits, so a line is not cut into crumbs
MAPPED_KM2 = 10.0      # upstream area from which OpenStreetMap decides on flat ground
ROUND_M = 15.0         # how far from a corner a drawn line may start to turn; the elevation cells leave stairs
NEAR_M = 100.0         # two drawings of one stream; the distance the hydrology build validates at
# Strahler order -> first zoom. A stream changes order only where another joins it, so no line has a hole in it.
ORDER_MINZOOM = {1: 11, 2: 10, 3: 8, 4: 6}
FILES = ("network.bin.gz", "lookup.bin.gz", "area.geojson", "validation.json")


# --- The hydrology files --------------------------------------------------------------------------------------

@dataclass
class Network:
    """network.bin of 3D-hydrology ("Data contract" in its design document), the fields this step needs."""
    start: np.ndarray      # segment i owns vertices start[i] to start[i + 1] - 1, upstream to downstream
    next: np.ndarray       # the segment downstream, -1 at an outlet
    name: np.ndarray
    area_km2: np.ndarray
    dest: np.ndarray
    order: np.ndarray
    lnglat: np.ndarray
    names: list[dict]


def parse_network(data: bytes) -> Network:
    if data[:4] != b"HYN1":
        raise ValueError(f"not a stream network: {data[:4]!r}")
    n, v, names_bytes = struct.unpack_from("<III", data, 4)
    at = 16

    def take(dtype: str, count: int) -> np.ndarray:
        nonlocal at
        out = np.frombuffer(data, dtype=dtype, count=count, offset=at)
        at += out.nbytes + (-out.nbytes % 4)
        return out

    start, nxt, name, area = take("<u4", n + 1), take("<i4", n), take("<i4", n), take("<f4", n)
    take("<f4", n), take("<f4", n)
    dest, order, verts = take("u1", n), take("u1", n), take("<i4", 2 * v).reshape(v, 2)
    names = json.loads(data[at:at + names_bytes].decode("utf-8"))
    return Network(start.astype(np.int64), nxt, name, area, dest, order, verts / 1e5, names)


def trace_destination(network: Network, lookup: bytes, lng: float, lat: float) -> int:
    """The sea a point drains to, 0 for none: the point's lookup cell, then downstream to the outlet."""
    width, height, _ = struct.unpack_from("<III", lookup, 4)
    lng0, lat0, cell = struct.unpack_from("<ddd", lookup, 16)
    # A point on an edge belongs to the cell east and south of it, as in the page (src/tools/streams-core.ts).
    col, row = math.floor((lng - lng0) / cell + 1e-9), math.floor((lat0 - lat) / cell + 1e-9)
    if not (0 <= col < width and 0 <= row < height):
        return 0
    cells, i = width * height, row * width + col
    seg = struct.unpack_from("<i", lookup, 40 + 4 * i)[0]
    if seg < 0:
        return lookup[40 + 8 * cells + (-2 * cells % 4) * 2 + i]
    while network.next[seg] >= 0:
        seg = int(network.next[seg])
    return int(network.dest[seg])


def fetch(source: str | None) -> dict[str, bytes]:
    """The hydrology files, each checked against the SHA-256 in its own manifest."""
    def read(name: str) -> bytes:
        if source:
            with open(os.path.join(source, name), "rb") as f:
                return f.read()
        with urllib.request.urlopen(HYDROLOGY_URL + name, timeout=120) as r:
            return r.read()

    manifest = json.loads(read("manifest.json"))
    if manifest["synthetic"]:
        raise SystemExit("the hydrology files are synthetic")
    with ThreadPoolExecutor(4) as pool:
        files = dict(zip(FILES, pool.map(read, FILES)))
    for name, data in files.items():
        if hashlib.sha256(data).hexdigest() != manifest["files"][name]["sha256"]:
            raise SystemExit(f"{name} is not the file its manifest describes")
    return {**files, "manifest": manifest}


# --- Ground ---------------------------------------------------------------------------------------------------

@dataclass
class Ground:
    """Elevations on the pixels of the zoom-12 terrain tiles, in one array. x0, y0: its corner, in world pixels."""
    metres: np.ndarray
    x0: int
    y0: int

    def at(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        """Bilinear, at world pixels; NaN where there is no tile."""
        u, v = x - self.x0 - 0.5, y - self.y0 - 0.5
        i, j = np.floor(u).astype(np.int64), np.floor(v).astype(np.int64)
        rows, cols = self.metres.shape
        inside = (i >= 0) & (j >= 0) & (i < cols - 1) & (j < rows - 1)
        fu, fv = u - i, v - j
        i, j = np.where(inside, i, 0), np.where(inside, j, 0)
        a, b, c, d = (self.metres[j + dj, i + di].astype(np.float32) for dj, di in ((0, 0), (0, 1), (1, 0), (1, 1)))
        known = inside & (np.minimum(np.minimum(a, b), np.minimum(c, d)) > NO_DATA)
        return np.where(known, (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv, np.nan).astype(np.float32)


def read_ground(folder: str) -> Ground:
    tiles = [(int(x), int(y[:-5])) for x in os.listdir(folder) for y in os.listdir(os.path.join(folder, x))]
    if not tiles:
        raise SystemExit(f"no terrain tiles in {folder}")
    xs, ys = [t[0] for t in tiles], [t[1] for t in tiles]
    x0, y0 = min(xs), min(ys)
    out = np.full(((max(ys) - y0 + 1) * TILE, (max(xs) - x0 + 1) * TILE), NO_DATA, np.int16)

    def one(tile: tuple[int, int]) -> None:
        x, y = tile
        rgb = np.asarray(Image.open(os.path.join(folder, str(x), f"{y}.webp")).convert("RGB")).astype(np.int32)
        out[(y - y0) * TILE:(y - y0 + 1) * TILE, (x - x0) * TILE:(x - x0 + 1) * TILE] = rgb[..., 0] * 256 + rgb[..., 1] - 32768

    with ThreadPoolExecutor(os.cpu_count()) as pool:
        list(pool.map(one, tiles))
    return Ground(out, x0 * TILE, y0 * TILE)


def world_px(lnglat: np.ndarray) -> np.ndarray:
    lat = np.radians(lnglat[:, 1])
    return np.column_stack([(lnglat[:, 0] + 180) / 360, (1 - np.arcsinh(np.tan(lat)) / np.pi) / 2]) * WORLD_PX


def metres_per_px(lat: np.ndarray) -> np.ndarray:
    return EARTH_M * np.cos(np.radians(lat)) / WORLD_PX


@dataclass
class Samples:
    """Readings along many lines. `piece` is the vertex the reading's straight piece starts from, `line` its line."""
    lnglat: np.ndarray
    px: np.ndarray
    ahead: np.ndarray      # unit vector downstream, in pixels
    metres: np.ndarray     # the length each reading stands for
    piece: np.ndarray
    line: np.ndarray


def sample(lnglat: np.ndarray, line_of: np.ndarray, step_m: float = STEP_M) -> Samples:
    """Midpoints of parts no longer than `step_m`, along lines given as vertices and the line each vertex is on."""
    px = world_px(lnglat)
    piece = np.flatnonzero(line_of[1:] == line_of[:-1])
    delta = px[piece + 1] - px[piece]
    pixels = np.hypot(*delta.T)
    piece, delta, pixels = piece[pixels > 0], delta[pixels > 0], pixels[pixels > 0]
    metres = pixels * metres_per_px(lnglat[piece, 1])
    parts = np.maximum(1, np.ceil(metres / step_m)).astype(np.int64)
    own = np.repeat(np.arange(piece.size), parts)
    share = ((np.arange(own.size) - np.repeat(np.cumsum(parts) - parts, parts) + 0.5) / parts[own])[:, None]
    p = piece[own]
    return Samples(lnglat[p] + share * (lnglat[p + 1] - lnglat[p]), px[p] + share * delta[own], delta[own] / pixels[own, None],
                   (metres / parts)[own], p, line_of[p])


def above_floor(ground: Ground, s: Samples) -> tuple[np.ndarray, np.ndarray]:
    """How far each reading lies above the lowest ground across its valley, and how uneven the ground across it is at all.
    Metres; NaN where the ground is unknown."""
    scale = metres_per_px(s.lnglat[:, 1])
    here = ground.at(s.px[:, 0], s.px[:, 1])
    lowest, bottom, top = here.copy(), here.copy(), here.copy()
    across = np.column_stack([-s.ahead[:, 1], s.ahead[:, 0]])
    for side in (1, -1):
        open_ = np.isfinite(here)
        for reach in range(ACROSS_M, REACH_M + 1, ACROSS_M):
            at = s.px + (side * reach / scale)[:, None] * across
            there = ground.at(at[:, 0], at[:, 1])
            bottom, top = np.fmin(bottom, there), np.fmax(top, there)
            open_ &= there <= here + WALL_M
            lowest = np.where(open_ & (there < lowest), there, lowest)
    return here - lowest, top - bottom


# --- Which stretches are drawn ----------------------------------------------------------------------------------

def vote(flag: np.ndarray, line: np.ndarray, window: int = SMOOTH) -> np.ndarray:
    """The majority of the readings around each one, on the same line (its ends have fewer neighbours)."""
    if not flag.size:
        return flag
    first = np.r_[0, np.flatnonzero(np.diff(line)) + 1]
    counts = np.diff(np.r_[first, line.size])
    lo_line, hi_line = np.repeat(first, counts), np.repeat(first + counts, counts)
    i, half = np.arange(line.size), window // 2
    lo, hi = np.maximum(i - half, lo_line), np.minimum(i + half + 1, hi_line)
    total = np.r_[0, np.cumsum(flag)]
    return 2 * (total[hi] - total[lo]) > hi - lo


def by_piece(flag: np.ndarray, s: Samples, vertices: int) -> np.ndarray:
    """One answer per vertex, for the straight piece after it: what most of its length says."""
    yes = np.bincount(s.piece, weights=np.where(flag, s.metres, 0), minlength=vertices)
    return yes * 2 > np.bincount(s.piece, weights=s.metres, minlength=vertices)


def runs(keep: np.ndarray, line_of: np.ndarray) -> list[tuple[int, int]]:
    """First and last vertex of each unbroken stretch of kept pieces."""
    on = np.r_[False, keep[:-1] & (line_of[1:] == line_of[:-1]), False]
    # A line's last vertex starts no piece, so two lines never run together.
    edges = np.diff(on.astype(np.int8))
    return list(zip(np.flatnonzero(edges == 1).tolist(), np.flatnonzero(edges == -1).tolist()))


def near(points: np.ndarray, lines: np.ndarray, reach_m: float = NEAR_M) -> np.ndarray:
    """Whether each point (WGS84) is within reach of a line. Local metres: both are scaled at the map's middle latitude."""
    out = np.zeros(len(points), bool)
    if not len(points) or not len(lines):
        return out
    k = np.array([111_320 * math.cos(math.radians(31.4)), 111_000])
    tree = shapely.STRtree(shapely.transform(lines, lambda xy: xy * k))
    out[np.unique(tree.query(shapely.points(points * k), predicate="dwithin", distance=reach_m)[0])] = True
    return out


def inside_any(points: np.ndarray, polygons: list) -> np.ndarray:
    out = np.zeros(len(points), bool)
    for polygon in polygons:
        w, south, e, n = shapely.bounds(polygon)
        box = np.flatnonzero((points[:, 0] >= w) & (points[:, 0] <= e) & (points[:, 1] >= south) & (points[:, 1] <= n))
        shapely.prepare(polygon)
        out[box[shapely.contains_xy(polygon, *points[box].T)]] = True
    return out


def flows_down(line: np.ndarray, streams: np.ndarray, streams_line: np.ndarray, ground: Ground) -> int:
    """1 when a mapped river is drawn downstream, -1 when upstream, 0 when neither can be shown.

    Asked of the derived streams beside it, which know their direction; failing that, of the ground at its two ends."""
    s = sample(line, np.zeros(len(line), int))
    d = sample(streams, streams_line)
    if d.px.size:
        tree = shapely.STRtree(shapely.points(d.px))
        reach = NEAR_M / metres_per_px(line[:1, 1])[0]
        mine, theirs = tree.query_nearest(shapely.points(s.px), max_distance=reach, all_matches=False)
        along = float(((s.ahead[mine] * d.ahead[theirs]).sum(axis=1) * s.metres[mine]).sum())
        if abs(along) > 0.3 * s.metres.sum():
            return 1 if along > 0 else -1
    ends = ground.at(*world_px(line[[0, -1]]).T)
    fall = float(ends[0] - ends[1])
    return 0 if not math.isfinite(fall) or abs(fall) < 2 * VALLEY_TOLERANCE_M else (1 if fall > 0 else -1)


# --- Files ----------------------------------------------------------------------------------------------------

def read_overture(name: str) -> list[dict]:
    with open(os.path.join(OVERTURE_DIR, name), "rb") as f:
        return [orjson.loads(line) for line in f]


def flatten(lines: list[np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
    return np.concatenate(lines), np.repeat(np.arange(len(lines)), [len(x) for x in lines])


def feature(coords: np.ndarray, props: dict, minzoom: int) -> bytes:
    return orjson.dumps({"type": "Feature", "tippecanoe": {"minzoom": minzoom}, "properties": {k: v for k, v in props.items() if v is not None},
                         "geometry": {"type": "LineString", "coordinates": np.round(coords, 6).tolist()}}) + b"\n"


def order_minzoom(order: int) -> int:
    return ORDER_MINZOOM.get(int(order), 5)


def joined_length(drawn: list[tuple[int, int]], lnglat: np.ndarray) -> np.ndarray:
    """For each drawn stretch, the metres of everything drawn that it hangs together with. Stretches meet in a shared vertex."""
    group: dict[tuple, tuple] = {}

    def root(at: tuple) -> tuple:
        while group.setdefault(at, at) != at:
            group[at] = at = group[group[at]]
        return at

    metres = np.zeros(len(drawn))
    for i, (a, b) in enumerate(drawn):
        group[root(tuple(lnglat[a]))] = root(tuple(lnglat[b]))
        px = world_px(lnglat[a:b + 1])
        metres[i] = (np.hypot(*np.diff(px, axis=0).T) * metres_per_px(lnglat[a:b, 1])).sum()
    total: dict[tuple, float] = {}
    for (a, _), m in zip(drawn, metres):
        total[root(tuple(lnglat[a]))] = total.get(root(tuple(lnglat[a])), 0) + float(m)
    return np.array([total[root(tuple(lnglat[a]))] for a, _ in drawn])


def outside(line: np.ndarray, polygons: list) -> list[np.ndarray]:
    """The parts of a line that lie outside the polygons, in its direction."""
    left = shapely.linestrings(line)
    for polygon in polygons:
        if shapely.intersects(polygon, left):
            left = shapely.difference(left, polygon)
    return [shapely.get_coordinates(part) for part in shapely.get_parts(shapely.line_merge(left, directed=True)) if shapely.length(part) > 1e-3]


def unbroken_names(network: Network) -> np.ndarray:
    """The name of each segment, with slips mended: where a stream turns into another and then back, it was itself all along."""
    name, down = network.name.copy(), network.next
    main = np.full(len(name), -1)       # the largest named inflow of each segment
    for i in np.argsort(network.area_km2):
        if down[i] >= 0 and name[i] >= 0:
            main[down[i]] = i
    for head in np.flatnonzero(name >= 0):
        above = main[head]
        if above < 0 or name[above] == name[head]:
            continue
        between, at = [], int(head)
        while at >= 0 and name[at] == name[head]:
            between.append(at)
            at = int(down[at])
        if at >= 0 and name[at] == name[above]:
            name[between] = name[above]
    return name


def name_runs(network: Network, drawn: np.ndarray) -> list[tuple[np.ndarray, dict, int]]:
    """Consecutive segments of one name as one line, long enough to write the name on; `drawn`: segments mostly drawn."""
    n, name = len(network.next), unbroken_names(network)
    named = (name >= 0) & drawn
    follows = np.zeros(n, bool)
    down = network.next
    same = (down >= 0) & named & (name[down] == name) & named[down]
    follows[down[same]] = True
    taken, out = np.zeros(n, bool), []
    # Largest first: segments are numbered by falling upstream area, so the main stem of a name is walked from its longest head.
    for head in np.flatnonzero(named & ~follows):
        parts, at = [], int(head)
        while at >= 0 and named[at] and name[at] == name[head] and not taken[at]:
            taken[at] = True
            parts.append(network.lnglat[network.start[at] + (1 if parts else 0):network.start[at + 1]])
            last, at = at, int(down[at])
        if parts:
            label = network.names[name[head]]
            out.append((np.concatenate(parts), {"name": label["en"], "name_he": label["he"], "order": int(network.order[last])}, last))
    return out


def rounded(line: np.ndarray) -> np.ndarray:
    """Each corner cut ROUND_M before and after it, or a third of the piece where that is shorter. Ends stay."""
    if len(line) < 3:
        return line
    delta = np.diff(line, axis=0)
    metres = np.hypot(*(np.diff(world_px(line), axis=0) * metres_per_px(line[:-1, 1])[:, None]).T)
    cut = (np.minimum(1 / 3, ROUND_M / np.maximum(metres, 1e-6)))[:, None] * delta
    corners = np.stack([line[1:-1] - cut[:-1], line[1:-1] + cut[1:]], axis=1).reshape(-1, 2)
    return np.concatenate([line[:1], corners, line[-1:]])


def tippecanoe(out: str, layers: dict[str, str]) -> None:
    box = ",".join(map(str, CONTEXT_BBOX))
    args = ["tippecanoe", "--force", "--quiet", "-o", out, "-Z5", "-z12", f"--clip-bounding-box={box}", "--simplification=4",
            "--no-tile-size-limit", "--no-feature-limit", "-n", "Streams", "-A", "Streams: 3D-hydrology, from Copernicus GLO-30; OpenStreetMap contributors"]
    subprocess.run(args + [f"-L{name}:{path}" for name, path in layers.items()], check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--source", help="folder with the hydrology files and their manifest.json")
    args = parser.parse_args()
    files = fetch(args.source)
    network = parse_network(gzip.decompress(files["network.bin.gz"]))
    vertices = len(network.lnglat)
    segment = np.repeat(np.arange(len(network.next)), np.diff(network.start))
    ground = read_ground(os.path.join(OUT_DIR, "terrain", str(ZOOM)))

    # 1. Known destinations, through the very files the page will read.
    lookup = gzip.decompress(files["lookup.bin.gz"])
    codes = {name: int(code) for code, name in files["manifest"]["destinations"].items()}
    places = json.loads(files["validation.json"])["known_destinations"]["places"]
    wrong = [p["en"] for p in places if trace_destination(network, lookup, p["lng"], p["lat"]) != codes[p["expected"]]]
    print(f"known destinations: {len(places) - len(wrong)} of {len(places)}")
    if wrong:
        raise SystemExit(f"traced to the wrong sea: {', '.join(wrong)}")

    # 2. The fit to this map's ground.
    s = sample(network.lnglat, segment)
    above, relief = above_floor(ground, s)
    fits = above <= VALLEY_TOLERANCE_M      # False where the ground is unknown
    osm = [(f["properties"], shapely.get_coordinates(shapely.from_geojson(orjson.dumps(f["geometry"])))) for f in read_overture("waterways.geojsonl")]
    osm_lines = np.array([shapely.linestrings(line) for _, line in osm], dtype=object)
    by_osm = near(s.lnglat, osm_lines)
    flat = relief <= VALLEY_TOLERANCE_M
    large = network.area_km2[s.line] >= MAPPED_KM2
    fit_piece = by_piece(vote(fits & (by_osm | ~(flat & large)), s.line), s, vertices)
    area = shapely.union_all(shapely.get_parts(shapely.from_geojson(files["area.geojson"])))
    shapely.prepare(area)
    inside = shapely.contains_xy(area, *s.lnglat.T)
    share = lambda yes, of: float(s.metres[yes & of].sum() / s.metres[of].sum())  # noqa: E731
    kept = fit_piece[s.piece]
    fit = {"share_on_valley_floor": round(share(fits, inside), 4), "share_where_ground_is_uneven": round(share(fits, inside & ~flat), 4),
           "share_of_length_on_flat_ground": round(share(flat, inside), 4), "share_drawn": round(share(kept, inside), 4),
           "share_of_drawn_on_valley_floor": round(share(fits, inside & kept), 4), "length_km": round(float(s.metres[inside].sum()) / 1000),
           "tolerance_m": VALLEY_TOLERANCE_M}
    print("valley floor:", fit)
    if fit["share_on_valley_floor"] < VALLEY_MIN_SHARE:
        raise SystemExit(f"under {VALLEY_MIN_SHARE:.0%} of the stream length lies on the valley floor; nothing is written")

    # 3. OpenStreetMap's lines: rivers that flow all year keep their own drawing, and so do the lines nothing derived replaces.
    streams = network.lnglat
    lakes = [shapely.from_geojson(orjson.dumps(f["geometry"])) for f in read_overture("water.geojsonl")
             if f["geometry"]["type"].endswith("Polygon") and f["properties"].get("subtype") not in ("river", "stream", "canal")]
    lakes = [g for g in lakes if shapely.area(g) * 1.05e4 > 0.5]      # square degrees to about km2
    flows_all_year = [p.get("name") in PERENNIAL_RIVERS and not p.get("intermittent") for p, _ in osm]
    rivers, still_km = [], 0.0
    for name in PERENNIAL_RIVERS:
        ways = [shapely.linestrings(line) for (p, line), yes in zip(osm, flows_all_year) if yes and p["name"] == name]
        # Joined only end to start, so ways that were mapped in one direction are judged together.
        for whole in shapely.get_parts(shapely.line_merge(shapely.multilinestrings(ways), directed=True)) if ways else []:
            line = shapely.get_coordinates(whole)
            box = ((streams > line.min(axis=0) - 0.01) & (streams < line.max(axis=0) + 0.01)).all(axis=1)
            way = flows_down(line, streams[box], segment[box], ground)
            if not way:
                still_km += float(sample(line, np.zeros(len(line), int)).metres.sum()) / 1000
            # `flow` marks a river whose direction is known; without it the water is drawn still.
            # A lake's own water hides the way through it.
            rivers += [(part, {"name": name, "flow": True if way else None}) for part in outside(line[::-1] if way < 0 else line, lakes)]
    always = [line for props, line in osm if props["subtype"] == "river" and not props.get("intermittent")] + [r[0] for r in rivers]
    wet = inside_any(s.lnglat, lakes)
    beside = near(s.lnglat, np.array([shapely.linestrings(line) for line in always], dtype=object))
    show_piece = fit_piece & ~by_piece(vote(wet | beside, s.line), s, vertices)
    drawn = runs(show_piece, segment)
    drawn = [run for run, metres in zip(drawn, joined_length(drawn, streams)) if metres >= CRUMB_M * network.order[segment[run[0]]]]
    drawn_lines = np.array([shapely.linestrings(streams[a:b + 1]) for a, b in drawn], dtype=object)

    rest = [(p, line) for (p, line), yes in zip(osm, flows_all_year) if not yes and not (p["subtype"] == "river" and not p.get("intermittent"))]
    flat, line_of = flatten([line for _, line in rest])
    o = sample(flat, line_of)
    doubled = near(o.lnglat, drawn_lines)
    stay = runs(~by_piece(vote(doubled, o.line), o, len(flat)), line_of)

    # 4. The cross-check against OpenStreetMap, on what is drawn.
    o_in = shapely.contains_xy(area, *o.lnglat.T)
    major = np.array([p["subtype"] == "river" or (p["subtype"] == "stream" and bool(p.get("name"))) for p, _ in rest])[o.line]
    big = inside & kept & large
    agreement = {"within_m": NEAR_M,
                 "osm_named_near_a_drawn_stream": round(float(o.metres[o_in & major & doubled].sum() / o.metres[o_in & major].sum()), 4),
                 "drawn_10km2_near_osm": round(float(s.metres[big & by_osm].sum() / s.metres[big].sum()), 4)}
    print("against OpenStreetMap:", agreement)

    # 5. Files.
    out = os.path.join(OUT_DIR, "streams")
    tmp = os.path.join(WORK_DIR, "tiles")
    os.makedirs(out, exist_ok=True)
    os.makedirs(tmp, exist_ok=True)
    layers = {name: os.path.join(tmp, f"streams-{name}.geojsonl") for name in ("streams", "osm", "rivers", "names")}
    with open(layers["streams"], "wb") as f:
        for a, b in drawn:
            order = int(network.order[segment[a]])
            f.write(feature(rounded(streams[a:b + 1]), {"order": min(order, 5)}, order_minzoom(order)))
    with open(layers["osm"], "wb") as f:
        for a, b in stay:
            props = rest[line_of[a]][0]
            f.write(feature(flat[a:b + 1], {"subtype": props["subtype"], "intermittent": props.get("intermittent")}, {"river": 8, "canal": 10}.get(props["subtype"], 11)))
    with open(layers["rivers"], "wb") as f:
        for line, props in rivers:
            f.write(feature(line, props, 7))
    mostly = np.bincount(segment, weights=fit_piece) * 2 >= np.diff(network.start) - 1
    with open(layers["names"], "wb") as f:
        for coords, props, last in name_runs(network, mostly):
            # Only the lettering follows this line: every bend it keeps is one the name must be bent around.
            f.write(feature(shapely.get_coordinates(shapely.simplify(shapely.linestrings(coords), 8e-4)), {**props, "order": min(props["order"], 5)}, max(9, order_minzoom(network.order[last]))))
    tippecanoe(os.path.join(out, "streams.pmtiles"), layers)
    for name in ("network.bin.gz", "lookup.bin.gz"):
        with open(os.path.join(out, name), "wb") as f:
            f.write(files[name])
    moving = [np.round(shapely.get_coordinates(shapely.simplify(shapely.linestrings(line), 5e-5)), 5).tolist() for line, props in rivers if props["flow"]]
    with open(os.path.join(out, "rivers.json"), "wb") as f:
        f.write(orjson.dumps(moving))
    with open(os.path.join(out, "fit.bin.gz"), "wb") as f:
        f.write(gzip.compress(fit_piece.astype(np.uint8).tobytes(), 9, mtime=0))
    report = {"hydrology_generated_at": files["manifest"]["generated_at"], "known_destinations": f"{len(places)} of {len(places)}",
              "valley_floor": fit, "osm_agreement": agreement, "rivers_km": round(sum(float(sample(line, np.zeros(len(line), int)).metres.sum()) for line, _ in rivers) / 1000),
              "rivers_of_unknown_direction_km": round(still_km, 1),
              # For `npm run score`, which asks the page's own trace the same question.
              "places": [{"name": p["en"], "lng": p["lng"], "lat": p["lat"], "dest": codes[p["expected"]]} for p in places]}
    with open(os.path.join(out, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print({n: os.path.getsize(os.path.join(out, n)) for n in sorted(os.listdir(out))})


if __name__ == "__main__":
    sys.exit(main())
