"""Give every building one fused `height`, with `height_source` and `height_error`.

    python pipeline/06_fuse_heights.py
        reads   data-work/overture/buildings.geojsonl, building_parts.geojsonl
                data-work/sources/tlv_buildings.geojsonl     (optional; 03_tlv_heights.py)
        writes  data-work/overture/buildings_fused.geojsonl, building_parts_fused.geojsonl
                data-work/heights_report.json

Sources are tried in the order of config.HEIGHT_LADDER and the first with a value wins:
    osm            an explicit OpenStreetMap height tag (through Overture)
    osm-floors     an OpenStreetMap floor count times METRES_PER_FLOOR
    tlv-513-2019   Tel Aviv-Yafo's measured height, taken from the municipal footprint that overlaps most
A building with no source gets no `height` at all; the map draws it at its default height in grey.

How a measured height reaches an Overture footprint. The municipal footprints are not the Overture ones, so
the heights move by overlap: for each Overture footprint, intersect it with the municipal footprints that
touch it. If together they cover at least TLV_MIN_OVERLAP of the footprint, it takes the height of the one
covering the largest share. A merged block (common in the model-derived footprints) therefore takes the
height of its largest building, not a blend that no building has.

`min_height` keeps Overture's meaning (a part's base above the ground, used by the map as the extrusion
base). Tel Aviv's base and roof elevations above sea level are stored as `tlv_base_elev` and `tlv_roof_elev`
for the later 3D Tiles phase and are left out of the map tiles.

The report compares OSM heights and floor counts with the measured heights on well-matched buildings. Those
residuals are the evidence for config.height_error_m, which is assumed until they exist.

It also checks that the two footprint layers sit on top of each other. For a sample of OpenStreetMap
footprints it collects the offset to every municipal footprint centre within 100 m and reports the most
common one. Real pairs all share the same offset while chance neighbours scatter, so the peak is the
systematic shift between the layers: about zero when the coordinate conversion is right, and tens of metres
when a datum shift was skipped somewhere.
"""
from __future__ import annotations

import json
import math
import os
import statistics
from collections import Counter

import orjson
import shapely
from shapely import STRtree
from shapely.geometry import shape

from config import (HEIGHT_LADDER, METRES_PER_FLOOR, OVERTURE_DIR, SOURCES_DIR, TLV_MIN_OVERLAP, WORK_DIR,
                    height_error_m)

TLV_SOURCE = "tlv-513-2019"
# Alignment check: how many footprints to sample, how far to look, and the size of an offset bin, in metres.
ALIGN_SAMPLE, ALIGN_RADIUS_M, ALIGN_BIN_M = 5000, 100.0, 4.0
M_PER_DEG_LAT = 110_574.0
M_PER_DEG_LON_EQUATOR = 111_320.0
# A match this complete is treated as "the same building" when OSM values are scored against measured ones.
CALIBRATION_MIN_SHARE = 0.8


