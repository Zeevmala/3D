"""Build Terrarium terrain tiles (z/x/y WebP) from the Survey of Israel contour-derived 10 m DEM.

Source: `israel-dem-10m-itm.tif` from omap.org.il (EPSG:2039, Float32, NaN over sea, lakes and
outside the survey area), itself a TIN interpolation of the Survey of Israel 5 m contour layer.

Composition, per output cell:
  1. Survey DEM where it has a value.
  2. Kinneret and Dead Sea (NaN in the survey DEM): a flat surface at the lowest surveyed shore
     elevation, so the lake meets today's shoreline instead of the year-2000 SRTM level.
  3. Elsewhere (neighbouring countries, open sea): SRTM from AWS Terrain Tiles, with open-sea
     bathymetry flattened to 0 m.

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


def lonlat_grids(z: int, x: int, y: int) -> tuple[np.ndarray, np.ndarray]:
    k = 2**z
    lon = (x + (np.arange(TILE) + 0.5) / TILE) / k * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + (np.arange(TILE) + 0.5) / TILE) / k))))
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


def fetch_srtm(z: int, x: int, y: int) -> np.ndarray:
    """AWS Terrarium tile (256 px) decoded to metres, despiked at MAX_ZOOM, and upsampled to TILE px."""
    cache = os.path.join(WORK_DIR, "srtm", f"{z}_{x}_{y}.png")
    if not os.path.exists(cache):
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with urllib.request.urlopen(SRTM_URL.format(z=z, x=x, y=y), timeout=60) as r:
            data = r.read()
        with open(cache, "wb") as f:
            f.write(data)
    rgb = np.asarray(Image.open(cache).convert("RGB"), dtype=np.float32)
    elev = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    if z >= MAX_ZOOM:
        elev = despike(elev)
    return np.asarray(Image.fromarray(elev).resize((TILE, TILE), Image.BILINEAR))


def flatten_sea(srtm: np.ndarray, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Open-sea bathymetry -> 0 m. Elevation alone cannot separate sea floor from the Jordan Rift,
    which is legitimately below sea level, so the rift is boxed out geographically: within the
    wide box, land below 0 m lies only between 35.25E and 36.0E, south of 33.35N and north of 30.4N."""
    rift = (lon >= 35.25) & (lon <= 36.0) & (lat <= 33.35) & (lat >= 30.4)
    return np.where((srtm < 0) & ~rift, 0.0, srtm)


def lake_levels(src: rasterio.DatasetReader) -> dict[str, float]:
    levels = {}
    for name, (w, s, e, n, _) in LAKES.items():
        l, b, r, t = transform_bounds("EPSG:4326", src.crs, w, s, e, n)
        win = rasterio.windows.from_bounds(l, b, r, t, src.transform)
        a = src.read(1, window=win)
        levels[name] = float(np.nanpercentile(a, 0.5))
        print(f"{name}: surface set to {levels[name]:.1f} m")
    return levels


def build_tile(src, levels, z: int, x: int, y: int) -> np.ndarray:
    survey = np.full((TILE, TILE), np.nan, dtype=np.float32)
    reproject(
        rasterio.band(src, 1), survey,
        dst_transform=from_bounds(*merc_bounds(z, x, y), TILE, TILE), dst_crs="EPSG:3857",
        src_nodata=np.nan, dst_nodata=np.nan, resampling=Resampling.bilinear,
    )
    missing = np.isnan(survey)
    if not missing.any():
        return survey
    srtm = fetch_srtm(z, x, y)
    lon, lat = lonlat_grids(z, x, y)
    fill = flatten_sea(srtm, lon, lat)
    for name, (w, s, e, n, threshold) in LAKES.items():
        lake = (lon >= w) & (lon <= e) & (lat >= s) & (lat <= n) & (srtm < threshold)
        fill = np.where(lake, levels[name], fill)
    return np.where(missing, fill, survey).astype(np.float32)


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
    print(f"z{MAX_ZOOM}: {len(todo)} tiles")
    with ThreadPoolExecutor(16) as pool:  # warm the SRTM cache in parallel; the warp below is serial
        list(pool.map(lambda t: fetch_srtm(*t), todo))
    with rasterio.open(src_path) as src:
        levels = lake_levels(src)
        for i, (z, x, y) in enumerate(todo):
            tiles[(z, x, y)] = build_tile(src, levels, z, x, y)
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
