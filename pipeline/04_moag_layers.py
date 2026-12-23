"""Forest reserves and drainage sub-basins from the Ministry of Agriculture's open GIS -> GeoJSONSeq.

    python pipeline/04_moag_layers.py     # -> data-work/sources/forest_reserves.geojsonl, sub_basins.geojsonl

Forest reserves are the areas declared under the Forest Ordinance (not the forests KKL manages).
Sub-basins are the ministry's drainage sub-catchments, each named after its stream.
Names are kept in Hebrew, as published; the map draws these layers without labels.

Licence: the ministry lists this GIS on data.gov.il under the site's open licence: copying, distributing and
showing the data is allowed with the source credited and no suggestion of endorsement.
"""
from __future__ import annotations

import os
import sys

import orjson

from arcgis import fetch_layer, layer_info, request_json
from config import MOAG_FOREST_RESERVES_PREFIX, MOAG_SERVICES_URL, MOAG_SUB_BASINS_SERVICE, SOURCES_DIR

# output property -> the service's field (matched without regard to case; a missing field is skipped)
FOREST_RESERVE_FIELDS = {"name": "Shmura_Nam", "number": "SHMURA_NO", "declared_as": "DecTypeName"}
SUB_BASIN_FIELDS = {"stream": "StreamName", "basin": "MainBasin", "authority": "DrainageAuthority", "area_km2": "area_kmr"}


def find_service(prefix: str) -> str:
    """Name of the newest feature service whose name starts with `prefix` (dated names sort by suffix)."""
    services = request_json(MOAG_SERVICES_URL, {}).get("services") or []
    names = sorted(s["name"] for s in services if s.get("type") == "FeatureServer" and s["name"].startswith(prefix))
    if not names:
        sys.exit(f"no service named {prefix}* at {MOAG_SERVICES_URL}")
    # "Forest_Reserves_October_2025": prefer the latest year, then the longest (most specific) name.
    return max(names, key=lambda n: (n[-4:] if n[-4:].isdigit() else "", len(n)))


def export(service: str, fields: dict[str, str], out_name: str) -> int:
    layer_url = f"{MOAG_SERVICES_URL}/{service}/FeatureServer/0"
    by_lower = {f["name"].lower(): f["name"] for f in layer_info(layer_url).get("fields") or []}
    present = {out: by_lower[src.lower()] for out, src in fields.items() if src.lower() in by_lower}
    skipped = sorted(set(fields) - set(present))
    if skipped:
        print(f"  {service}: no field for {skipped}; left out")
    out_path = os.path.join(SOURCES_DIR, out_name)
    n = 0
    with open(out_path + ".part", "wb") as out:
        for feature in fetch_layer(layer_url, out_fields=list(present.values())):
            props = {k: v for k, src in present.items() if (v := feature["properties"].get(src)) not in (None, "", " ")}
            out.write(orjson.dumps({"type": "Feature", "properties": props, "geometry": feature["geometry"]}) + b"\n")
            n += 1
    if n == 0:
        sys.exit(f"{service} returned no features")
    os.replace(out_path + ".part", out_path)
    print(f"{service}: {n:,} features -> {out_path}")
    return n


def main() -> None:
    os.makedirs(SOURCES_DIR, exist_ok=True)
    export(find_service(MOAG_FOREST_RESERVES_PREFIX), FOREST_RESERVE_FIELDS, "forest_reserves.geojsonl")
    export(MOAG_SUB_BASINS_SERVICE, SUB_BASIN_FIELDS, "sub_basins.geojsonl")


if __name__ == "__main__":
    main()
