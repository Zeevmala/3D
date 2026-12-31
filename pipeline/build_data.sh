#!/usr/bin/env bash
# The whole data build except terrain: Overture extract, the optional outside sources, height fusion, tiles, streams.
# The streams are measured against the terrain, so they are built only when OUT_DIR/terrain/12 is there.
# This is what .github/workflows/data.yml runs; it works the same on any machine that can reach the sources.
#
#   PUBLISH       optional sources allowed into the output, comma separated: trails, moag, tlv.
#                 Default: all three. A source left out is still downloaded and measured, so the run tests
#                 it, and is then removed before the tiles are cut, so nothing derived from it leaves the machine.
#   SUMMARY       file to append the Markdown report to (GitHub's step summary). Default: none, stdout only.
#   SKIP_EXTRACT  set to 1 to reuse an Overture extract already in data-work/overture.
#
# A source that cannot be downloaded is reported and skipped; the build goes on without it.
set -euo pipefail
cd "$(dirname "$0")"
export WORK_DIR="${WORK_DIR:-../data-work}"
export OUT_DIR="${OUT_DIR:-../public/data}"
PUBLISH="${PUBLISH-trails,moag,tlv}"
SUMMARY="${SUMMARY:-/dev/null}"
SOURCES="$WORK_DIR/sources"
mkdir -p "$SOURCES"

say() { echo "$*"; echo "$*" >> "$SUMMARY"; }
published() { [[ ",${PUBLISH// /}," == *",$1,"* ]]; }

declare -A FILES=(
  [tlv]="tlv_buildings.geojsonl"
  [moag]="forest_reserves.geojsonl sub_basins.geojsonl"
  [trails]="trails.geojsonl"
)
declare -A STEP=([tlv]="03_tlv_heights.py" [moag]="04_moag_layers.py" [trails]="05_marked_trails.py")
declare -A TITLE=(
  [tlv]="Tel Aviv-Yafo measured heights"
  [moag]="Ministry of Agriculture forest reserves and sub-basins"
  [trails]="OpenStreetMap marked trails"
)

if [[ "${SKIP_EXTRACT:-}" != "1" ]]; then
  python 01_overture_extract.py
fi

say "## Sources"
for source in tlv moag trails; do
  # Start clean, so a file left by an earlier run never passes for this run's download.
  for f in ${FILES[$source]}; do rm -f "$SOURCES/$f"; done
  if python "${STEP[$source]}"; then
    lines=0
    for f in ${FILES[$source]}; do lines=$((lines + $(wc -l < "$SOURCES/$f"))); done
    say "- ${TITLE[$source]}: downloaded, $lines features"
  else
    for f in ${FILES[$source]}; do rm -f "$SOURCES/$f" "$SOURCES/$f.part"; done
    say "- ${TITLE[$source]}: **could not be downloaded**, skipped"
    echo "::warning::${TITLE[$source]} could not be downloaded"
  fi
done

# Measure with everything that arrived, including sources that will not be published: the report holds
# counts and error statistics only, never a footprint or a single building's height.
python 06_fuse_heights.py
python build_report.py heights | tee -a "$SUMMARY"

removed=0
for source in tlv moag trails; do
  if ! published "$source"; then
    for f in ${FILES[$source]}; do
      if [[ -f "$SOURCES/$f" ]]; then rm -f "$SOURCES/$f"; removed=1; fi
    done
  fi
done
say ""
say "## Output"
say "Optional sources allowed into the output: ${PUBLISH:-none}"
if [[ "$removed" == "1" ]]; then
  # Fuse again without the removed sources, so the tiles hold nothing derived from them.
  python 06_fuse_heights.py
fi
./07_build_tiles.sh
python build_report.py archives "$OUT_DIR/base.pmtiles" "$OUT_DIR/buildings.pmtiles" | tee -a "$SUMMARY"
if [[ -d "$OUT_DIR/terrain/12" ]]; then
  python 09_streams.py
  python build_report.py streams | tee -a "$SUMMARY"
else
  say "- Streams: **not built**, there is no terrain in $OUT_DIR"
  echo "::warning::The streams were not built: no terrain in $OUT_DIR"
fi
