"""Extract the Israel bounding box from Overture GeoParquet on S3 into slim GeoJSONSeq files.

Only the attributes the map uses are kept. `name` is the English name and nothing else; places also carry
`name_he`, so that both languages read the same places in the same ranking.

    python pipeline/01_overture_extract.py

With OVERTURE_ARCHIVE set to a folder of <theme>-<type>.parquet files, those are read instead of S3: a cut of the
pinned release, saved before Overture removes it.
"""
from __future__ import annotations

import os
import re
import sys
import time

import orjson
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import shapely

from config import BBOX, CONTEXT_BBOX, WIDE_BBOX, OVERTURE_BUCKET, OVERTURE_DIR, OVERTURE_RELEASE


def s3() -> fs.S3FileSystem:
    kw = dict(anonymous=True, region="us-west-2")
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        kw["proxy_options"] = proxy
    ca = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if ca:
        kw["tls_ca_file_path"] = ca
    return fs.S3FileSystem(**kw)


def open_type(theme: str, typ: str) -> ds.Dataset:
    archive = os.environ.get("OVERTURE_ARCHIVE")
    if archive:
        return ds.dataset(os.path.join(archive, f"{theme}-{typ}.parquet"), format="parquet")
    return ds.dataset(f"{OVERTURE_BUCKET}/release/{OVERTURE_RELEASE}/theme={theme}/type={typ}/", filesystem=s3(), format="parquet")


def first_name(name: str | None) -> str | None:
    """OpenStreetMap writes two spellings as "Ma'ale Hever;Maale Hever"; a label shows the first."""
    return next((part.strip() for part in (name or "").split(";") if part.strip()), None)


def tagged_name(names: dict | None, lang: str) -> str | None:
    """Overture `names`: {primary, common: [(lang, value)...], rules}. The common name in one language, if any."""
    common = (names or {}).get("common") or []
    return first_name(dict(common.items() if isinstance(common, dict) else common).get(lang))


def hebrew_name(names: dict | None) -> str | None:
    """The name tagged Hebrew, else the primary name when it is written in Hebrew letters."""
    primary = first_name((names or {}).get("primary"))
    return tagged_name(names, "he") or (primary if primary and re.search("[\u05d0-\u05ea]", primary) else None)


def english_name(names: dict | None) -> str | None:
    """The name tagged English, else a primary name that is already plain Latin script (common for brands and for
    places mapped in English)."""
    primary = first_name((names or {}).get("primary"))
    return tagged_name(names, "en") or (primary if primary and primary.isascii() else None)


def clean(props: dict) -> dict:
    return {k: v for k, v in props.items() if v is not None}


def extract(theme: str, typ: str, columns: list[str], to_props, out_name: str, row_filter=None, box=BBOX,
            geom_types: frozenset[str] | None = None) -> int:
    """Write one Overture type to GeoJSONSeq. `geom_types` keeps only those shapely geometry types."""
    W, S, E, N = box
    dataset = open_type(theme, typ)
    # Row-group statistics on the bbox struct let Parquet skip almost every file and row group.
    flt = (
        (pc.field("bbox", "xmin") <= E) & (pc.field("bbox", "xmax") >= W)
        & (pc.field("bbox", "ymin") <= N) & (pc.field("bbox", "ymax") >= S)
    )
    if row_filter is not None:
        flt = flt & row_filter
    out_path = os.path.join(OVERTURE_DIR, out_name)
    n, t0 = 0, time.time()
    with open(out_path, "wb") as out:
        for batch in dataset.to_batches(columns=columns + ["geometry"], filter=flt, batch_size=50_000):
            rows = batch.to_pylist()
            geoms = shapely.from_wkb([r["geometry"] for r in rows])
            geojson = shapely.to_geojson(geoms)
            for row, geom, gj in zip(rows, geoms, geojson):
                if geom_types is not None and geom.geom_type not in geom_types:
                    continue
                props = to_props(row)
                if props is None:
                    continue
                minzoom = props.pop("_minzoom", None)
                extra = b',"tippecanoe":{"minzoom":%d}' % minzoom if minzoom is not None else b""
                out.write(b'{"type":"Feature"' + extra + b',"properties":' + orjson.dumps(clean(props)) + b',"geometry":' + gj.encode() + b"}\n")
                n += 1
    print(f"{theme}/{typ}: {n:,} features -> {out_name} ({time.time() - t0:.0f}s)", flush=True)
    return n


def height_source(row: dict) -> str | None:
    """Which dataset the height/floor value came from (OSM in practice), from Overture's per-property sources."""
    for src in row.get("sources") or []:
        prop = src.get("property") or ""
        if "height" in prop or "num_floors" in prop:
            return src.get("dataset")
    if row.get("height") is not None or row.get("num_floors") is not None:
        return (row.get("sources") or [{}])[0].get("dataset")
    return None


