"""Unit tests for the data pipeline's own logic. No network: every input is made up here.

    python -m unittest discover -s tests -p "test_*.py"
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest

PIPELINE = os.path.join(os.path.dirname(__file__), "..", "pipeline")
sys.path.insert(0, PIPELINE)


def load(filename: str):
    """Import a pipeline script whose name starts with a digit."""
    spec = importlib.util.spec_from_file_location(filename.removesuffix(".py").lstrip("0123456789_"), os.path.join(PIPELINE, filename))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses look their module up
    spec.loader.exec_module(module)
    return module


arcgis = load("arcgis.py")
tlv = load("03_tlv_heights.py")
trails = load("05_marked_trails.py")
fusion = load("06_fuse_heights.py")
build_report = load("build_report.py")
search = load("08_search_index.py")
streams = load("09_streams.py")

import numpy as np  # noqa: E402
import shapely  # noqa: E402
from shapely.geometry import box, mapping, shape  # noqa: E402


def square(x0: float, y0: float, size: float, clockwise: bool) -> list[list[float]]:
    ring = [[x0, y0], [x0 + size, y0], [x0 + size, y0 + size], [x0, y0 + size], [x0, y0]]  # counter-clockwise
    return ring[::-1] if clockwise else ring


class EsriPolygons(unittest.TestCase):
    def test_clockwise_ring_is_an_exterior_and_counter_clockwise_a_hole(self):
        geom = shape(arcgis.esri_polygon_to_geojson([square(0, 0, 10, True), square(4, 4, 2, False)]))
        self.assertEqual(geom.geom_type, "Polygon")
        self.assertEqual(len(geom.interiors), 1)
        self.assertAlmostEqual(geom.area, 100 - 4)
        self.assertTrue(geom.exterior.is_ccw)  # RFC 7946 winding on the way out

    def test_two_exteriors_make_a_multipolygon_and_the_hole_goes_to_its_own_part(self):
        rings = [square(0, 0, 10, True), square(20, 0, 10, True), square(24, 4, 2, False)]
        geom = shape(arcgis.esri_polygon_to_geojson(rings))
        self.assertEqual(geom.geom_type, "MultiPolygon")
        self.assertEqual(sorted(len(p.interiors) for p in geom.geoms), [0, 1])
        self.assertAlmostEqual(geom.area, 200 - 4)

    def test_a_service_that_ignores_winding_still_gives_a_polygon(self):
        geom = shape(arcgis.esri_polygon_to_geojson([square(0, 0, 10, False)]))
        self.assertAlmostEqual(geom.area, 100)

    def test_degenerate_rings_give_nothing(self):
        self.assertIsNone(arcgis.esri_polygon_to_geojson([[[0, 0], [1, 1]]]))
        self.assertIsNone(arcgis.esri_polygon_to_geojson([]))

    def test_israel_grid_is_converted_with_its_datum_shift(self):
        import math
        # The projection origin of Israel TM Grid (EPSG:2039), in grid metres and in Israel 1993 latitude and longitude.
        x0, y0, lon_1993, lat_1993 = 219529.584, 626907.39, 35.2045169444444, 31.7343936111111
        (ring,) = arcgis.rings_to_wgs84([[[x0, y0], [x0 + 100.0, y0]]], 2039)
        east = (ring[0][0] - lon_1993) * 111_320.0 * math.cos(math.radians(lat_1993))
        north = (ring[0][1] - lat_1993) * 110_574.0
        # WGS84 is not Israel 1993: the same spot differs by about 78 m. No shift means the datum step was skipped.
        self.assertTrue(60 < math.hypot(east, north) < 95, (east, north))
        self.assertEqual(arcgis.rings_to_wgs84([[[35.0, 32.0]]], 4326), [[[35.0, 32.0]]])

    def test_the_layers_own_coordinate_system_is_found(self):
        self.assertEqual(arcgis.native_epsg({"extent": {"spatialReference": {"wkid": 102100, "latestWkid": 3857}}}), 3857)
        self.assertEqual(arcgis.native_epsg({"sourceSpatialReference": {"wkid": 2039}}), 2039)
        self.assertIsNone(arcgis.native_epsg({"extent": {"spatialReference": {"wkt": "PROJCS[...]"}}}))

    def test_field_names_are_matched_without_regard_to_case(self):
        info = {"fields": [{"name": "MAX_HEIGHT"}, {"name": "Min_Height"}]}
        self.assertEqual(arcgis.resolve_fields(info, ["max_height", "min_height"]), {"max_height": "MAX_HEIGHT", "min_height": "Min_Height"})
        with self.assertRaises(KeyError):
            arcgis.resolve_fields(info, ["gova"])


class TelAvivRecords(unittest.TestCase):
    names = {"max_height": "max_height", "min_height": "min_height"}

    def feature(self, roof, base):
        return {"properties": {"max_height": roof, "min_height": base, "_oid": 7}, "geometry": mapping(box(0, 0, 1, 1))}

    def test_height_is_roof_minus_base(self):
        out = tlv.to_feature(self.feature(121.0, 17.4), self.names)
        self.assertEqual(out["properties"], {"oid": 7, "height": 103.6, "roof_elev": 121.0, "base_elev": 17.4})

    def test_missing_or_implausible_heights_are_dropped(self):
        self.assertIsNone(tlv.to_feature(self.feature(None, 17.4), self.names))
        self.assertIsNone(tlv.to_feature(self.feature(18.0, 17.4), self.names))    # 0.6 m: not a building height
        self.assertIsNone(tlv.to_feature(self.feature(900.0, 10.0), self.names))


class Trails(unittest.TestCase):
    def overpass(self):
        way = lambda i: {"type": "way", "id": i, "geometry": [{"lat": 32.0, "lon": 35.0}, {"lat": 32.01, "lon": 35.01}], "tags": {}}
        rel = lambda i, tags, ways: {"type": "relation", "id": i, "tags": {"type": "route", **tags},
                                     "members": [{"type": "way", "ref": w, "role": ""} for w in ways]}
        return {"elements": [
            rel(1, {"route": "hiking", "network": "nwn", "colour": "orange", "name": "Israel National Trail"}, [10, 11]),
            rel(2, {"route": "hiking", "network": "lwn", "osmc:symbol": "green:white:green_stripe"}, [11]),
            rel(3, {"route": "mtb", "network": "lcn", "colour": "#00F"}, [12]),
            rel(4, {"route": "road", "network": "nat"}, [13]),
            way(10), way(11), way(12), way(13),
        ]}

    def test_colour_comes_from_the_relation(self):
        self.assertEqual(trails.route_colour({"osmc:symbol": "red:white:red_stripe", "colour": "blue"}), "#d7262b")
        self.assertEqual(trails.route_colour({"colour": "#0af"}), "#00aaff")
        self.assertIsNone(trails.route_colour({"osmc:symbol": "sparkly:white"}))

    def test_one_feature_per_way_and_mark(self):
        feats = list(trails.trail_features(self.overpass()))
        self.assertEqual(len(feats), 4)  # way 10: one mark; way 11: two; way 12: one; way 13 is a road route
        shared = [f for f in feats if f["properties"].get("colour") in ("#f08a00", "#1e9a3d") and f["properties"]["offset"] != 0]
        self.assertEqual(sorted(f["properties"]["offset"] for f in shared), [-0.5, 0.5])
        national = next(f for f in feats if f["properties"]["offset"] == 0 and f["properties"].get("colour") == "#f08a00")
        self.assertEqual(national["tippecanoe"], {"minzoom": 8})
        self.assertTrue(national["properties"]["major"])
        self.assertEqual(national["properties"]["name"], "Israel National Trail")
        bike = next(f for f in feats if f["properties"]["kind"] == "bike")
        self.assertEqual(bike["properties"]["colour"], "#0000ff")
        self.assertEqual(bike["tippecanoe"], {"minzoom": 10})
        self.assertEqual(bike["geometry"]["coordinates"][0], [35.0, 32.0])  # lon, lat


class Fusion(unittest.TestCase):
    def test_the_ladder_decides_and_the_winner_is_recorded(self):
        import config
        first = config.HEIGHT_LADDER[0]
        out = fusion.fuse({"height": 30.0, "num_floors": 5, "height_source": "OpenStreetMap", "class": "apartments"}, 42.26)
        expected = {"osm": 30.0, "osm-floors": 16.0, "tlv-513-2019": 42.3}[first]
        self.assertEqual(out["height"], expected)
        self.assertEqual(out["height_source"], first)
        self.assertGreater(out["height_error"], 0)
        self.assertEqual(out["num_floors"], 5)          # kept for the popup
        self.assertEqual(out["class"], "apartments")

    def test_measured_height_fills_a_building_with_no_osm_value(self):
        out = fusion.fuse({"class": "residential"}, 12.34)
        self.assertEqual((out["height"], out["height_source"], out["height_error"]), (12.3, "tlv-513-2019", 1.0))

    def test_floors_become_a_height(self):
        out = fusion.fuse({"num_floors": 10})
        self.assertEqual((out["height"], out["height_source"]), (32.0, "osm-floors"))

    def test_no_source_means_no_height_fields(self):
        out = fusion.fuse({"height_source": "OpenStreetMap", "class": "shed"})
        self.assertEqual(out, {"class": "shed"})

    def test_a_zero_height_tag_is_not_a_height(self):
        out = fusion.fuse({"height": 0, "num_floors": 3})
        self.assertEqual(out["height_source"], "osm-floors")

    def test_coverage_is_banded(self):
        self.assertEqual([fusion.coverage_band(v) for v in (0.0, 0.09, 0.1, 0.49, 0.5, 0.8, 1.3)],
                         ["under 10%", "under 10%", "10 to 50%", "10 to 50%", "50 to 80%", "80% and over", "80% and over"])

    def test_residuals_are_summarised_with_percentiles(self):
        stats = fusion.residual_stats([float(v) for v in range(-10, 11)])
        self.assertEqual((stats["n"], stats["median"], stats["p25"], stats["p75"], stats["p5"], stats["p95"]), (21, 0.0, -5.0, 5.0, -9.0, 9.0))
        self.assertEqual(fusion.residual_stats([]), {"n": 0})

    def test_a_floor_is_measured_in_metres(self):
        # 30 buildings each of 2, 4 and 8 floors at exactly 3.5 m a floor plus 4 m of roof structure, and one gross mismatch.
        pairs = [(f, 3.5 * f + 4.0) for f in (2, 4, 8) for _ in range(30)] + [(1, 120.0)]
        out = fusion.floors_to_height(pairs)
        self.assertEqual(out["median_height_by_floors"], {"2": {"n": 30, "median_m": 11.0}, "4": {"n": 30, "median_m": 18.0}, "8": {"n": 30, "median_m": 32.0}})
        self.assertEqual(out["fit"], {"n": 90, "slope_m_per_floor": 3.5, "intercept_m": 4.0})
        self.assertNotIn("fit", fusion.floors_to_height([(3, 10.0)] * 5))

    def test_heights_move_by_overlap(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "tlv.geojsonl")
            with open(path, "w", encoding="utf-8") as f:
                for geom, h in ((box(0, 0, 6, 10), 20.0), (box(6, 0, 10, 10), 80.0), (box(100, 100, 101, 101), 5.0)):
                    f.write(json.dumps({"type": "Feature", "properties": {"height": h, "base_elev": 10.0, "roof_elev": 10.0 + h},
                                        "geometry": mapping(geom)}) + "\n")
            index = fusion.TlvIndex(path)
        # One footprint over two municipal buildings: it takes the one covering more of it, not a blend.
        i, share, total = index.match(box(0, 0, 10, 10))
        self.assertEqual(index.heights[i], 20.0)
        self.assertAlmostEqual(share, 0.6)
        self.assertAlmostEqual(total, 1.0)
        # Covered less than half: no measured height.
        self.assertIsNone(index.match(box(-8, 0, 2, 10)))
        self.assertIsNone(index.match(box(50, 50, 51, 51)))
        self.assertTrue(index.near(3, 3))
        self.assertFalse(index.near(200, 3))

    def test_a_shift_between_the_layers_is_found(self):
        import math
        lat = 32.07
        deg_e, deg_n = 1 / (111_320.0 * math.cos(math.radians(lat))), 1 / 110_574.0   # one metre in degrees
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "tlv.geojsonl")
            with open(path, "w", encoding="utf-8") as f:
                for k in range(40):
                    # Municipal footprints on an irregular street, every one 40 m east and 24 m south of its twin.
                    x, y = 34.78 + (k * 37 % 400) * deg_e + 40 * deg_e, lat + (k * 53 % 300) * deg_n - 24 * deg_n
                    f.write(json.dumps({"type": "Feature", "properties": {"height": 10.0},
                                        "geometry": mapping(box(x, y, x + 10 * deg_e, y + 10 * deg_n))}) + "\n")
            index = fusion.TlvIndex(path)
        for k in range(40):
            x, y = 34.78 + (k * 37 % 400) * deg_e, lat + (k * 53 % 300) * deg_n
            index.sample_offsets(box(x, y, x + 10 * deg_e, y + 10 * deg_n))
        found = index.alignment()
        self.assertEqual((found["east_m"], found["north_m"]), (40.0, -24.0))
        self.assertEqual(found["sampled"], 40)
        self.assertGreaterEqual(found["share_of_sample"], 1.0)


class SearchIndex(unittest.TestCase):
    """08_search_index.py: which Overture divisions become search entries, under which names, in which order."""

    @staticmethod
    def division(primary, common=None, subtype="locality", cls="town", lon=34.9, lat=32.0, prominence=50, population=None):
        # `common` as pyarrow hands a map column over: a list of pairs.
        return {"names": {"primary": primary, "common": list((common or {}).items())}, "subtype": subtype, "class": cls,
                "population": population, "cartography": {"prominence": prominence}, "lon": lon, "lat": lat}

    def test_hebrew_and_english_names(self):
        names = {"primary": "תל אביב-יפו", "common": [("en", "Tel Aviv-Yafo"), ("ar", "تل أبيب")]}
        self.assertEqual(search.hebrew_name(names), "תל אביב-יפו")          # primary is in Hebrew letters
        self.assertEqual(search.english_name(names), "Tel Aviv-Yafo")
        arabic_primary = {"primary": "الناصرة", "common": {"he": "נצרת", "en": "Nazareth"}}  # a dict works too
        self.assertEqual(search.hebrew_name(arabic_primary), "נצרת")
        self.assertEqual(search.hebrew_name({"primary": "الطيبة", "common": []}), "")
        self.assertEqual(search.english_name({"primary": "Aqaba"}), "Aqaba")    # plain Latin primary
        self.assertEqual(search.english_name({"primary": "Ẕefat"}), "")          # not plain Latin, not tagged English
        self.assertEqual(search.hebrew_name(None), "")
        # Direction marks and doubled spaces inside a name would make it unfindable.
        self.assertEqual(search.hebrew_name({"primary": "\u200fקריית  שמונה\u200e"}), "קריית שמונה")

    def test_entry_keeps_places_on_the_map_and_cities_around_it(self):
        _, place = search.entry(self.division("חיפה", {"en": "Haifa"}, cls="city", lon=34.99843, lat=32.81912))
        self.assertEqual(place, ["חיפה", "Haifa", 34.9984, 32.8191, 0])
        self.assertEqual(search.entry(self.division("x", {"en": "Hood"}, subtype="neighborhood", cls=None))[1][4], 4)
        self.assertEqual(search.entry(self.division("x", {"en": "Hamlet"}, cls="hamlet"))[1][4], 3)
        # Outside the detailed box: a city stays, a village goes. Outside the wide box: nothing stays.
        self.assertIsNotNone(search.entry(self.division("دمشق", {"en": "Damascus"}, cls="city", lon=36.29, lat=33.51)))
        self.assertIsNone(search.entry(self.division("x", {"en": "Far village"}, cls="village", lon=36.29, lat=33.51)))
        self.assertIsNone(search.entry(self.division("x", {"en": "Baghdad"}, cls="city", lon=44.4, lat=33.3)))
        # No Hebrew and no English name: not searchable. A county is not a place to fly to.
        self.assertIsNone(search.entry(self.division("الطيبة")))
        self.assertIsNone(search.entry(self.division("x", {"en": "Some county"}, subtype="county")))

    def test_build_orders_by_prominence_and_drops_repeats(self):
        rows = [
            self.division("כפר", {"en": "Village"}, cls="village", prominence=90),
            self.division("עיירה", {"en": "Town"}, cls="town", prominence=10),
            self.division("עיר ב", {"en": "City B"}, cls="city", prominence=40),
            self.division("עיר א", {"en": "City A"}, cls="city", prominence=80),
            self.division("עיר א", {"en": "City A"}, cls="city", prominence=80, lon=34.9004),      # the same place, a second record
            self.division("عمّان", {"en": "Amman"}, cls="city", prominence=99, lon=36.5, lat=32.0),   # the surround's city comes last
            self.division("x", subtype="country"),
        ]
        self.assertEqual([p[1] for p in search.build(rows)], ["City A", "City B", "Town", "Village", "Amman"])


class ArchiveHeader(unittest.TestCase):
    def test_metadata_is_read_from_a_pmtiles_header(self):
        import gzip
        import struct
        meta = gzip.compress(json.dumps({"attribution": "x", "vector_layers": [{"id": "roads", "minzoom": 6, "maxzoom": 14}]}).encode())
        header = bytearray(127)
        header[:8] = b"PMTiles\x03"
        struct.pack_into("<QQ", header, 24, 127, len(meta))   # metadata offset and length
        header[97], header[100], header[101] = 2, 5, 14        # gzip, min zoom, max zoom
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "a.pmtiles")
            with open(path, "wb") as f:
                f.write(bytes(header) + meta)
            self.assertEqual(build_report.archive_metadata(path), (5, 14, {"attribution": "x", "vector_layers": [{"id": "roads", "minzoom": 6, "maxzoom": 14}]}))
            with open(path, "wb") as f:
                f.write(b"not an archive" + bytes(200))
            with self.assertRaises(ValueError):
                build_report.archive_metadata(path)


class Streams(unittest.TestCase):
    """Made-up ground around 35 E 31.5 N, on zoom-12 pixels of about 16 m. Column 100 is where a stream runs south."""
    X0, Y0 = (int(v) for v in streams.world_px(np.array([[35.0, 31.5]]))[0])

    def ground(self, height) -> "streams.Ground":
        rows, cols = np.mgrid[0:200, 0:200]
        return streams.Ground(np.broadcast_to(height(rows, cols), (200, 200)).astype(np.int16), self.X0, self.Y0)

    def lnglat(self, col: float, row: float) -> list[float]:
        x, y = (self.X0 + col + 0.5) / streams.WORLD_PX, (self.Y0 + row + 0.5) / streams.WORLD_PX
        return [x * 360 - 180, float(np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y)))))]

    def above(self, ground, col: float) -> np.ndarray:
        line = np.array([self.lnglat(col, 40), self.lnglat(col, 160)])
        return streams.above_floor(ground, streams.sample(line, np.zeros(2, int)))[0]

    def test_a_stream_fits_on_the_valley_floor_and_not_on_its_side(self):
        valley = self.ground(lambda r, c: 200 + 4 * abs(c - 100))
        self.assertLess(self.above(valley, 100).max(), 1)
        beside = self.above(valley, 104)
        self.assertTrue((beside > streams.VALLEY_TOLERANCE_M).all(), beside)

    def test_the_valley_behind_a_ridge_is_not_this_streams(self):
        # The stream's own valley is at column 100. Over a ridge 10 m high the ground falls away.
        ridge = self.ground(lambda r, c: np.where(c < 104, 200 + 3 * abs(c - 100), np.where(c < 106, 212, 100)))
        self.assertLess(self.above(ridge, 100).max(), 1)

    def test_flat_ground_is_told_from_a_valley(self):
        line = streams.sample(np.array([self.lnglat(100, 40), self.lnglat(100, 160)]), np.zeros(2, int))
        relief = lambda height: streams.above_floor(self.ground(height), line)[1]  # noqa: E731
        self.assertEqual(relief(lambda r, c: np.full(r.shape, 20)).max(), 0)
        self.assertGreater(relief(lambda r, c: 200 + 4 * abs(c - 100)).min(), 30)

    def test_corners_are_rounded_close_to_the_line_and_its_ends_stay(self):
        stairs = np.array([self.lnglat(*at) for at in ((10, 10), (10, 40), (40, 40), (40, 41))])
        smooth = streams.rounded(stairs)
        self.assertEqual((smooth[0].tolist(), smooth[-1].tolist(), len(smooth)), (stairs[0].tolist(), stairs[-1].tolist(), 6))
        moved = np.hypot(*(streams.world_px(smooth[1:2]) - streams.world_px(stairs[1:2])).T) * streams.metres_per_px(31.5)
        self.assertAlmostEqual(float(moved[0]), streams.ROUND_M, delta=0.5)

    def test_unknown_ground_is_no_fit(self):
        nothing = self.ground(lambda r, c: np.full(r.shape, streams.NO_DATA))
        self.assertTrue(np.isnan(self.above(nothing, 100)).all())

    def test_readings_cover_the_length_and_stay_on_their_line(self):
        a, b = [self.lnglat(100, 40), self.lnglat(100, 90), self.lnglat(100, 90)], [self.lnglat(20, 20), self.lnglat(60, 20)]
        s = streams.sample(np.array(a + b), np.array([0, 0, 0, 1, 1]))
        self.assertAlmostEqual(s.metres[s.line == 0].sum() / s.metres[s.line == 1].sum(), 50 / 40, places=2)
        self.assertLessEqual(s.metres.max(), streams.STEP_M)
        self.assertEqual(set(s.piece.tolist()), {0, 3})  # nothing for the repeated vertex or between the lines

    def test_a_short_exception_is_outvoted_but_not_by_the_next_line(self):
        flag, line = np.array([1, 1, 1, 0, 1, 1, 1] + [0] * 5, bool), np.array([0] * 7 + [1] * 5)
        self.assertEqual(streams.vote(flag, line, 5).tolist(), [True] * 7 + [False] * 5)

    def test_kept_pieces_make_runs_and_two_lines_never_join(self):
        # Vertices 0-3 and 4-6. A line's last vertex starts no piece, whatever its flag says.
        keep, line = np.array([1, 0, 1, 1, 1, 1, 1], bool), np.array([0, 0, 0, 0, 1, 1, 1])
        self.assertEqual(streams.runs(keep, line), [(0, 1), (2, 3), (4, 6)])

    def test_near_is_measured_in_metres(self):
        line = np.array([shapely.linestrings([[35.0, 31.0], [35.0, 32.0]])], dtype=object)
        degree = 111_320 * np.cos(np.radians(31.5))
        self.assertEqual(streams.near(np.array([[35 + 90 / degree, 31.5], [35 + 110 / degree, 31.5]]), line).tolist(), [True, False])

    def test_a_river_takes_its_direction_from_the_streams_or_else_from_the_ground(self):
        south = np.array([self.lnglat(100, 40), self.lnglat(100, 160)])
        flat, slope = self.ground(lambda r, c: np.full(r.shape, 50)), self.ground(lambda r, c: 200 - r // 2)
        none = (np.empty((0, 2)), np.empty(0, int))
        self.assertEqual([streams.flows_down(line, south, np.zeros(2, int), flat) for line in (south, south[::-1])], [1, -1])
        self.assertEqual([streams.flows_down(line, *none, slope) for line in (south, south[::-1])], [1, -1])
        self.assertEqual(streams.flows_down(south, *none, flat), 0)

    def network(self) -> bytes:
        """Two streams that meet and reach the Dead Sea; the first and the third share a name."""
        import struct
        lines = [[(35.0, 31.6), (35.1, 31.5)], [(35.2, 31.6), (35.1, 31.5)], [(35.1, 31.5), (35.1, 31.4)]]
        names = json.dumps([{"he": "א", "en": "Alef"}]).encode()
        out = b"HYN1" + struct.pack("<III", 3, 6, len(names)) + struct.pack("<4I", 0, 2, 4, 6) + struct.pack("<3i", 2, 2, -1) + struct.pack("<3i", 0, -1, 0)
        out += struct.pack("<9f", *range(9)) + bytes([2, 2, 2, 0]) + bytes([1, 1, 2, 0])
        return out + b"".join(struct.pack("<2i", round(x * 1e5), round(y * 1e5)) for line in lines for x, y in line) + names

    def test_the_network_is_read_and_followed_to_its_sea(self):
        import struct
        net = streams.parse_network(self.network())
        self.assertEqual((net.next.tolist(), net.order.tolist(), net.names[0]["en"]), ([2, 2, -1], [1, 1, 2], "Alef"))
        self.assertEqual(net.lnglat[5].tolist(), [35.1, 31.4])
        # Three cells: one on a stream, one straight to the Red Sea, one with nothing.
        lookup = b"HYL1" + struct.pack("<III", 3, 1, 0) + struct.pack("<ddd", 35.0, 32.0, 0.1) + struct.pack("<3i", 1, -2, -1)
        lookup += bytes(8) + bytes(8) + bytes([2, 3, 0, 0])
        self.assertEqual([streams.trace_destination(net, lookup, lng, 31.95) for lng in (35.05, 35.15, 35.25, 35.35)], [2, 3, 0, 0])
        with self.assertRaises(ValueError):
            streams.parse_network(b"HYL1" + bytes(40))

    def test_crumbs_are_told_by_what_they_hang_together_with(self):
        # Two pieces that meet, about 950 m each, and one of the same length alone.
        points = np.array([[35.0, 31.5], [35.01, 31.5], [35.01, 31.5], [35.02, 31.5], [35.1, 31.5], [35.11, 31.5]])
        metres = streams.joined_length([(0, 1), (2, 3), (4, 5)], points)
        self.assertEqual(np.round(metres, -2).tolist(), [1900, 1900, 900])

    def test_a_river_stops_at_a_lake_and_goes_on_behind_it(self):
        parts = streams.outside(np.array([[35.5, 33.0], [35.5, 32.0]]), [box(35.4, 32.4, 35.6, 32.8)])
        self.assertEqual(sorted(p.tolist() for p in parts), [[[35.5, 32.4], [35.5, 32.0]], [[35.5, 33.0], [35.5, 32.8]]])

    def test_a_name_in_the_middle_of_another_stream_is_mended(self):
        def names(*name):
            n = len(name)
            net = streams.Network(None, np.r_[1:n, -1], np.array(name), np.arange(n) + 1.0, None, None, None, [])
            return streams.unbroken_names(net).tolist()
        self.assertEqual(names(0, 0, 1, 1, 0), [0] * 5)
        self.assertEqual(names(0, 1, 1), [0, 1, 1])

    def test_a_name_is_written_along_all_its_segments(self):
        (coords, props, last), = streams.name_runs(streams.parse_network(self.network()), np.array([True, True, True]))
        self.assertEqual(coords.tolist(), [[35.0, 31.6], [35.1, 31.5], [35.1, 31.4]])
        self.assertEqual((props, last), ({"name": "Alef", "name_he": "א", "order": 2}, 2))
        self.assertEqual(len(streams.name_runs(streams.parse_network(self.network()), np.array([False, True, True]))), 1)


if __name__ == "__main__":
    unittest.main()
