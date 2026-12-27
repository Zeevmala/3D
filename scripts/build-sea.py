"""Build public/sea-beyond.json: the Mediterranean outside the box the water tiles cover.

The water tiles stop at 29.5 E and 35.8 N, but a wide window tilted to the horizon sees further, and there the relief
would paint the sea as land at 0 m. This coarse polygon fills the gap at the zooms where it can be seen. It is a
stopgap: once the pipeline cuts the ocean wider than MAX_BOUNDS (src/config.ts), delete the file and its layer.

    pip install pyarrow shapely
    python scripts/build-sea.py

Source: Overture Maps base theme, water, subtype ocean (OpenStreetMap coastlines, ODbL), from the pinned release.
"""
from __future__ import annotations

import json
import os
import sys

import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import shapely

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
from config import OVERTURE_BUCKET, OVERTURE_RELEASE, WIDE_BBOX  # noqa: E402

OUT_PATH = os.path.join(ROOT, "public", "sea-beyond.json")
REACH = (22.0, 30.5, 36.6, 37.0)
SIMPLIFY_DEG = 0.08  # about 8 km, a pixel or two at the zooms it is seen
MIN_AREA_DEG2 = 0.12  # smaller islands and inlets are left out


def main() -> None:
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"), tls_ca_file_path=os.environ.get("SSL_CERT_FILE"))
    west, south, east, north = REACH
    table = ds.dataset(f"{OVERTURE_BUCKET}/release/{OVERTURE_RELEASE}/theme=base/type=water/", filesystem=s3, format="parquet").to_table(
        columns=["geometry"],
        filter=(pc.field("bbox", "xmin") < east) & (pc.field("bbox", "xmax") > west) & (pc.field("bbox", "ymin") < north)
        & (pc.field("bbox", "ymax") > south) & (pc.field("subtype") == "ocean"),
    )
    sea = shapely.union_all([shapely.make_valid(shapely.from_wkb(w)) for w in table["geometry"].to_pylist()])
    sea = sea.intersection(shapely.box(*REACH)).difference(shapely.box(*WIDE_BBOX)).simplify(SIMPLIFY_DEG)
    polygons = []
    for part in getattr(sea, "geoms", [sea]):
        if part.geom_type == "Polygon" and part.area > MIN_AREA_DEG2:
            rings = [part.exterior, *(r for r in part.interiors if shapely.Polygon(r).area > MIN_AREA_DEG2)]
            polygons.append([[[round(x, 2), round(y, 2)] for x, y in ring.coords] for ring in rings])
    feature = {"type": "Feature", "properties": {"class": "ocean"}, "geometry": {"type": "MultiPolygon", "coordinates": polygons}}
    with open(OUT_PATH, "w", encoding="utf-8") as out:
        json.dump(feature, out, separators=(",", ":"))
    print(f"{OUT_PATH}: {len(polygons)} polygons, {os.path.getsize(OUT_PATH)} bytes")


if __name__ == "__main__":
    main()
