#!/usr/bin/env bash
# Cut the extracted GeoJSONSeq into two PMTiles archives with tippecanoe (>= 2.17, for .pmtiles output).
#
#   base.pmtiles       z5-14  everything the map draws before buildings, one archive, one header request:
#       land_cover                                    z5-9     wide surround
#       water, places                                 z5-12    wide surround
#       landmarks, parks, park_names, road_refs       z7-12    (10_names.py)
#       waterways, forest_reserves, sub_basins        z8-12    (the last two only when 04_moag_layers.py has run)
#       roads (with kind=cycle bike tracks)           z6-14
#       trails                                        z8-14    (only when 05_marked_trails.py has run)
#   buildings.pmtiles  z13-14 building, building_part, with the fused height (06_fuse_heights.py)
#
# A layer inside base.pmtiles exists only up to its own maximum zoom. The map reads the archive through three
# sources with declared maximum zooms of 9, 12 and 14 (src/style.ts), so each layer is overzoomed past its own
# limit exactly as if it had its own archive. Read through one source it would vanish from the deeper tiles.
set -euo pipefail
cd "$(dirname "$0")"
WORK_DIR="${WORK_DIR:-../data-work}"
OUT_DIR="${OUT_DIR:-../public/data}"
SRC="$WORK_DIR/overture"
EXTRA="$WORK_DIR/sources"
TMP="$WORK_DIR/tiles"
mkdir -p "$OUT_DIR" "$TMP"
ATTR="Overture Maps; © OpenStreetMap contributors"

WIDE="29.5,26.8,40.6,35.8"          # keep in sync with config.py
BBOX="34.15,29.40,35.95,33.40"
CONTEXT="33.95,29.25,36.15,33.55"
T="tippecanoe --force --quiet --read-parallel"
PARTS=()

$T -o "$TMP/water.pmtiles" -l water -Z5 -z12 --clip-bounding-box="$WIDE" \
   --coalesce-densest-as-needed --simplification=4 -y class -y subtype "$SRC/water.geojsonl"
PARTS+=("$TMP/water.pmtiles")
$T -o "$TMP/land_cover.pmtiles" -l land_cover -Z5 -z9 --clip-bounding-box="$WIDE" \
   --coalesce --reorder --simplification=6 --drop-smallest-as-needed "$SRC/land_cover.geojsonl"
PARTS+=("$TMP/land_cover.pmtiles")
# Per-feature minzoom (set in 01_overture_extract.py) keeps minor roads and bike tracks out of low zooms.
$T -o "$TMP/roads.pmtiles" -l roads -Z6 -z14 --clip-bounding-box="$BBOX" \
   --coalesce --reorder --no-tile-size-limit --no-feature-limit "$SRC/segments.geojsonl"
PARTS+=("$TMP/roads.pmtiles")
# -r1: never thin points by density; label collision is the renderer's job.
$T -o "$TMP/places.pmtiles" -l places -Z5 -z12 -r1 --no-tile-size-limit --no-feature-limit "$SRC/places.geojsonl"
PARTS+=("$TMP/places.pmtiles")
# Names on the ground (10_names.py). Parks are drawn from z10, smoothed less than land cover: their edges are streets.
$T -o "$TMP/landmarks.pmtiles" -l landmarks -Z8 -z12 -r1 --clip-bounding-box="$CONTEXT" --no-tile-size-limit --no-feature-limit "$SRC/landmarks.geojsonl"
$T -o "$TMP/park_names.pmtiles" -l park_names -Z10 -z12 -r1 --clip-bounding-box="$CONTEXT" --no-tile-size-limit --no-feature-limit "$SRC/park_names.geojsonl"
$T -o "$TMP/parks.pmtiles" -l parks -Z10 -z12 --clip-bounding-box="$CONTEXT" --coalesce --reorder --simplification=2 --no-tile-size-limit "$SRC/parks.geojsonl"
$T -o "$TMP/road_refs.pmtiles" -l road_refs -Z7 -z12 --clip-bounding-box="$BBOX" --coalesce --reorder --simplification=6 --no-tile-size-limit "$SRC/road_refs.geojsonl"
PARTS+=("$TMP/landmarks.pmtiles" "$TMP/park_names.pmtiles" "$TMP/parks.pmtiles" "$TMP/road_refs.pmtiles")
# Rivers from z8, canals from z10, streams and wadis from z11 (per-feature minzoom). Names are not drawn.
$T -o "$TMP/waterways.pmtiles" -l waterways -Z8 -z12 --clip-bounding-box="$CONTEXT" \
   --coalesce --reorder --simplification=4 --no-tile-size-limit --no-feature-limit \
   -y subtype -y intermittent "$SRC/waterways.geojsonl"
