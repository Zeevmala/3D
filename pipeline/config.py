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
OUT_DIR = os.environ.get("OUT_DIR", os.path.join(os.path.dirname(__file__), "..", "public", "data"))
