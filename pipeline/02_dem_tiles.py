"""Build Terrarium terrain tiles (z/x/y WebP) from the Survey of Israel contour-derived 10 m DEM.

Source: `israel-dem-10m-itm.tif` from omap.org.il (EPSG:2039, Float32, NaN over sea, lakes and
outside the survey area), itself a TIN interpolation of the Survey of Israel 5 m contour layer.

Composition, per output cell:
  1. Survey DEM where it has a value.
  2. Kinneret and Dead Sea (NaN in the survey DEM): a flat surface at the lowest surveyed shore
     elevation, so the lake meets today's shoreline instead of the year-2000 SRTM level.
  3. Elsewhere (neighbouring countries, open sea): SRTM from AWS Terrain Tiles, with open-sea
     bathymetry flattened to 0 m.
  4. Where the survey's own edge meets that fill, the survey gives way to SRTM over a strip inside the
     edge, as wide as the two disagree there (blend_weight). Its triangles run on past the last contour,
     so its outermost cells can be far off: 286 m at Mount Hermon, where SRTM has the true valley.

One block of the survey, the Golan east of 35.69E, was found displaced (GOLAN_*). It is put back in place first,
but only when the file at hand still shows the fault: the build measures it against SRTM either way.

Vertical reference: the survey DEM is taken as Israeli national orthometric heights (omap says only
"metres above sea level"); SRTM is on the EGM96 geoid. Neither is converted, so the composite mixes
the two; the README's "Known limits" gives the size of the step where they meet.

Zoom 10-12 covers CONTEXT_BBOX; zoom 5-8 covers the wider WIDE_BBOX from SRTM. Outside the context
box the renderer therefore falls back to the z8 parent tile when it asks for a deeper one.

    python pipeline/02_dem_tiles.py /path/to/israel-dem-10m-itm.tif
"""
from __future__ import annotations

import io
import json
import math
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds

from config import CONTEXT_BBOX, OUT_DIR, WIDE_BBOX, WIDE_MAX_ZOOM, WORK_DIR

TILE = 512
MAX_ZOOM = 12  # 512 px tiles at z12 are ~16 m/px at this latitude
MIN_ZOOM = 5
# Metres. 1 m is well below the accuracy of a DEM interpolated from 5 m contours, and it roughly
# halves the lossless WebP size against 0.25 m (sample of z12 tiles: 49->22, 128->61, 156->76 KB).
# Hillshade from the 1 m surface differs by ~1/255 on average, ~5/255 at the 99th percentile.
QUANT = 1.0
SRTM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
# SRTM is a radar surface model: at the coast it carries isolated artefacts (about 105 m at Tel Aviv
# port, 46 m near Palmachim) that land in the survey DEM's NaN gaps. Despike only at MAX_ZOOM
# (~38 m/px native), where real relief never departs this far from a 5x5 median; at low zooms it does.
DESPIKE_WINDOW = 5
DESPIKE_THRESHOLD_M = 20.0
DESPIKE_PASSES = 2
# Width of the strip where the survey hands over to SRTM: this many cells per metre of disagreement at the edge, so
# the blend itself adds no more than a gentle slope, between these limits (cells of ~16 m on the ground at MAX_ZOOM).
BLEND_CELLS_PER_M = 0.5
BLEND_CELLS = (4, 8, 16, 32, 64, 96)
EDGE_WINDOW = 9  # an edge cell takes the largest disagreement in this window, cells
PAD = BLEND_CELLS[-1] + EDGE_WINDOW  # what a tile must see of its neighbours to blend the same way they do
# The survey east of this meridian (Hermon to the Yarmouk), and north of this parallel, lies west and south of its true place in the file of 2026.
# Found on 2026-12-29: the best fit to SRTM is 143-147 m W and 69-79 m S in three areas, 35 OpenStreetMap summits say
# 131 and 65, and the survey west of the line, good to a cell, reads 11 m W and 3 m S on the same scale. The move below
# is the difference between the two sides, good to about 10 m, less than one cell.
GOLAN_WEST_LON = 35.69
GOLAN_SOUTH_LAT = 33.28
GOLAN_BOX = (35.60, 32.60, 36.00, 33.40)
GOLAN_MOVE_M = (134.0, 73.0)  # east, north
# Two sheets meet along these lines inside the block without matching (ITM easting and northing, before the move).
# A cut this wide on either side lets compose() heal them.
GOLAN_JOINS = {"easting": 266630.0, "northing": 798790.0}
GOLAN_CUT_M = 15.0
R = 6378137.0
# Written to tilejson.json. Metadata only: the tiles themselves carry no datum tag.
VERTICAL_REFERENCE = (
    f"Elevation in metres, rounded to {QUANT:g} m. Two vertical references, not converted to a common one: "
    "inside the survey area, Survey of Israel contour heights, taken as Israeli national orthometric heights "
    "(the source DEM says only 'metres above sea level'); elsewhere, SRTM on the EGM96 geoid."
)