def building_props(row: dict) -> dict | None:
    if row.get("is_underground"):
        return None
    return {
        "height": row.get("height"),
        "num_floors": row.get("num_floors"),
        "min_height": row.get("min_height"),
        "has_parts": True if row.get("has_parts") else None,
        "class": row.get("class"),
        "name": english_name(row.get("names")),
        "height_source": height_source(row),
        "footprint_source": (row.get("sources") or [{}])[0].get("dataset"),
    }


def part_props(row: dict) -> dict | None:
    if row.get("is_underground"):
        return None
    return {
        "height": row.get("height"),
        "num_floors": row.get("num_floors"),
        "min_height": row.get("min_height"),
        "name": english_name(row.get("names")),
        "height_source": height_source(row),
    }


def water_props(row: dict) -> dict | None:
    if row.get("is_intermittent"):
        return None  # dry wadis are not water most of the year
    if row.get("class") in ("swimming_pool", "wastewater", "sewage", "reflecting_pool"):
        return None
    return {"subtype": row.get("subtype"), "class": row.get("class"), "name": english_name(row.get("names"))}


WATERWAY_MINZOOM = {"river": 8, "canal": 10, "stream": 11}


def waterway_props(row: dict) -> dict | None:
    """Centre-lines of rivers, streams and canals. Dry wadis are kept and flagged: on this map they are the drainage."""
    if row.get("subtype") not in WATERWAY_MINZOOM:
        return None
    return {
        "subtype": row["subtype"],
        "intermittent": True if row.get("is_intermittent") else None,
        "name": english_name(row.get("names")),
        "_minzoom": WATERWAY_MINZOOM[row["subtype"]],
    }


ROAD_CLASSES = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential",
    "unclassified", "living_street", "service", "pedestrian",
}


def segment_props(row: dict) -> dict | None:
    if row.get("subtype") == "rail":
        return {"kind": "rail", "class": row.get("class"), "_minzoom": 9}
    if row.get("subtype") == "road" and row.get("class") == "cycleway":
        # Dedicated cycle tracks (OSM highway=cycleway). Lanes painted on a road are not a class of their own.
        return {"kind": "cycle", "class": "cycleway", "_minzoom": 11}
    if row.get("subtype") == "road" and row.get("class") in ROAD_CLASSES:
        return {"kind": "road", "class": row["class"], "_minzoom": ROAD_MINZOOM.get(row["class"], 13)}
    return None


ROAD_MINZOOM = {"motorway": 6, "trunk": 6, "primary": 8, "secondary": 9, "tertiary": 11}
PLACE_MINZOOM = {"city": 5, "town": 8, "village": 10}

PLACE_SUBTYPES = {"locality", "neighborhood", "macrohood"}


def place_props(row: dict) -> dict | None:
    name, name_he = english_name(row.get("names")), hebrew_name(row.get("names"))
    if row.get("subtype") not in PLACE_SUBTYPES or not (name or name_he):
        return None
    lon, lat = row["bbox"]["xmin"], row["bbox"]["ymin"]
    inside = BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]
    if not inside and row.get("class") != "city":
        return None  # the wide surround only needs its cities for orientation
    prominence = ((row.get("cartography") or {}).get("prominence")) or 0
    return {
        "name": name,
        "name_he": name_he,
        "subtype": row["subtype"],
        "class": row.get("class"),
        "population": row.get("population"),
        "prominence": prominence,
        "country": row.get("country"),
        "_minzoom": PLACE_MINZOOM.get(row.get("class"), 11) if row["subtype"] == "locality" else 12,
    }


def main() -> None:
    os.makedirs(OVERTURE_DIR, exist_ok=True)
    only = set(sys.argv[1:])
    jobs = [
        ("divisions", "division", ["names", "subtype", "class", "population", "cartography", "country", "bbox"], place_props, "places.geojsonl", None),
        ("base", "water", ["names", "subtype", "class", "is_intermittent"], water_props, "water.geojsonl", None),
        ("base", "water", ["names", "subtype", "class", "is_intermittent"], waterway_props, "waterways.geojsonl", None),
        ("base", "land_cover", ["subtype"], lambda r: {"subtype": r.get("subtype")}, "land_cover.geojsonl", None),
        ("transportation", "segment", ["names", "subtype", "class"], segment_props, "segments.geojsonl",
         pc.field("subtype").isin(["road", "rail"])),
        ("buildings", "building_part", ["names", "height", "num_floors", "min_height", "is_underground", "sources"],
         part_props, "building_parts.geojsonl", None),
        ("buildings", "building", ["names", "height", "num_floors", "min_height", "is_underground", "has_parts", "class", "sources"],
         building_props, "buildings.geojsonl", None),
    ]
    for theme, typ, cols, fn, out, flt in jobs:
        name = out.removesuffix(".geojsonl")
        if only and typ not in only and name not in only:
            continue
        if name == "waterways":
            # Lines only, and only inside the detailed box: the wide surround needs no wadis.
            extract(theme, typ, cols, fn, out, flt, CONTEXT_BBOX, frozenset({"LineString", "MultiLineString"}))
        else:
            extract(theme, typ, cols, fn, out, flt, WIDE_BBOX if typ in ("water", "land_cover", "division") else BBOX)


if __name__ == "__main__":
    main()
