#!/usr/bin/env bash
# Cut the extracted GeoJSONSeq into PMTiles archives with tippecanoe (>= 2.17, for .pmtiles output).
#   land_cover.pmtiles  z5-9      water.pmtiles  z5-12      places.pmtiles  z5-12
#   roads.pmtiles       z6-14     buildings.pmtiles (building, building_part)  z13-14
# One archive per maximum zoom on purpose: the renderer overzooms a source past its own maxzoom,
# but a layer merged into an archive with a deeper maxzoom simply goes missing in the deeper tiles.
set -euo pipefail
cd "$(dirname "$0")"
WORK_DIR="${WORK_DIR:-../data-work}"
OUT_DIR="${OUT_DIR:-../public/data}"
SRC="$WORK_DIR/overture"
TMP="$WORK_DIR/tiles"
mkdir -p "$OUT_DIR" "$TMP"
ATTR="Overture Maps; © OpenStreetMap contributors"

WIDE="29.5,26.8,40.6,35.8"          # keep in sync with config.py
BBOX="34.15,29.40,35.95,33.40"
T="tippecanoe --force --quiet --read-parallel"

$T -o "$OUT_DIR/water.pmtiles" -A "$ATTR" -l water -Z5 -z12 --clip-bounding-box="$WIDE" \
   --coalesce-densest-as-needed --simplification=4 -y class -y subtype "$SRC/water.geojsonl"
$T -o "$OUT_DIR/land_cover.pmtiles" -A "ESA WorldCover via Overture Maps" -l land_cover -Z5 -z9 --clip-bounding-box="$WIDE" \
   --coalesce --reorder --simplification=6 --drop-smallest-as-needed "$SRC/land_cover.geojsonl"
# Per-feature minzoom (set in 01_overture_extract.py) keeps minor roads out of low zooms.
$T -o "$OUT_DIR/roads.pmtiles" -A "$ATTR" -l roads -Z6 -z14 --clip-bounding-box="$BBOX" \
   --coalesce --reorder --no-tile-size-limit --no-feature-limit "$SRC/segments.geojsonl"
# -r1: never thin points by density; label collision is the renderer's job.
$T -o "$OUT_DIR/places.pmtiles" -A "$ATTR" -l places -Z5 -z12 -r1 --no-tile-size-limit --no-feature-limit "$SRC/places.geojsonl"

# Buildings: every footprint with all attributes at z14; z13 keeps geometry for the flat overview.
$T -o "$TMP/building.pmtiles" -l building -Z13 -z14 --clip-bounding-box="$BBOX" \
   --no-tile-size-limit --no-feature-limit --no-tiny-polygon-reduction-at-maximum-zoom "$SRC/buildings.geojsonl"
$T -o "$TMP/building_part.pmtiles" -l building_part -Z13 -z14 --clip-bounding-box="$BBOX" \
   --no-tile-size-limit --no-feature-limit "$SRC/building_parts.geojsonl"
tile-join --force --no-tile-size-limit -o "$OUT_DIR/buildings.pmtiles" \
   -n "Israel buildings" -A "Overture Maps; © OpenStreetMap contributors; Microsoft ML Buildings" \
   "$TMP/building.pmtiles" "$TMP/building_part.pmtiles"

ls -la "$OUT_DIR"