# name: (west, south, east, north, SRTM threshold below which a NaN survey cell is lake surface)
LAKES = {
    "kinneret": (35.50, 32.69, 35.67, 32.92, -205.0),
    "dead_sea": (35.33, 31.03, 35.62, 31.80, -405.0),
}


def tile_range(z: int) -> tuple[range, range]:
    # Full detail inside the context box; the wide surround exists only at low zooms.
    w, s, e, n = WIDE_BBOX if z <= WIDE_MAX_ZOOM else CONTEXT_BBOX
    k = 2**z
    def tx(lon: float) -> int: return int((lon + 180) / 360 * k)
    def ty(lat: float) -> int: return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k)
    return range(tx(w), tx(e) + 1), range(ty(n), ty(s) + 1)


def merc_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    k, c = 2**z, 2 * math.pi * R
    return (x / k * c - c / 2, c / 2 - (y + 1) / k * c, (x + 1) / k * c - c / 2, c / 2 - y / k * c)


def lonlat_grids(z: int, x: int, y: int, pad: int = 0) -> tuple[np.ndarray, np.ndarray]:
    k = 2**z
    cell = (np.arange(-pad, TILE + pad) + 0.5) / TILE
    lon = (x + cell) / k * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + cell) / k))))
    return np.meshgrid(lon, lat)


def despike(elev: np.ndarray, window: int = DESPIKE_WINDOW, threshold: float = DESPIKE_THRESHOLD_M,
            passes: int = DESPIKE_PASSES) -> np.ndarray:
    """Replace cells that differ from their window x window median by more than `threshold` metres
    with that median. Repeated `passes` times so a spike two or three cells wide is also removed."""
    r = window // 2
    out = elev.astype(np.float32, copy=True)
    for _ in range(passes):
        med = np.median(sliding_window_view(np.pad(out, r, mode="edge"), (window, window)), axis=(2, 3))
        out = np.where(np.abs(out - med) > threshold, med, out).astype(np.float32)
    return out


def srtm_cells(z: int, x: int, y: int) -> np.ndarray:
    """One AWS Terrarium tile (256 px) decoded to metres."""
    cache = os.path.join(WORK_DIR, "srtm", f"{z}_{x}_{y}.png")
    if not os.path.exists(cache):
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with urllib.request.urlopen(SRTM_URL.format(z=z, x=x, y=y), timeout=60) as r:
            data = r.read()
        with open(f"{cache}.part", "wb") as f:
            f.write(data)
        os.replace(f"{cache}.part", cache)
    rgb = np.asarray(Image.open(cache).convert("RGB"), dtype=np.float32)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def fetch_srtm(z: int, x: int, y: int, pad: int = 0) -> np.ndarray:
    """SRTM for a tile and `pad` cells around it: despiked at MAX_ZOOM and enlarged to TILE px.

    Both steps look past the tile's edge. Enlarged on its own, a tile is flat over its outermost half cell and the
    whole slope to the next one falls on the line between them: up to 47 m on Mount Hermon."""
    n = 256
    margin = pad // 2 + DESPIKE_WINDOW * DESPIKE_PASSES
    around = np.vstack([np.hstack([srtm_cells(z, x + dx, y + dy) for dx in (-1, 0, 1)]) for dy in (-1, 0, 1)])
    elev = around[n - margin:2 * n + margin, n - margin:2 * n + margin]
    if z >= MAX_ZOOM:
        elev = despike(elev)
    size = elev.shape[0] * TILE // n
    cut = margin * TILE // n - pad
    return np.asarray(Image.fromarray(elev).resize((size, size), Image.BILINEAR))[cut:size - cut, cut:size - cut]


