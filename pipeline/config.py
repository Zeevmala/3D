"""Shared settings for the data pipeline."""
import os

# Pinned so a build is reproducible. Overture prunes old releases from S3 after about two months;
# bump this (and rebuild) rather than reading "latest" at runtime.
OVERTURE_RELEASE = "2026-11-18.0"
OVERTURE_BUCKET = "overturemaps-us-west-2"

# west, south, east, north (WGS84). A plain box; it is not a statement about borders.
BBOX = (34.15, 29.40, 35.95, 33.40)

# Slightly larger box for terrain, water and land cover, so the map has context up to its pan limits.
CONTEXT_BBOX = (33.95, 29.25, 36.15, 33.55)

# Wide surround, low zoom only: lets the map zoom out to the whole country on a landscape screen
# without the terrain ending in a hard edge. Terrain here is SRTM up to WIDE_MAX_ZOOM.
WIDE_BBOX = (29.5, 26.8, 40.6, 35.8)
WIDE_MAX_ZOOM = 8

WORK_DIR = os.environ.get("WORK_DIR", os.path.join(os.path.dirname(__file__), "..", "data-work"))
# Extracted Overture layers as GeoJSONSeq (01 writes them, the tile build reads them).
OVERTURE_DIR = os.path.join(WORK_DIR, "overture")
# Raw downloads from the other sources (Tel Aviv, Ministry of Agriculture, OpenStreetMap trails).
SOURCES_DIR = os.path.join(WORK_DIR, "sources")
OUT_DIR = os.environ.get("OUT_DIR", os.path.join(os.path.dirname(__file__), "..", "public", "data"))

# --- Sources beyond Overture ---------------------------------------------------------------------------------

# Tel Aviv-Yafo municipal buildings (ArcGIS MapServer layer 513): measured roof and base elevations.
TLV_BUILDINGS_URL = "https://gisn.tel-aviv.gov.il/arcgis/rest/services/IView2/MapServer/513"
# max_height - min_height outside this range is a data error (a 0 m shed, a mast), not a building height.
TLV_HEIGHT_RANGE_M = (2.0, 400.0)

# Ministry of Agriculture open GIS (ArcGIS Online). Listed on data.gov.il under its open licence (credit required).
MOAG_SERVICES_URL = "https://services3.arcgis.com/Fqk0gVrfcnumlR5m/arcgis/rest/services"
# Forest reserves are republished under a dated name (Forest_Reserves_October_2025); match by prefix, newest wins.
MOAG_FOREST_RESERVES_PREFIX = "Forest_Reserves"
MOAG_SUB_BASINS_SERVICE = "תת_אגני_ניקוז"

# Marked trails: OpenStreetMap route relations through the Overpass API (first server that answers).
OVERPASS_SERVERS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

# Streams derived from Copernicus GLO-30 by Zeevmala/3D-hydrology, as its site publishes them. The files are rebuilt
# monthly under the same address, so 09_streams.py checks them against their own manifest and measures them again.
HYDROLOGY_URL = "https://zeevmala.github.io/3D-hydrology/data/"
# A stream lies on the valley floor when the ground beside it is at most this much lower: half the 5 m interval of the
# contours the terrain is made from, which is as fine as that terrain can tell.
VALLEY_TOLERANCE_M = 2.5
# The share of stream length, inside the area below, that must pass. Under it nothing is written.
VALLEY_MIN_SHARE = 0.90
# Rivers whose water may be drawn moving: flow all year is documented (docs/brain/DECISIONS.md, 2026-12-29). A missing
# `intermittent` tag is not enough: the Arava stream and Wadi Ruqqad have none either.
PERENNIAL_RIVERS = (
    "River Jordan", "Nahal Dan", "Nahal Hermon", "Nahal Snir (Hatsbani)", "Yarmuk River", "Nahal Yarmukh",
    "Zarqa River", "Nahal Yarkon", "Nahal Alexander",
)

# --- Building height fusion ----------------------------------------------------------------------------------

# Sources in priority order: the first one that has a value for a building wins.
# "osm" is an explicit OSM height tag, "osm-floors" a floor count times METRES_PER_FLOOR.
HEIGHT_LADDER = ("osm", "osm-floors", "tlv-513-2019")
METRES_PER_FLOOR = 3.2
# A footprint takes a measured height only from a municipal footprint that covers at least this share of it.
TLV_MIN_OVERLAP = 0.5

# Expected error of a height by source, metres (one standard deviation). ASSUMED until calibrated: run
# 06_fuse_heights.py with Tel Aviv data and replace these with the residuals it reports against the measured heights.
def height_error_m(source: str, height: float) -> float:
    if source == "tlv-513-2019":
        return 1.0                              # photogrammetric roof minus base; the survey's own accuracy is unpublished
    if source == "osm":
        return max(2.0, 0.10 * height)          # hand-entered tag, often a published architectural height
    if source == "osm-floors":
        return max(1.6, 0.15 * height)          # storeys run about 2.8 to 4 m; plus half a storey of roof structure
    raise ValueError(source)