class TlvIndex:
    """Tel Aviv's measured footprints behind a spatial index."""

    def __init__(self, path: str) -> None:
        geoms, self.heights, self.base, self.roof = [], [], [], []
        with open(path, "rb") as f:
            for line in f:
                feat = orjson.loads(line)
                geom = shape(feat["geometry"])
                if not geom.is_valid:
                    geom = shapely.make_valid(geom)
                geoms.append(geom)
                p = feat["properties"]
                self.heights.append(float(p["height"]))
                self.base.append(p.get("base_elev"))
                self.roof.append(p.get("roof_elev"))
        self.geoms = geoms
        ordered = sorted(self.heights)
        self.height_percentiles = {f"p{q}": round(percentile(ordered, q), 1) for q in (5, 25, 50, 75, 95, 99)} if ordered else {}
        self.tree = STRtree(geoms)
        self.bounds = shapely.total_bounds(geoms)  # minx, miny, maxx, maxy (lon/lat)
        self.centres = shapely.centroid(geoms)
        self.centre_tree = STRtree(self.centres)
        self.offsets: Counter[tuple[int, int]] = Counter()
        self.sampled = 0
        # How much of each Overture footprint the municipal layer covers, and which municipal footprints were used.
        self.coverage: Counter[str] = Counter()
        self.used: set[int] = set()

    def sample_offsets(self, footprint) -> None:
        """Add the offsets from this footprint's centre to every municipal centre nearby (alignment check).

        CRS: offsets are taken in degrees and scaled to metres at the footprint's latitude; over 100 m that
        flat-earth step is exact to well under a centimetre.
        """
        if self.sampled >= ALIGN_SAMPLE:
            return
        self.sampled += 1
        c = footprint.centroid
        m_per_deg_lon = M_PER_DEG_LON_EQUATOR * math.cos(math.radians(c.y))
        dlon, dlat = ALIGN_RADIUS_M / m_per_deg_lon, ALIGN_RADIUS_M / M_PER_DEG_LAT
        for i in self.centre_tree.query(shapely.box(c.x - dlon, c.y - dlat, c.x + dlon, c.y + dlat)):
            other = self.centres[i]
            east = (other.x - c.x) * m_per_deg_lon
            north = (other.y - c.y) * M_PER_DEG_LAT
            self.offsets[(round(east / ALIGN_BIN_M), round(north / ALIGN_BIN_M))] += 1

    def alignment(self) -> dict:
        """The most common offset (municipal minus Overture), in metres, and how many sampled footprints share it."""
        if not self.offsets:
            return {"sampled": self.sampled}
        # Spatial edge case: on a regular street grid the neighbour one plot away is as common as the building
        # itself, so equal counts go to the smaller offset.
        (east_bin, north_bin), n = max(self.offsets.items(), key=lambda kv: (kv[1], -math.hypot(*kv[0])))
        return {"sampled": self.sampled, "east_m": east_bin * ALIGN_BIN_M, "north_m": north_bin * ALIGN_BIN_M,
                "bin_m": ALIGN_BIN_M, "share_of_sample": round(n / self.sampled, 3)}

    def near(self, lon: float, lat: float, margin: float = 0.01) -> bool:
        w, s, e, n = self.bounds
        return w - margin <= lon <= e + margin and s - margin <= lat <= n + margin

    def match(self, footprint) -> tuple[int, float, float] | None:
        """(index of the municipal footprint covering most, its share, total share covered), or None.

        CRS: areas are compared in degrees. Both layers are in EPSG:4326 and a building spans metres, so the
        east-west squeeze of a degree is the same for both and cancels in the ratio; no reprojection is needed.
        """
        if not footprint.is_valid:
            footprint = shapely.make_valid(footprint)
        area = footprint.area
        if area <= 0:
            return None
        best_i, best, total = -1, 0.0, 0.0
        for i in self.tree.query(footprint, predicate="intersects"):
            share = footprint.intersection(self.geoms[i]).area / area
            total += share
            if share > best:
                best_i, best = int(i), share
        if best_i < 0:
            return None
        self.coverage[coverage_band(total)] += 1
        if total < TLV_MIN_OVERLAP:
            return None
        self.used.add(best_i)
        return best_i, best, min(total, 1.0)


COVERAGE_BANDS = ((0.1, "under 10%"), (0.5, "10 to 50%"), (0.8, "50 to 80%"), (math.inf, "80% and over"))


def coverage_band(share: float) -> str:
    return next(label for limit, label in COVERAGE_BANDS if share < limit)


def fuse(props: dict, tlv_height: float | None = None) -> dict:
    """Return `props` with the fused height fields set (or removed, when no source has a value)."""
    candidates: dict[str, float] = {}
    if props.get("height") is not None:
        candidates["osm"] = float(props["height"])
    if props.get("num_floors") is not None:
        candidates["osm-floors"] = float(props["num_floors"]) * METRES_PER_FLOOR
    if tlv_height is not None:
        candidates[TLV_SOURCE] = tlv_height
    out = {k: v for k, v in props.items() if k not in ("height", "height_source", "height_error")}
    for source in HEIGHT_LADDER:
        value = candidates.get(source)
        # A zero or negative tag is a mapping error, not a height.
        if value is not None and value > 0 and math.isfinite(value):
            out["height"] = round(value, 1)
            out["height_source"] = source
            out["height_error"] = round(height_error_m(source, value), 1)
            break
    return out


def first_coordinate(geometry: dict) -> tuple[float, float]:
    c = geometry["coordinates"]
    while isinstance(c[0], list):
        c = c[0]
    return c[0], c[1]


