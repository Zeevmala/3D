"""Build the place-name search index the map loads when the search box is first used.

The map's own labels are English-only (01_overture_extract.py), so the tiles cannot answer a Hebrew query.
This reads the same Overture divisions again, keeps the Hebrew and the English name of each place, and writes
one small JSON file into the app's `public/` folder. That file is committed: it deploys with the code that
reads it and needs nothing from the data branch.

    python pipeline/08_search_index.py

Output: public/search-index.json
    {"version": 1, "attribution": "...", "places": [[hebrew, english, lon, lat, kind], ...]}
    kind: 0 city, 1 town, 2 village, 3 smaller locality, 4 neighbourhood. Most prominent place first.
    Coordinates are WGS84 (EPSG:4326), rounded to 4 decimals (about 10 m), which is plenty for "fly to".
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import sys

from config import BBOX, OVERTURE_BUCKET, OVERTURE_RELEASE, WIDE_BBOX

OUT_PATH = os.path.join(os.path.dirname(__file__), "..", "public", "search-index.json")
PLACE_SUBTYPES = {"locality", "neighborhood", "macrohood"}
LOCALITY_KIND = {"city": 0, "town": 1, "village": 2}
HEBREW = re.compile(r"[\u05d0-\u05ea]")
# Marks that make no difference to how a name reads and would only make two spellings of one name: left-to-right
# and right-to-left marks, zero-width joiners, the byte-order mark.
INVISIBLE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]")


def tidy(name: str | None) -> str:
    return " ".join(INVISIBLE.sub("", name or "").split())


def common_names(names: dict | None) -> dict[str, str]:
    """Overture `names.common` as a dict; pyarrow hands a map column over as a list of (key, value) pairs."""
    common = (names or {}).get("common")
    if not common:
        return {}
    return dict(common.items() if isinstance(common, dict) else common)


def hebrew_name(names: dict | None) -> str:
    """The Hebrew name: the one tagged `he`, else the primary name when it is written in Hebrew letters."""
    tagged = tidy(common_names(names).get("he"))
    if tagged:
        return tagged
    primary = tidy((names or {}).get("primary"))
    return primary if HEBREW.search(primary) else ""


def english_name(names: dict | None) -> str:
    """Same rule as the map's labels: the name tagged `en`, else a primary name that is already plain Latin."""
    tagged = tidy(common_names(names).get("en"))
    if tagged:
        return tagged
    primary = tidy((names or {}).get("primary"))
    return primary if primary and primary.isascii() else ""


def entry(row: dict) -> tuple[tuple, list] | None:
    """One Overture division -> (sort key, [hebrew, english, lon, lat, kind]), or None when it is not searchable.

    `row` needs names, subtype, class, population, cartography and lon/lat (the division's point).
    """
    if row.get("subtype") not in PLACE_SUBTYPES:
        return None
    he, en = hebrew_name(row.get("names")), english_name(row.get("names"))
    if not he and not en:
        return None
    lon, lat = row["lon"], row["lat"]
    if not (WIDE_BBOX[0] <= lon <= WIDE_BBOX[2] and WIDE_BBOX[1] <= lat <= WIDE_BBOX[3]):
        return None
    inside = BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]
    # Same rule as the map's labels: the wide surround shows only its cities.
    if not inside and row.get("class") != "city":
        return None
    kind = LOCALITY_KIND.get(row.get("class"), 3) if row["subtype"] == "locality" else 4
    prominence = ((row.get("cartography") or {}).get("prominence")) or 0
    population = row.get("population") or 0
    # Places on the detailed map come before the surround's cities, then bigger kinds, then Overture's own ranking.
    key = (0 if inside else 1, kind, -prominence, -population, en or he)
    return key, [he, en, round(lon, 4), round(lat, 4), kind]


def build(rows) -> list[list]:
    """Entries for the index, most prominent first, without repeats of one place."""
    keyed = [e for e in map(entry, rows) if e is not None]
    keyed.sort(key=lambda e: e[0])
    seen: set[tuple] = set()
    places = []
    for _, place in keyed:
        # Overture can hold the same place twice (two source records); about 1 km and the same names is one place.
        mark = (place[0], place[1], round(place[2], 2), round(place[3], 2))
        if mark in seen:
            continue
        seen.add(mark)
        places.append(place)
    return places


def read_divisions():
    """Yield the divisions in the wide box from Overture on S3 (network; a minute or two)."""
    import pyarrow.compute as pc
    import pyarrow.dataset as ds
    import shapely

    spec = importlib.util.spec_from_file_location("overture_extract", os.path.join(os.path.dirname(__file__), "01_overture_extract.py"))
    overture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(overture)

    W, S, E, N = WIDE_BBOX
    path = f"{OVERTURE_BUCKET}/release/{OVERTURE_RELEASE}/theme=divisions/type=division/"
    dataset = ds.dataset(path, filesystem=overture.s3(), format="parquet")
    flt = (
        (pc.field("bbox", "xmin") <= E) & (pc.field("bbox", "xmax") >= W)
        & (pc.field("bbox", "ymin") <= N) & (pc.field("bbox", "ymax") >= S)
        & pc.field("subtype").isin(sorted(PLACE_SUBTYPES))
    )
    columns = ["names", "subtype", "class", "population", "cartography", "geometry"]
    for batch in dataset.to_batches(columns=columns, filter=flt, batch_size=50_000):
        rows = batch.to_pylist()
        # A division's geometry is its label point.
        points = shapely.from_wkb([r.pop("geometry") for r in rows])
        for row, point in zip(rows, points):
            if point.geom_type != "Point":
                point = point.representative_point()
            row["lon"], row["lat"] = point.x, point.y
            yield row


def main() -> None:
    places = build(read_divisions())
    if len(places) < 1000:
        sys.exit(f"only {len(places)} places: the Overture read looks wrong, not writing the index")
    index = {
        "version": 1,
        "attribution": f"Place names: Overture Maps divisions {OVERTURE_RELEASE}; © OpenStreetMap contributors",
        "places": places,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as out:
        # One place per line: a rebuild shows up in a diff as the places that changed.
        out.write('{"version":1,"attribution":' + json.dumps(index["attribution"], ensure_ascii=False) + ',"places":[\n')
        out.write(",\n".join(json.dumps(p, ensure_ascii=False, separators=(",", ":")) for p in places))
        out.write("\n]}\n")
    both = sum(1 for p in places if p[0] and p[1])
    hebrew_only = sum(1 for p in places if p[0] and not p[1])
    print(f"{len(places):,} places -> {os.path.relpath(OUT_PATH)} ({os.path.getsize(OUT_PATH) / 1024:.0f} KB): "
          f"{both:,} with both names, {hebrew_only:,} Hebrew only, {len(places) - both - hebrew_only:,} English only")


if __name__ == "__main__":
    main()