PARTS+=("$TMP/waterways.pmtiles")

# Optional layers: built when their source file exists, and the map shows a toggle only for layers it finds.
if [[ -f "$EXTRA/forest_reserves.geojsonl" ]]; then
  $T -o "$TMP/forest_reserves.pmtiles" -l forest_reserves -Z8 -z12 --clip-bounding-box="$CONTEXT" \
     --simplification=4 --coalesce-smallest-as-needed -y name -y number "$EXTRA/forest_reserves.geojsonl"
  PARTS+=("$TMP/forest_reserves.pmtiles")
fi
if [[ -f "$EXTRA/sub_basins.geojsonl" ]]; then
  $T -o "$TMP/sub_basins.pmtiles" -l sub_basins -Z8 -z12 --clip-bounding-box="$CONTEXT" \
     --simplification=4 --no-tiny-polygon-reduction -y stream -y basin "$EXTRA/sub_basins.geojsonl"
  PARTS+=("$TMP/sub_basins.pmtiles")
fi
if [[ -f "$EXTRA/trails.geojsonl" ]]; then
  $T -o "$TMP/trails.pmtiles" -l trails -Z8 -z14 --clip-bounding-box="$CONTEXT" \
     --no-tile-size-limit --no-feature-limit "$EXTRA/trails.geojsonl"
  PARTS+=("$TMP/trails.pmtiles")
fi

BASE_ATTR="$ATTR; ESA WorldCover"
[[ -f "$EXTRA/forest_reserves.geojsonl" || -f "$EXTRA/sub_basins.geojsonl" ]] && BASE_ATTR="$BASE_ATTR; Ministry of Agriculture"
tile-join --force --no-tile-size-limit -o "$OUT_DIR/base.pmtiles" -n "Israel base map" -A "$BASE_ATTR" "${PARTS[@]}"

# Buildings: every footprint with all attributes at z14; z13 keeps geometry for the flat overview.
# The fused table also carries Tel Aviv's elevations above sea level; the map does not use them, so they stay out.
BUILDINGS="$SRC/buildings_fused.geojsonl"
BUILDING_PARTS="$SRC/building_parts_fused.geojsonl"
[[ -f "$BUILDINGS" ]] || { echo "run 06_fuse_heights.py first: $BUILDINGS is missing" >&2; exit 1; }
BUILDINGS_ATTR="$ATTR; Microsoft ML Buildings"
[[ -f "$EXTRA/tlv_buildings.geojsonl" ]] && BUILDINGS_ATTR="$BUILDINGS_ATTR; heights: Tel Aviv-Yafo Municipality"
$T -o "$TMP/building.pmtiles" -l building -Z13 -z14 --clip-bounding-box="$BBOX" \
   --no-tile-size-limit --no-feature-limit --no-tiny-polygon-reduction-at-maximum-zoom \
   -x tlv_base_elev -x tlv_roof_elev "$BUILDINGS"
$T -o "$TMP/building_part.pmtiles" -l building_part -Z13 -z14 --clip-bounding-box="$BBOX" \
   --no-tile-size-limit --no-feature-limit "$BUILDING_PARTS"
tile-join --force --no-tile-size-limit -o "$OUT_DIR/buildings.pmtiles" \
   -n "Israel buildings" -A "$BUILDINGS_ATTR" "$TMP/building.pmtiles" "$TMP/building_part.pmtiles"

ls -la "$OUT_DIR"