def flatten_sea(srtm: np.ndarray, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Open-sea bathymetry -> 0 m. Elevation alone cannot separate sea floor from the Jordan Rift,
    which is legitimately below sea level, so the rift is boxed out geographically: within the
    wide box, land below 0 m lies only between 35.25E and 36.0E, south of 33.35N and north of 30.4N,
    and in the Arava, whose floor below 0 m reaches west to about 35.1E south of 31N."""
    rift = (lon >= 35.25) & (lon <= 36.0) & (lat <= 33.35) & (lat >= 30.4)
    arava = (lon >= 35.0) & (lon < 35.25) & (lat <= 31.0) & (lat >= 30.4)
    return np.where((srtm < 0) & ~rift & ~arava, 0.0, srtm)


def spread(a: np.ndarray, r: int) -> np.ndarray:
    """The largest value within `r` cells along both axes (a square window)."""
    for axis in (0, 1):
        pad = [(r, r) if i == axis else (0, 0) for i in (0, 1)]
        a = sliding_window_view(np.pad(a, pad), 2 * r + 1, axis=axis).max(axis=-1)
    return a


def distance_to(mask: np.ndarray, limit: int) -> np.ndarray:
    """Distance in cells to the nearest True cell, exact up to `limit` and at least `limit` beyond it."""
    n = mask.shape[1]
    index = np.arange(n)
    left = np.maximum.accumulate(np.where(mask, index, -n), axis=1)
    right = np.minimum.accumulate(np.where(mask, index, 2 * n)[:, ::-1], axis=1)[:, ::-1]
    along = np.minimum(np.minimum(index - left, right - index), limit).astype(np.float32) ** 2
    best = np.pad(along, ((limit, limit), (0, 0)), constant_values=limit**2)
    out = along
    for d in range(-limit, limit + 1):
        out = np.minimum(out, best[limit + d:limit + d + mask.shape[0]] + d * d)
    return np.sqrt(out)


def blend_weight(survey: np.ndarray, fill: np.ndarray, open_edge: np.ndarray) -> np.ndarray:
    """How much of `fill` each survey cell takes: 1 beside an `open_edge` cell, falling smoothly to 0 inwards.

    `open_edge` marks the empty cells the survey should run into without a step (land from SRTM; not a lake or the
    sea, whose shores are real). The further apart the two are at an edge cell, the further in its strip reaches.
    A cell near several edge cells follows the one that claims it most, so the weight has no jumps of its own."""
    known = ~np.isnan(survey)
    weight = np.zeros(survey.shape, dtype=np.float32)
    edge = known & spread(open_edge, 1)
    if not edge.any():
        return weight
    apart = np.where(edge, np.abs(np.nan_to_num(survey) - fill), 0)
    reach = spread(apart, EDGE_WINDOW // 2) * BLEND_CELLS_PER_M
    step = np.clip(np.searchsorted(BLEND_CELLS, reach), 0, len(BLEND_CELLS) - 1)
    for i, cells in enumerate(BLEND_CELLS):
        at = edge & (step == i)
        if at.any():
            t = 1 - distance_to(at, cells) / cells
            weight = np.maximum(weight, t)
    weight = np.clip(weight, 0, 1)
    return np.where(known, weight * weight * (3 - 2 * weight), 0).astype(np.float32)


def lake_levels(src: rasterio.DatasetReader) -> dict[str, float]:
    levels = {}
    for name, (w, s, e, n, _) in LAKES.items():
        l, b, r, t = transform_bounds("EPSG:4326", src.crs, w, s, e, n)
        win = rasterio.windows.from_bounds(l, b, r, t, src.transform)
        a = src.read(1, window=win)
        levels[name] = float(np.nanpercentile(a, 0.5))
        print(f"{name}: surface set to {levels[name]:.1f} m")
    return levels


def golan_block(src: rasterio.DatasetReader) -> tuple[np.ndarray, rasterio.Affine]:
    """The survey's cells in GOLAN_BOX and where the file says they are."""
    window = rasterio.windows.from_bounds(*transform_bounds("EPSG:4326", src.crs, *GOLAN_BOX), src.transform)
    window = window.round_offsets().round_lengths()
    cells, transform = src.read(1, window=window, boundless=True, fill_value=np.nan), src.window_transform(window)
    easting = transform.c + transform.a * (np.arange(cells.shape[1]) + 0.5)
    northing = transform.f + transform.e * (np.arange(cells.shape[0]) + 0.5)
    cells[:, np.abs(easting - GOLAN_JOINS["easting"]) < GOLAN_CUT_M] = np.nan
    cells[np.abs(northing - GOLAN_JOINS["northing"]) < GOLAN_CUT_M] = np.nan
    return cells, transform


def in_golan(lon: np.ndarray, lat: np.ndarray, margin: float) -> np.ndarray:
    """Inside the displaced block by more than `margin` degrees (outside it by less than that, when negative)."""
    return (lon > GOLAN_WEST_LON + margin) | ((lat > GOLAN_SOUTH_LAT + margin) & (lon > GOLAN_BOX[0]))


def warp_survey(src, z: int, x: int, y: int, pad: int = 0, golan=None) -> np.ndarray:
    """The survey on a tile's cells. `golan` is a (cells, transform) block to put back in place, or None."""
    n = TILE + 2 * pad
    left, bottom, right, top = merc_bounds(z, x, y)
    m = pad * (right - left) / TILE
    grid = dict(dst_transform=from_bounds(left - m, bottom - m, right + m, top + m, n, n), dst_crs="EPSG:3857",
                src_nodata=np.nan, dst_nodata=np.nan, resampling=Resampling.bilinear)
    survey = np.full((n, n), np.nan, dtype=np.float32)
    reproject(rasterio.band(src, 1), survey, **grid)
    lon, lat = lonlat_grids(z, x, y, pad)
    if golan is None or not (in_golan(lon, lat, 0) & (lat > GOLAN_BOX[1]) & (lat < GOLAN_BOX[3])).any():
        return survey
    cells, transform = golan
    east, north = GOLAN_MOVE_M
    moved = np.full((n, n), np.nan, dtype=np.float32)
    reproject(cells, moved, src_transform=rasterio.Affine.translation(east, north) @ transform, src_crs=src.crs, **grid)
    old_lon = lon - np.degrees(east / (R * np.cos(np.radians(lat))))
    old_lat = lat - np.degrees(north / R)
    cell = 360 / 2**z / TILE
    # The strip the block leaves behind it stays empty; compose() fills it like any other gap.
    return np.where(in_golan(lon, lat, -cell), np.where(in_golan(old_lon, old_lat, cell), moved, np.nan), survey)


def mismatch(survey: np.ndarray, srtm: np.ndarray) -> np.ndarray:
    """How far survey and SRTM are apart on slopes, where a sideways shift shows. A constant offset is not counted."""
    slope = np.hypot(*np.gradient(srtm))
    apart = (survey - srtm)[(slope > 2) & ~np.isnan(survey)]
    return np.abs(apart - np.median(apart)) if apart.size else apart


def golan_is_displaced(as_is: np.ndarray, moved: np.ndarray) -> bool:
    """True when the move halves the typical mismatch, False when the block is already in place.

    Anything in between means the file has changed in a way this step does not know: stop and look."""
    before, after = float(np.median(as_is)), float(np.median(moved))
    print(f"Golan block against SRTM: {before:.1f} m as it is, {after:.1f} m moved by {GOLAN_MOVE_M} m")
    if after < 0.5 * before:
        return True
    if before < 0.5 * after:
        return False
    raise SystemExit("the Golan block fits SRTM neither as it is nor moved: check the DEM before building")


def find_golan(src) -> tuple[np.ndarray, rasterio.Affine] | None:
    block = golan_block(src)
    k = 2**MAX_ZOOM
    sample = [(int((lon + 180) / 360 * k), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k))
              for lon, lat in ((35.76, 33.28), (35.75, 33.24), (35.75, 32.90), (35.73, 32.80), (35.76, 32.95))]
    as_is, moved = [], []
    for x, y in sorted(set(sample)):
        srtm = fetch_srtm(MAX_ZOOM, x, y)
        east = lonlat_grids(MAX_ZOOM, x, y)[0] > GOLAN_WEST_LON + 0.003
        for out, golan in ((as_is, None), (moved, block)):
            out.append(mismatch(np.where(east, warp_survey(src, MAX_ZOOM, x, y, 0, golan), np.nan), srtm))
    return block if golan_is_displaced(np.concatenate(as_is), np.concatenate(moved)) else None


