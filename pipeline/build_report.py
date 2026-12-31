"""Print a short Markdown report of a data build: what the archives hold, and how the heights came out.

    python pipeline/build_report.py archives public/data/base.pmtiles public/data/buildings.pmtiles
    python pipeline/build_report.py heights          # reads data-work/heights_report.json
    python pipeline/build_report.py streams          # reads public/data/streams/report.json

The heights report is counts and error statistics only; it never prints a footprint or one building's height.
"""
from __future__ import annotations

import gzip
import json
import os
import struct
import sys

from config import OUT_DIR, WORK_DIR


def archive_metadata(path: str) -> tuple[int, int, dict]:
    """(min zoom, max zoom, metadata JSON) of a PMTiles v3 archive, read from its fixed 127-byte header."""
    with open(path, "rb") as f:
        header = f.read(127)
        if header[:7] != b"PMTiles" or header[7] != 3:
            raise ValueError(f"{path} is not a PMTiles v3 archive")
        metadata_offset, metadata_length = struct.unpack_from("<QQ", header, 24)
        internal_compression, min_zoom, max_zoom = header[97], header[100], header[101]
        f.seek(metadata_offset)
        raw = f.read(metadata_length)
    if internal_compression == 2:
        raw = gzip.decompress(raw)
    return min_zoom, max_zoom, json.loads(raw)


def archives(paths: list[str]) -> None:
    for path in paths:
        min_zoom, max_zoom, meta = archive_metadata(path)
        size_mb = os.path.getsize(path) / 1e6
        print(f"\n**{os.path.basename(path)}**: {size_mb:.1f} MB, zoom {min_zoom} to {max_zoom}")
        print(f"\nCredit line: {meta.get('attribution', '')}\n")
        print("| layer | zooms |\n|---|---|")
        for layer in meta.get("vector_layers", []):
            print(f"| {layer['id']} | {layer.get('minzoom')} to {layer.get('maxzoom')} |")
        # GitHub refuses a file over 100 MB, and the data lives in a git branch.
        if size_mb > 95:
            print(f"\n**Warning:** {size_mb:.1f} MB is close to GitHub's 100 MB limit for one file.")


def streams() -> None:
    with open(os.path.join(OUT_DIR, "streams", "report.json"), encoding="utf-8") as f:
        report = json.load(f)
    fit, osm = report["valley_floor"], report["osm_agreement"]
    print("\n## Streams\n")
    print(f"Known destinations: {report['known_destinations']}. Hydrology data of {report['hydrology_generated_at']}.\n")
    print("| of the stream length | share |\n|---|---|")
    print(f"| on the valley floor of this map's terrain | {fit['share_on_valley_floor']:.1%} |")
    print(f"| the same, where the ground is uneven enough to tell | {fit['share_where_ground_is_uneven']:.1%} |")
    print(f"| kept by both tests (terrain, and OpenStreetMap on flat ground) | {fit['share_drawn']:.1%} |")
    print(f"| drawn, 10 km2 or more, with an OpenStreetMap line within 100 m | {osm['drawn_10km2_near_osm']:.1%} |")


