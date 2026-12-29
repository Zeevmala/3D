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
    spec.loader.exec_module(module)
    return module


arcgis = load("arcgis.py")
dem = load("02_dem_tiles.py")
tlv = load("03_tlv_heights.py")
trails = load("05_marked_trails.py")
fusion = load("06_fuse_heights.py")
build_report = load("build_report.py")
search = load("08_search_index.py")
names = load("10_names.py")

import numpy as np  # noqa: E402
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


class SurveyEdge(unittest.TestCase):
    """The survey ends on land in the neighbouring countries, and its last cells there can be far off."""

    def setUp(self):
        n = 260
        _, x = np.mgrid[0:n, 0:n].astype(np.float32)
        self.srtm = 500 + x  # a slope of one metre a cell
        self.survey = np.where(x < 130, self.srtm + 200 * np.clip((x - 60) / 70, 0, 1), np.nan).astype(np.float32)
        self.lon, self.lat = np.full((n, n), 35.75), np.full((n, n), 33.33)

    def step(self, a):
        g = np.abs(np.diff(a, axis=1))
        return float(np.max(g[:, 1:-1] - np.maximum(g[:, :-2], g[:, 2:])))

    def test_no_step_is_left_where_the_survey_ends(self):
        out = dem.compose(self.survey, self.srtm, self.lon, self.lat, {"kinneret": -210, "dead_sea": -430})
        self.assertGreater(self.step(np.where(np.isnan(self.survey), self.srtm, self.survey)), 150)
        self.assertLess(self.step(out), 1)
        np.testing.assert_allclose(out[:, 129], self.srtm[:, 129], atol=0.01)

    def test_the_fill_and_the_inside_of_the_survey_are_left_alone(self):
        out = dem.compose(self.survey, self.srtm, self.lon, self.lat, {"kinneret": -210, "dead_sea": -430})
        np.testing.assert_array_equal(out[:, 130:], self.srtm[:, 130:])
        np.testing.assert_array_equal(out[:, :30], self.survey[:, :30])

    def test_where_the_two_agree_the_survey_keeps_almost_all_of_its_cells(self):
        survey = np.where(np.isnan(self.survey), np.nan, self.srtm + 2)
        weight = dem.blend_weight(survey, self.srtm, np.isnan(survey))
        self.assertEqual(int((weight[0] > 0).sum()), dem.BLEND_CELLS[0])

    def test_a_shore_is_not_blended(self):
        sea = np.where(np.isnan(self.survey), 0, self.srtm)  # a cliff above the sea
        out = dem.compose(self.survey, sea, self.lon * 0 + 34.8, self.lat * 0 + 32.3, {"kinneret": -210, "dead_sea": -430})
        np.testing.assert_array_equal(out[:, :130], self.survey[:, :130])

    def test_neighbouring_tiles_see_the_same_blend(self):
        whole = dem.blend_weight(self.survey, self.srtm, np.isnan(self.survey))
        cut = 130 - dem.BLEND_CELLS[-1] + 40
        part = dem.blend_weight(self.survey[:, cut - dem.PAD if cut > dem.PAD else 0:], self.srtm[:, cut - dem.PAD if cut > dem.PAD else 0:], np.isnan(self.survey[:, cut - dem.PAD if cut > dem.PAD else 0:]))
        np.testing.assert_allclose(part[:, -(260 - cut):], whole[:, cut:], atol=1e-6)

    def test_distance_is_the_straight_line_up_to_its_limit(self):
        mask = np.zeros((40, 40), bool)
        mask[10, 10] = True
        d = dem.distance_to(mask, 12)
        self.assertAlmostEqual(float(d[13, 14]), 5, places=5)
        self.assertGreaterEqual(float(d[39, 39]), 12)

    def test_srtm_has_no_step_of_its_own_between_tiles(self):
        # A plane, cut into tiles: 20 m a source cell, so 10 m a cell once enlarged.
        real = dem.srtm_cells
        dem.srtm_cells = lambda z, x, y: np.tile(np.arange(256, dtype=np.float32) * 20 + x * 256 * 20, (256, 1))
        try:
            row = np.hstack([dem.fetch_srtm(12, 0, 5), dem.fetch_srtm(12, 1, 5)])[100]
            np.testing.assert_allclose(np.diff(row), 10, atol=0.01)
            np.testing.assert_allclose(dem.fetch_srtm(12, 0, 5, 40)[100, -40:], dem.fetch_srtm(12, 1, 5)[100, :40], atol=0.01)
        finally:
            dem.srtm_cells = real

    def test_the_golan_moves_only_when_it_is_out_of_place(self):
        near, far = np.full(9, 2.0), np.full(9, 15.0)
        self.assertTrue(dem.golan_is_displaced(far, near))
        self.assertFalse(dem.golan_is_displaced(near, far))
        with self.assertRaises(SystemExit):
            dem.golan_is_displaced(far, far)

    def test_the_golan_goes_east_and_north_and_the_rest_stays(self):
        from rasterio.io import MemoryFile
        from rasterio.transform import from_origin
        from rasterio.warp import transform
        z, x, y = 12, 2454, 1650  # across the meridian 35.69
        lon, lat = dem.lonlat_grids(z, x, y, 40)
        (w, e), (s_, n_) = transform("EPSG:4326", "EPSG:2039", [lon.min(), lon.max()], [lat.min(), lat.max()])
        cols, rows = int((e - w) / 10) + 200, int((n_ - s_) / 10) + 200
        grid = from_origin(w - 1000, n_ + 1000, 10, 10)
        north = np.repeat((grid.f - 10 * (np.arange(rows) + 0.5))[:, None], cols, axis=1) - s_
        with MemoryFile() as memory:
            with memory.open(driver="GTiff", height=rows, width=cols, count=1, dtype="float32", crs="EPSG:2039", transform=grid, nodata=np.nan) as out:
                out.write((north / 10).astype(np.float32), 1)  # height tells how far north a cell came from
            with memory.open() as src:
                plain = dem.warp_survey(src, z, x, y)
                put_back = dem.warp_survey(src, z, x, y, 0, dem.golan_block(src))
        lon, _ = dem.lonlat_grids(z, x, y)
        west, east = lon < 35.6895, lon > 35.6925
        np.testing.assert_array_equal(put_back[west], plain[west])
        # Moved north by 73 m, a cell holds what was 73 m further south.
        self.assertAlmostEqual(float(np.nanmean((put_back - plain)[east])), -7.3, places=1)
        self.assertTrue(np.isnan(put_back[(lon > 35.6903) & (lon < 35.6912)]).all())

    def test_the_arava_below_sea_level_is_land(self):
        at = lambda lon, lat: float(dem.flatten_sea(np.array([[-90.0]]), np.array([[lon]]), np.array([[lat]]))[0, 0])
        self.assertEqual(at(35.22, 30.65), -90)  # by Ein Yahav
        self.assertEqual(at(34.90, 32.82), 0)    # the sea off Haifa
        self.assertEqual(at(34.50, 31.70), 0)    # the sea off Ashkelon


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