def compose(survey: np.ndarray, srtm: np.ndarray, lon: np.ndarray, lat: np.ndarray, levels: dict[str, float]) -> np.ndarray:
    """Survey, lakes and SRTM as one surface with no step where the survey ends on land."""
    missing = np.isnan(survey)
    fill = flatten_sea(srtm, lon, lat)
    open_edge = missing & (fill != 0)
    lakes = np.zeros(survey.shape, dtype=bool)
    for name, (w, s, e, n, threshold) in LAKES.items():
        lake = missing & (lon >= w) & (lon <= e) & (lat >= s) & (lat <= n) & (srtm < threshold)
        fill = np.where(lake, levels[name], fill)
        lakes |= lake
    weight = blend_weight(survey, fill, open_edge & ~lakes)
    return np.where(missing, fill, np.nan_to_num(survey) * (1 - weight) + fill * weight).astype(np.float32)


def build_tile(src, levels, z: int, x: int, y: int, golan=None) -> np.ndarray:
    survey = warp_survey(src, z, x, y, PAD, golan)
    core = np.s_[PAD:-PAD, PAD:-PAD]
    if not np.isnan(survey).any():
        return survey[core]
    lon, lat = lonlat_grids(z, x, y, PAD)
    return compose(survey, fetch_srtm(z, x, y, PAD), lon, lat, levels)[core]


