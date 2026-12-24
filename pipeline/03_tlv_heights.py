"""Tel Aviv-Yafo's measured building heights (municipal buildings layer 513) -> GeoJSONSeq.

The layer carries the roof elevation (`max_height`) and the elevation of the bottom of the structure
(`min_height`), both in metres above sea level. Height above its own base is `max_height - min_height`,
which equals the layer's 2019 photogrammetric height field on every record that has all three. The 2009
height field is stale (towers built since read as low buildings) and the floors field is unreliable, so
neither is used.

    python pipeline/03_tlv_heights.py            # -> data-work/sources/tlv_buildings.geojsonl

Each output feature: the municipal footprint (EPSG:4326) with
    height      max_height - min_height, metres
    roof_elev   max_height, metres above sea level
    base_elev   min_height, metres above sea level. Not always ground: a few records are roof structures.

Terms: the municipality's open-data FAQ allows sharing and adapting with credit; it names no licence and
does not mention this map server. Publishing anything derived from this layer is the repository owner's call.
"""
from __future__ import annotations

import os
import sys

import orjson

from arcgis import fetch_layer, layer_info, resolve_fields
from config import SOURCES_DIR, TLV_BUILDINGS_URL, TLV_HEIGHT_RANGE_M


def to_feature(feature: dict, names: dict[str, str]) -> dict | None:
    """Keep a record only if both elevations exist and their difference is a plausible building height."""
    props = feature["properties"]
    roof, base = props.get(names["max_height"]), props.get(names["min_height"])
    if roof is None or base is None:
        return None
    height = float(roof) - float(base)
    lo, hi = TLV_HEIGHT_RANGE_M
    if not lo <= height <= hi:
        return None
    return {
        "type": "Feature",
        "properties": {"oid": props.get("_oid"), "height": round(height, 2),
                       "roof_elev": round(float(roof), 2), "base_elev": round(float(base), 2)},
        "geometry": feature["geometry"],
    }


def main() -> None:
    os.makedirs(SOURCES_DIR, exist_ok=True)
    out_path = os.path.join(SOURCES_DIR, "tlv_buildings.geojsonl")
    names = resolve_fields(layer_info(TLV_BUILDINGS_URL), ["max_height", "min_height"])
    read = kept = no_elevation = 0
    with open(out_path + ".part", "wb") as out:
        for feature in fetch_layer(TLV_BUILDINGS_URL, out_fields=list(names.values())):
            read += 1
            slim = to_feature(feature, names)
            if slim is not None:
                out.write(orjson.dumps(slim) + b"\n")
                kept += 1
            elif feature["properties"].get(names["max_height"]) is None or feature["properties"].get(names["min_height"]) is None:
                no_elevation += 1
            if read % 5000 == 0:
                print(f"  {read:,} read, {kept:,} kept", flush=True)
    if kept == 0:
        sys.exit("no record carried both elevations; check the field names against the layer")
    os.replace(out_path + ".part", out_path)
    lo, hi = TLV_HEIGHT_RANGE_M
    print(f"Tel Aviv layer 513: {read:,} records, {kept:,} with a measured height -> {out_path}")
    print(f"  left out: {no_elevation:,} with no roof or base elevation, "
          f"{read - kept - no_elevation:,} with a height outside {lo:g} to {hi:g} m")


if __name__ == "__main__":
    main()