class NamesOnTheGround(unittest.TestCase):
    def named(self, he=None, en=None, **row):
        common = [(k, v) for k, v in (("he", he), ("en", en)) if v]
        return {"names": {"primary": he or en, "common": common}, "class": "peak", **row}

    def test_a_height_is_shown_only_where_the_ground_agrees(self):
        peak = self.named("הר אביטל", "1204 Mt. Avital", elevation=1204, wikidata="Q1")
        self.assertEqual(names.landmark(dict(peak), lambda: 1199.0)["ele"], 1204)
        self.assertIsNone(names.landmark(dict(peak), lambda: 900.0)["ele"])
        self.assertIsNone(names.landmark(self.named("הר"), lambda: 900.0)["ele"])  # never guessed from the ground
        self.assertEqual(names.landmark(dict(peak), lambda: 1199.0)["name"], "Mt. Avital")

    def test_masada_stands_above_the_sea_by_63_metres(self):
        got = names.landmark(self.named("מצדה", "Masada", elevation=63, wikidata="Q26768870"), lambda: 55.0)
        self.assertEqual((got["name"], got["ele"], got["rank"]), ("Masada", 63, 0))

    def test_only_a_makhtesh_among_valleys_is_a_landmark(self):
        crater = names.landmark(self.named("מכתש רמון", "Ramon Crater", **{"class": "valley"}), lambda: 0.0)
        self.assertEqual((crater["name"], crater["kind"], crater["rank"]), ("Makhtesh Ramon", "crater", 0))
        self.assertIsNone(names.landmark(self.named("בקעת ארבל", **{"class": "valley"}), lambda: 0.0))

    def test_a_road_takes_the_number_of_its_ways(self):
        osm = lambda i: {"dataset": "OpenStreetMap", "record_id": f"w{i}@4"}
        refs = {1: "90", 2: "90;1", 3: "71", 4: "Old road"}
        self.assertEqual(names.number_of([osm(1), osm(2)], refs), "90")
        self.assertIsNone(names.number_of([osm(1), osm(3)], refs))  # two numbers: no claim
        self.assertIsNone(names.number_of([osm(4), osm(9)], refs))
        self.assertEqual(names.road_number("M51"), "M51")

    def test_parks_are_named_by_size_and_a_reserve_once(self):
        park = self.named("פארק", "Park", **{"class": "park"})
        self.assertIsNone(names.park_name(park, 2))
        self.assertEqual(names.park_name(park, 20)["kind"], "park")
        reserve = self.named("שמורת טבע הר מירון", **{"class": "nature_reserve"})
        self.assertEqual(names.park_name(reserve, 8493)["_minzoom"], 10)
        self.assertIsNone(names.park_name(self.named("שמורת טבע הר מירון הרחבה 4", **{"class": "nature_reserve"}), 900))
        two = [(names.park_name(reserve, ha), ha) for ha in (300, 8493)]
        self.assertEqual([g for _, g in names.one_per_name(two)], [8493])

    def test_of_two_spellings_the_first_is_drawn(self):
        both = self.named("מעלה חבר", "Ma'ale Hever;Maale Hever")["names"]
        self.assertEqual(names.overture.english_name(both), "Ma'ale Hever")
        self.assertEqual(names.overture.hebrew_name(both), "מעלה חבר")
        self.assertIsNone(names.overture.english_name(None))

    def test_a_place_carries_both_names_and_needs_only_one(self):
        row = self.named("סביון", subtype="locality", bbox={"xmin": 34.87, "ymin": 32.04}, **{"class": "town"})
        got = names.overture.place_props(row)
        self.assertEqual((got["name"], got["name_he"]), (None, "סביון"))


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


if __name__ == "__main__":
    unittest.main()