def encode(elev: np.ndarray) -> bytes:
    v = np.round(elev / QUANT) * QUANT + 32768.0
    rgb = np.empty((*elev.shape, 3), dtype=np.uint8)
    rgb[..., 0] = np.floor(v / 256)
    rgb[..., 1] = np.floor(v % 256)
    rgb[..., 2] = np.floor((v - np.floor(v)) * 256)
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, "WEBP", lossless=True, method=6)
    return buf.getvalue()


def main() -> None:
    src_path = sys.argv[1]
    os.makedirs(OUT_DIR, exist_ok=True)
    tiles: dict[tuple[int, int, int], np.ndarray] = {}
    xs, ys = tile_range(MAX_ZOOM)
    todo = [(MAX_ZOOM, x, y) for x in xs for y in ys]
    around = [(MAX_ZOOM, x, y) for x in range(xs[0] - 1, xs[-1] + 2) for y in range(ys[0] - 1, ys[-1] + 2)]
    print(f"z{MAX_ZOOM}: {len(todo)} tiles")
    with ThreadPoolExecutor(16) as pool:  # warm the SRTM cache in parallel; the warp below is serial
        list(pool.map(lambda t: fetch_srtm(*t), around))
    with rasterio.open(src_path) as src:
        levels = lake_levels(src)
        golan = find_golan(src)
        for i, (z, x, y) in enumerate(todo):
            tiles[(z, x, y)] = build_tile(src, levels, z, x, y, golan)
            if i % 200 == 0:
                print(f"  {i}/{len(todo)}", flush=True)

    # Lower zooms: 2x2 mean of the four children, so every level derives from the same surface.
    for z in range(MAX_ZOOM - 1, MIN_ZOOM - 1, -1):
        xs, ys = tile_range(z)
        for x in xs:
            for y in ys:
                mosaic = np.zeros((TILE * 2, TILE * 2), dtype=np.float32)
                for dx in (0, 1):
                    for dy in (0, 1):
                        child = tiles.get((z + 1, 2 * x + dx, 2 * y + dy))
                        if child is None:  # outside the built range: fall back to SRTM for that quadrant
                            child = fetch_srtm(z + 1, 2 * x + dx, 2 * y + dy)
                            lon, lat = lonlat_grids(z + 1, 2 * x + dx, 2 * y + dy)
                            child = flatten_sea(child, lon, lat)
                        mosaic[dy * TILE:(dy + 1) * TILE, dx * TILE:(dx + 1) * TILE] = child
                tiles[(z, x, y)] = mosaic.reshape(TILE, 2, TILE, 2).mean(axis=(1, 3))
        print(f"z{z}: {len(xs) * len(ys)} tiles")

    with ThreadPoolExecutor(4) as pool:
        keys = sorted(tiles)
        blobs = list(pool.map(lambda k: encode(tiles[k]), keys))
    # Plain z/x/y files rather than one PMTiles archive: the set is ~200 MB, over GitHub's
    # 100 MB per-file limit, and a static host serves small files just as well.
    out = os.path.join(OUT_DIR, "terrain")
    total = 0
    for (z, x, y), blob in zip(keys, blobs):
        path = os.path.join(out, str(z), str(x), f"{y}.webp")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(blob)
        total += len(blob)
    with open(os.path.join(out, "tilejson.json"), "w") as f:
        json.dump(
            {
                "tilejson": "3.0.0", "name": "Israel terrain", "encoding": "terrarium", "tileSize": TILE,
                "description": VERTICAL_REFERENCE,
                "minzoom": MIN_ZOOM, "maxzoom": MAX_ZOOM, "bounds": list(WIDE_BBOX), "tiles": ["{z}/{x}/{y}.webp"],
                "attribution": "Elevation: Survey of Israel contours (DEM by omap.org.il); SRTM via AWS Terrain Tiles outside the survey area",
            },
            f, indent=2,
        )
    print(f"wrote {out}: {total / 1e6:.1f} MB, {len(keys)} tiles")

if __name__ == "__main__":
    main()