def heights() -> None:
    with open(os.path.join(WORK_DIR, "heights_report.json"), encoding="utf-8") as f:
        report = json.load(f)
    b = report["buildings"]
    print("\n## Building heights (measured with every source that was downloaded)\n")
    print(f"Order of sources: {', '.join(report['ladder'])}. Tel Aviv footprints read: {report['tlv_footprints']:,}.\n")
    print("| height from | buildings |\n|---|---|")
    for source, n in b["by_source"].items():
        print(f"| {source} | {n:,} |")
    print(f"\nBuildings with a height: {b['with_height_share']:.2%} of {b['features']:,}.")
    print(f"Overture footprints matched to a Tel Aviv footprint: {b['tlv_matched']:,}; "
          f"of those, {b['tlv_matched_but_outranked']:,} kept an OpenStreetMap value because it ranks higher.\n")
    a = report.get("alignment") or {}
    if "east_m" in a:
        shift = (a["east_m"] ** 2 + a["north_m"] ** 2) ** 0.5
        print(f"Alignment of the two footprint layers: the most common offset from an OpenStreetMap footprint to a "
              f"municipal one is {a['east_m']:+.0f} m east, {a['north_m']:+.0f} m north (bins of {a['bin_m']:g} m; "
              f"{a['share_of_sample']:.0%} of {a['sampled']:,} sampled footprints).")
        if shift > 1.5 * a["bin_m"]:
            print(f"\n**Warning:** the layers are {shift:.0f} m apart. Check the coordinate conversion before trusting any match.")
        print()
    if report.get("tlv_height_percentiles_m"):
        q = report["tlv_height_percentiles_m"]
        print("Measured heights themselves (m): " + ", ".join(f"{k} {v:g}" for k, v in q.items()) + ".\n")
    if b.get("tlv_matched_by_footprint_source"):
        print("| footprints from | inside the municipal layer's bounding box | took a municipal match |\n|---|---|---|")
        for source, n in b["in_tlv_box_by_footprint_source"].items():
            print(f"| {source} | {n:,} | {b['tlv_matched_by_footprint_source'].get(source, 0):,} |")
        print("\nThe bounding box includes neighbouring towns, which the municipal layer does not cover.\n")
    if report.get("tlv_coverage_of_touching_footprints"):
        cov = report["tlv_coverage_of_touching_footprints"]
        print("Overture footprints that touch a municipal footprint, by how much of them the municipal layer covers "
              "(a match needs 50%): " + ", ".join(f"{k}: {v:,}" for k, v in cov.items()) + ".")
        print(f"Municipal footprints that gave their height to at least one building: {report['tlv_footprints_used']:,} "
              f"of {report['tlv_footprints']:,}.\n")
    if b.get("match_kind"):
        print("Matched buildings by kind of match: " + ", ".join(f"{k}: {v:,}" for k, v in b["match_kind"].items()) + ".\n")

    def residual_table(stats: dict) -> None:
        print("| OpenStreetMap value | buildings | 5% | 25% | median | 75% | 95% | mean absolute error | RMSE |\n|---|---|---|---|---|---|---|---|---|")
        for source, s in stats.items():
            if s["n"]:
                print(f"| {source} | {s['n']:,} | {s['p5']:+.1f} | {s['p25']:+.1f} | {s['median']:+.1f} | {s['p75']:+.1f} | {s['p95']:+.1f} | {s['mae']:.1f} | {s['rmse']:.1f} |")
            else:
                print(f"| {source} | 0 | | | | | | | |")

    def floors_table(f2h: dict) -> None:
        if f2h.get("median_height_by_floors"):
            print("\n| floors | buildings | median measured height (m) | metres per floor |\n|---|---|---|---|")
            for floors, g in f2h["median_height_by_floors"].items():
                per = f"{g['median_m'] / int(floors):.1f}" if int(floors) > 0 else ""
                print(f"| {floors} | {g['n']:,} | {g['median_m']:g} | {per} |")
        if f2h.get("fit"):
            fit = f2h["fit"]
            print(f"\nStraight-line fit on {fit['n']:,} buildings with 2 to 6 m per floor: "
                  f"height = {fit['slope_m_per_floor']:g} x floors + {fit['intercept_m']:g} m.")

    print("OpenStreetMap value minus measured height (m), on footprints covered at least 80% by one municipal footprint.")
    print("The median and the 25th to 75th percentiles describe the typical building; a few gross mismatches drive the RMSE.\n")
    residual_table(b["osm_minus_measured_m"])
    print("\nWhat a floor count is worth, measured (groups of at least 20 buildings):")
    floors_table(b.get("floors_to_height") or {})
    if b.get("osm_minus_measured_one_to_one_m"):
        print("\nThe same two tables on one-to-one pairs only (each footprint covers at least 80% of the other):\n")
        residual_table(b["osm_minus_measured_one_to_one_m"])
        floors_table(b.get("floors_to_height_one_to_one") or {})

if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "archives":
        archives(sys.argv[2:])
    elif len(sys.argv) == 2 and sys.argv[1] == "heights":
        heights()
    elif len(sys.argv) == 2 and sys.argv[1] == "streams":
        streams()
    else:
        sys.exit(__doc__)