def percentile(ordered: list[float], q: float) -> float:
    """The q-th percentile (0 to 100) of an already sorted list, by linear interpolation."""
    k = (len(ordered) - 1) * q / 100
    lo, hi = math.floor(k), math.ceil(k)
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (k - lo)


def residual_stats(values: list[float]) -> dict:
    """Summary of (OpenStreetMap value minus measured height). The median and the percentiles describe the
    typical building; the RMSE is dominated by the few gross mismatches, so read the two together."""
    if not values:
        return {"n": 0}
    ordered = sorted(values)
    return {
        "n": len(values),
        "median": round(statistics.median(values), 2),
        "p5": round(percentile(ordered, 5), 2),
        "p25": round(percentile(ordered, 25), 2),
        "p75": round(percentile(ordered, 75), 2),
        "p95": round(percentile(ordered, 95), 2),
        "mae": round(sum(abs(v) for v in values) / len(values), 2),
        "rmse": round(math.sqrt(sum(v * v for v in values) / len(values)), 2),
    }


# A group smaller than this is not reported: a median over a handful of buildings would describe single buildings.
MIN_GROUP = 20


def floors_to_height(pairs: list[tuple[int, float]]) -> dict:
    """What a floor count is worth in metres, measured: the median measured height for each floor count,
    and the straight line height = slope * floors + intercept fitted by least squares.

    The line is fitted to buildings whose measured height lies between 2 and 6 m per floor. Outside that the
    pair is not one building seen twice (a tower mapped with a podium's floor count, a building replaced
    since), and a least-squares fit follows such outliers because it squares every miss.
    """
    by_floors: dict[int, list[float]] = {}
    for floors, height in pairs:
        by_floors.setdefault(floors, []).append(height)
    table = {str(f): {"n": len(h), "median_m": round(statistics.median(h), 1)}
             for f, h in sorted(by_floors.items()) if len(h) >= MIN_GROUP}
    sane = [(f, h) for f, h in pairs if f > 0 and 2.0 <= h / f <= 6.0]
    out: dict = {"pairs": len(pairs), "median_height_by_floors": table}
    if len(sane) >= MIN_GROUP and len({f for f, _ in sane}) > 1:
        slope, intercept = statistics.linear_regression([f for f, _ in sane], [h for _, h in sane])
        out["fit"] = {"n": len(sane), "slope_m_per_floor": round(slope, 2), "intercept_m": round(intercept, 2)}
    return out


def fuse_file(name: str, tlv: TlvIndex | None, report: dict) -> None:
    src = os.path.join(OVERTURE_DIR, f"{name}.geojsonl")
    dst = os.path.join(OVERTURE_DIR, f"{name}_fused.geojsonl")
    by_source: Counter[str] = Counter()
    matched = overruled = 0
    residuals: dict[str, list[float]] = {"osm": [], "osm-floors": []}
    floor_pairs: list[tuple[int, float]] = []
    # The same comparison on one-to-one pairs only: each footprint also covers at least 80% of the other.
    residuals_1to1: dict[str, list[float]] = {"osm": [], "osm-floors": []}
    floor_pairs_1to1: list[tuple[int, float]] = []
    match_kind: Counter[str] = Counter()
    near_by_footprint: Counter[str] = Counter()
    matched_by_footprint: Counter[str] = Counter()
    with open(src, "rb") as fin, open(dst + ".part", "wb") as fout:
        for line in fin:
            feat = orjson.loads(line)
            props = feat["properties"]
            tlv_height = None
            if tlv is not None and tlv.near(*first_coordinate(feat["geometry"])):
                footprint = shape(feat["geometry"])
                # Hand-drawn OpenStreetMap footprints only: the model-derived ones are too loose to measure a shift with.
                if props.get("footprint_source") == "OpenStreetMap":
                    tlv.sample_offsets(footprint)
                hit = tlv.match(footprint)
                footprint_source = props.get("footprint_source") or "unknown"
                near_by_footprint[footprint_source] += 1
                if hit is not None:
                    i, share, _total = hit
                    tlv_height = tlv.heights[i]
                    matched += 1
                    matched_by_footprint[footprint_source] += 1
                    if share >= CALIBRATION_MIN_SHARE:
                        # Spatial edge case: a footprint lying inside a much larger municipal polygon (a low wing
                        # of a tower block) takes that polygon's height. Such pairs are not one building seen twice.
                        valid = footprint if footprint.is_valid else shapely.make_valid(footprint)
                        back = valid.intersection(tlv.geoms[i]).area / tlv.geoms[i].area
                        one_to_one = back >= CALIBRATION_MIN_SHARE
                        match_kind["one to one" if one_to_one else "inside a larger municipal footprint"] += 1
                        if props.get("height") is not None:
                            residuals["osm"].append(float(props["height"]) - tlv_height)
                            if one_to_one:
                                residuals_1to1["osm"].append(float(props["height"]) - tlv_height)
                        if props.get("num_floors") is not None:
                            residuals["osm-floors"].append(float(props["num_floors"]) * METRES_PER_FLOOR - tlv_height)
                            floor_pairs.append((int(props["num_floors"]), tlv_height))
                            if one_to_one:
                                residuals_1to1["osm-floors"].append(float(props["num_floors"]) * METRES_PER_FLOOR - tlv_height)
                                floor_pairs_1to1.append((int(props["num_floors"]), tlv_height))
                    else:
                        match_kind["covered by several municipal footprints"] += 1
                    if tlv.base[i] is not None:
                        props["tlv_base_elev"] = tlv.base[i]
                    if tlv.roof[i] is not None:
                        props["tlv_roof_elev"] = tlv.roof[i]
            fused = fuse(props, tlv_height)
            source = fused.get("height_source", "none")
            by_source[source] += 1
            if tlv_height is not None and source != TLV_SOURCE:
                overruled += 1
            feat["properties"] = fused
            fout.write(orjson.dumps(feat) + b"\n")
    os.replace(dst + ".part", dst)
    total = sum(by_source.values())
    report[name] = {
        "features": total,
        "by_source": dict(by_source.most_common()),
        "with_height_share": round(1 - by_source["none"] / total, 4) if total else 0,
        "tlv_matched": matched,
        "tlv_matched_but_outranked": overruled,
        "osm_minus_measured_m": {k: residual_stats(v) for k, v in residuals.items()},
    }
    if tlv is not None:
        # "Near" is the bounding box of the municipal layer plus a margin, so it includes neighbouring towns.
        report[name]["in_tlv_box_by_footprint_source"] = dict(near_by_footprint.most_common())
        report[name]["tlv_matched_by_footprint_source"] = dict(matched_by_footprint.most_common())
        report[name]["floors_to_height"] = floors_to_height(floor_pairs)
        report[name]["match_kind"] = dict(match_kind.most_common())
        report[name]["osm_minus_measured_one_to_one_m"] = {k: residual_stats(v) for k, v in residuals_1to1.items()}
        report[name]["floors_to_height_one_to_one"] = floors_to_height(floor_pairs_1to1)
    print(f"{name}: {total:,} features; " + ", ".join(f"{k} {v:,}" for k, v in by_source.most_common()), flush=True)


def main() -> None:
    tlv_path = os.path.join(SOURCES_DIR, "tlv_buildings.geojsonl")
    tlv = TlvIndex(tlv_path) if os.path.exists(tlv_path) else None
    if tlv is None:
        print(f"no {tlv_path}: fusing OpenStreetMap heights only (run 03_tlv_heights.py for the measured ones)")
    else:
        print(f"Tel Aviv: {len(tlv.geoms):,} measured footprints")
    report: dict = {"ladder": list(HEIGHT_LADDER), "tlv_footprints": len(tlv.geoms) if tlv else 0}
    fuse_file("buildings", tlv, report)
    if tlv is not None:
        report["alignment"] = tlv.alignment()
        report["tlv_height_percentiles_m"] = tlv.height_percentiles
        report["tlv_coverage_of_touching_footprints"] = {label: tlv.coverage.get(label, 0) for _, label in COVERAGE_BANDS}
        report["tlv_footprints_used"] = len(tlv.used)
    # Parts are OSM's own 3D modelling (a tower on its podium); a single measured height would flatten them.
    fuse_file("building_parts", None, report)
    with open(os.path.join(WORK_DIR, "heights_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report["buildings"]["osm_minus_measured_m"]))


if __name__ == "__main__":
    main()
