# 3D — a 3D map of Israel (POC)

**Live map:** [zeevmala.github.io/3D](https://zeevmala.github.io/3D/)

Terrain and extruded buildings for the whole country, rendered in the browser from open data.
A static site: no backend, no API keys, and no third-party tile service at runtime.

![Tel Aviv](docs/tel-aviv.png)
![Dead Sea from above Masada](docs/dead-sea.png)

## Run

```bash
npm install
npm run data:pull  # fetches the built map data (the `data` branch) into public/data
                   # `npm run data:pull -- <branch>` fetches data staged on another branch
npm run dev        # http://localhost:5173
npm run build      # typecheck + static build in dist/
npm test           # unit tests (Node 22.18+)
npm run budget     # after a build: fails if startup code grows past budget.json
npm run render-check  # after a build: draws four views in a browser, fails if one is blank or over bench/budget.json
npm run picture-check # after a build: draws the same views from this branch and from main, fails if one changed unannounced (docs/scorecard.md)
npm run poster     # after a build: takes the picture shown while the map loads; run it when the opening view changes
npm run score      # after a build: the plan's numbers, one per step (docs/scorecard.md); `-- --only drags,tags` for some of them
npm run portraits  # after a build: the pictures the map is graded by, and the ten maps it is measured against (docs/scorecard.md)
npm run bench      # measures frame rate, load and memory on this computer, then on a phone (docs/scorecard.md)
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`, which builds the app and
adds the `data` branch under `data/` (enable once under Settings → Pages → Source: GitHub Actions).

The URL hash is `#zoom/lat/lng/bearing/pitch`, so any view is a shareable link. `?lang=he`
switches the interface and the place labels to Hebrew.

## Tools

Every tool is its own chunk, fetched with `import()` the first time it is used (`src/tools/`). None of
them is in the startup budget; only the buttons are.

| Tool | What it does | Where the answer comes from |
|---|---|---|
| Click-for-info | Click the map: ground elevation, coordinates, the building's height and its source, and the road, stream, land cover or optional-layer feature under the click. | One feature query per click, on layers that are switched on, in a 10 px box. Nothing is fetched. |
| Search | Place names in Hebrew and English, in a box on the map that stays when the panel is folded. | `public/search-index.json` (about 80 KB compressed), fetched when the box first gets focus. No geocoder, so no street addresses. |
| Streams and rain trace | An optional layer: streams drawn in tiers by their Strahler order while the rest of the map steps back. A click then follows the rain of that place to its sea, with the distance and the streams on the way. Water moves on that path and on rivers that flow all year; a button stops it. | `streams/` in the map data (`pipeline/09_streams.py`), fetched when the layer is first switched on; the 6 MB behind the trace at the first click. |
| Measure & profile | Click to draw a line: geodesic length; click the first point to close it: area in m², dunam and km²; an elevation profile with lowest, highest, climb and descent. Closing the card keeps the line for the next time; Clear empties it. | Length by Vincenty's formula on WGS84, area on the authalic sphere. Heights are read from the terrain tiles themselves (`src/tools/dem.ts`), which come from the browser's cache when the map has drawn them. |
| Import track | A GPX or GeoJSON file is drawn on the terrain and gets the same length and profile. | Read in the browser. The file is not uploaded anywhere. |
| Sun | A date and an hour turn the sky and the light on the buildings to the sun's direction. From zoom 15 buildings cast shadows. A time left on shows under the search box, with a button that ends it. The relief keeps its lamp in the north-west, because shading lit from the south reads inside out. | NOAA's solar position equations, for the centre of the view, in Israel time. A shadow is as long as its building's height is right, and most heights are the 9 m default. Hills cast none. |
| Explore | One button or `E`. A left or one-finger drag turns and tilts around a ring on the ground, a right drag slides it, `W A S D` glide it, the wheel zooms to it; on a phone two thumb pads do the same. A click on a building opens its details and flies the ring there. | The map's own camera, see below. |
| Tour | The camera flies through the preset views; any touch of the map stops it. | `PRESETS` in `src/config.ts`. |
| Share | A link to the view, a share sheet where the device has one, and an `<iframe>` snippet. | The address itself, see below. |
| Save image | A PNG of the view with the data credits written into it. | The map's own frame. |

**The address is the view.** MapLibre keeps the camera in the hash. The layer toggles and the sun time
are kept in the query, and the address bar is rewritten as they change:

```
?layers=buildings,labels,bike   the layers that are on (left out while they are the defaults)
&sun=2026-06-21T14:30           the sun slider's date and time, Israel wall time
&embed=1                        hide the panels, for an iframe; the map then zooms on Ctrl + scroll or two fingers
&lang=he                        Hebrew interface and place labels
&mode=explore                   Explore mode is on
&ui=0                           the map alone, with a handle that brings the interface back
&quality=high                   auto, high, low or off; read from a link, never written by the app
#15.2/32.0745/34.7895/-25/62    zoom/lat/lng/bearing/pitch
```

`year=` is reserved for the aerial photo year and is carried through unchanged; nothing sets it yet.
Anything in the query that is not exactly what the app writes is ignored (`src/tools/viewstate.ts`).

**Limits worth knowing.** The profile's heights are the terrain tiles' heights: 1 m steps, about 16 m
between samples at zoom 12, coarser for a line long enough to cross more than 16 tiles, and two vertical
references that are not converted (see "Things that are not obvious"). Climb and descent count only
changes of 3 m or more, so they read lower than a GPS watch on rolling ground. A GeoJSON file in Israel
grid coordinates is refused, not reprojected. Search finds places, neighbourhoods included, and nothing
else.

## Architecture

| Concern | Choice | Why |
|---|---|---|
| Engine | MapLibre GL JS 6.x | Open source, native terrain + `fill-extrusion`. Enough for 2.5D; see the roadmap for where it stops being enough. |
| Close-up buildings | three.js in a MapLibre custom layer, from zoom 15 | MapLibre's own extrusions are one flat colour each and cannot cast shadows (checked in 6.23). Loaded on first use. |
| Terrain | Own Terrarium tiles from the Survey of Israel 5 m contour layer (10 m DEM by omap.org.il) | Current and far more detailed than 30 m SRTM, which is used only outside the survey area. |
| Buildings, water, land cover, roads, places | Own PMTiles cut from a pinned Overture Maps release | No dependency on someone else's tile hosting; only the attributes the map uses. |
| Labels | English from the base tiles; in the Hebrew interface, Hebrew from `public/search-index.json`. Four seas and lakes are named in `src/style.ts`. Rubik via the style's `font-faces` | No glyph server. The tiles carry English names only. A place with no Hebrew name keeps its English one. |
| Build/hosting | Vite + TypeScript, GitHub Pages; data on an orphan `data` branch | Keeps ~350 MB of binaries out of `main`'s history. |

```
src/         the web app (style.ts is the map style; config.ts holds extents and presets)
pipeline/    builds the data, in this order
  01_overture_extract.py   bbox extract from Overture GeoParquet on S3 -> slim GeoJSONSeq
  02_dem_tiles.py          Survey of Israel DEM (+ SRTM surround) -> Terrarium z/x/y tiles
  03_tlv_heights.py        Tel Aviv-Yafo measured building heights (municipal layer 513)       optional
  04_moag_layers.py        forest reserves and drainage sub-basins (Ministry of Agriculture)   optional
  05_marked_trails.py      marked hiking and cycling trails (OpenStreetMap, through Overpass)  optional
  06_fuse_heights.py       one height, height_source and height_error per building
  07_build_tiles.sh        tippecanoe -> base.pmtiles and buildings.pmtiles
  08_search_index.py       Hebrew and English place names -> public/search-index.json (committed to main)
  09_streams.py            derived streams, cut down to the valleys of our own terrain -> streams/
  build_data.sh            steps 01, 03 to 07 and 09 in one go, with a report; what the "Build map data" workflow runs
scripts/     pull-data.mjs for local development
bench/       the benchmark and the render check; nothing in it is part of the published app
tests/       npm test (app) and python -m unittest discover -s tests -p "test_*.py" (pipeline)
```

### Rebuilding the data

Needs Python 3.11+, [tippecanoe](https://github.com/felt/tippecanoe) ≥ 2.17 and the DEM GeoTIFF
from [omap.org.il/help#dem](https://omap.org.il/help#dem). On Windows run it under WSL (tippecanoe has no Windows build).

```bash
pip install -r pipeline/requirements.txt
python pipeline/01_overture_extract.py                       # ~2 min, 3.25 M buildings
python pipeline/02_dem_tiles.py israel-dem-10m-itm.tif       # ~5 min
python pipeline/03_tlv_heights.py                            # optional, see below
python pipeline/04_moag_layers.py                            # optional
python pipeline/05_marked_trails.py                          # optional
python pipeline/06_fuse_heights.py                           # ~30 s
pipeline/07_build_tiles.sh                                   # ~5 min
python pipeline/09_streams.py                                # ~1 min; after every change of the terrain
```

Steps 03 to 05 each download one outside source into `data-work/sources/`. Skip any of them and the build
still works: the buildings keep their OpenStreetMap heights only, and the map offers a layer toggle only for
the layers it finds in `base.pmtiles`. Step 03 reads the Tel Aviv-Yafo municipal map server; whether tiles
derived from it are published is an open decision (see the roadmap).

**Or let GitHub build it.** The "Build map data" workflow (`.github/workflows/data.yml`) runs
`pipeline/build_data.sh` on GitHub's machines: everything above except the terrain, which it takes from the `data` branch
to measure the streams against. Start it from the Actions
tab. Its `publish` field lists the optional sources allowed into the result (`trails`, `moag`, `tlv`; default
`trails`); a source left out is still downloaded and measured, so the run's summary reports on it, but it is
removed before the tiles are cut. The result is staged as one commit on top of `data`, on the branch named in
the `branch` field (default `data-staging`). To publish it, fast-forward `data` to that branch and run the
Pages workflow. On a pull request that touches the pipeline the workflow does a dry run and keeps nothing.

Output goes to `public/data/`; commit it to the `data` branch to publish. The Overture release is
pinned in `pipeline/config.py`.

Two build products are kept in `main`: the street names (`scripts/build-streets.py`, see "The street sign has
its own names") and the search index. For the index, `python pipeline/08_search_index.py` (a few
seconds; needs the pipeline's Python requirements and network access to Overture) rewrites `public/search-index.json`,
one place per line so a rebuild reads as a diff. It is 230 KB, changes only when the Overture pin does,
and this way it deploys together with the code that reads it. Re-run both when the pin is bumped. Overture removes releases from S3 after about two months, so a
rebuild later means bumping the pin, which is a deliberate act rather than a silent runtime change.

### Things that are not obvious

**One base archive, read through three sources.** Layers have different maximum zooms (land cover 9,
water and places 12, roads 14). The renderer overzooms a source past its own maximum, but a layer merged
into a deeper archive just disappears from the deeper tiles. So `base.pmtiles` holds every layer up to its
own maximum zoom, and the style reads it through three sources with declared maximum zooms of 9, 12 and 14
(`src/style.ts`): one file and one header request, with each layer overzoomed as if it had its own archive.
At low zoom the three sources ask for the same tile, and `src/tiles.ts` makes that a single download.
Buildings stay in their own archive because it is added only on demand.

**The colours each say one thing.** Land is paper by the sea and ochre in the hills; the rose is ground below sea
level. It leans to blue, not to orange, or a reader who does not tell red from green would take the Dead Sea shore for a
hilltop; `tests/colour.test.mjs` keeps the two apart. Green is only ever land cover, never height. Land, water, roads and ink come from the Cartowolf light map. The
relief is lit by one lamp from the north-west, with violet-grey shadows.
City ground darkens towards zoom 15 so that sunlit buildings stand out from it. After changing the look of the
opening view, run `npm run poster`.

**A fill layer also fills lines.** The water tiles hold the centre-lines of rivers and canals beside the lakes, and
MapLibre closes an open line into a shape when a `fill` layer reads it. Without the polygon filter on the `water`
layer the Nile Delta floods and the Yarkon becomes a lake.

**Names are ranked by population, not by the word in the data.** OpenStreetMap calls Ashdod a town. English names
use the population in the tiles. The Hebrew ones come from the search index, which carries only an order, so
`src/style.ts` cuts its tiers by position in that file; a test fails if a rebuilt index moves them.

**The sea is patched outside the tiles.** The water tiles stop at 29.5 E and 35.8 N, but a wide window sees further.
`public/sea-beyond.json` (`scripts/build-sea.py`) fills the gap, coarsely, below zoom 9. Widening the ocean in the
pipeline would replace it.

**The archives are recognised by size, and their address names the release.** GitHub Pages serves one file under several
ETags, `"<time>-<size>"`, because its servers disagree on the time. The PMTiles reader took that for a changed file and
gave tiles up, above all in Chrome on Windows, where it reads past the browser's cache. `src/archive.ts` compares the size
alone. The Pages build adds the `data` branch's commit to every data address (`?v=`, `VITE_DATA_VERSION`), so a new release
is never mixed with cached pieces of the old one. It is a query and not a folder on purpose: a page still open from before a
release keeps working, because the old address goes on answering and the new size makes the reader start over.

**Two resolutions of terrain.** Zoom 9-12 tiles cover Israel and its close surroundings; zoom 5-8
tiles cover a much wider box so a landscape screen can show the whole country without the relief
ending in a hard edge. Outside the detailed box the renderer asks for deeper tiles, gets a 404,
and falls back to the zoom-8 parent. Those 404s are expected.

**The sea mask is geographic, not by elevation.** SRTM carries sea-floor bathymetry, and the
Jordan Rift is legitimately below sea level (Dead Sea about -430 m, Kinneret about -210 m), so
"everything below 0 m is sea" is wrong. `02_dem_tiles.py` flattens negative SRTM cells only
outside a box around the rift.

**Lake surfaces come from the survey, not from SRTM.** The survey DEM has no value over the
Kinneret and the Dead Sea. They are filled flat at the lowest surveyed shore elevation, so the
Dead Sea sits at today's level rather than the year-2000 SRTM level about 20 m higher.

**Two vertical references, neither converted.** Inside the survey area, elevations are the heights
of the Survey of Israel's contour layer, taken here to be Israeli national orthometric heights; omap's
download page says only "metres above sea level" and names no vertical datum. Outside it, the SRTM
fill is on the EGM96 geoid. `02_dem_tiles.py` has no geoid step: both go into one tile set as they
come, rounded to 1 m, and on its next run it writes this into the `description` of
`terrain/tilejson.json`. Buildings are drawn as height above ground on that surface, so the map
compares no absolute elevation across the two references today. The step this leaves where the two
sources meet is under "Known limits".

**A stream is drawn once, and only where this map's ground bears it out.** The streams come from another elevation model
(Copernicus GLO-30, through [3D-hydrology](https://github.com/Zeevmala/3D-hydrology)), so a line can lie beside its valley here. `pipeline/09_streams.py`
reads our terrain across every stream, each 25 m along it, and keeps a stretch when no ground on its own valley's cross-section is more
than 2.5 m lower, half the interval of the contours our terrain is made from. That holds for 92% of the length, and for 90%
where the ground is uneven enough to tell. On flat ground (21% of the length) the test passes everything and proves nothing, so
there a stream of 10 km² or more must have an OpenStreetMap line within 100 m. Where a derived stretch is left out, the
OpenStreetMap line stays; where it is drawn, the OpenStreetMap line goes. The build stops if under 90% passes or if a known place
drains to the wrong sea. In a trace, the stretches that failed are dashed and still.

**Moving water is a layer of its own and not stepped dashes.** For every new dash pattern MapLibre lays the line's tiles
out again and redraws all that lies on the terrain (read in the source of 6.22). `src/tools/flow-layer.ts` draws streaks in a
custom layer instead, which only repaints: about 30 times a second while water is in view, and not at all when none is, when the
layer is off, when the tab is hidden or when the water is paused. It starts paused where the system asks for less motion.
Rivers that may move are a list (`PERENNIAL_RIVERS` in `pipeline/config.py`), because the open map leaves the tag for
seasonal water off rivers that are dry most of the year.

**Explore mode drives the camera through one endless animation.** A `jumpTo` a frame would fire `moveend` a frame, and
MapLibre writes the address then. `src/tools/explore.ts` starts one `easeTo` that never finishes and replaces its camera
on every frame through `setTransformCameraUpdate`, so a glide has one `moveend`, when it stops. The same hook sets the
height the camera takes for the ground: MapLibre ties it to the terrain, whose steps would shake the view, and here a
spring follows it, looking ahead by its own lag. The camera's arithmetic is `src/tools/explore-core.ts`, with no map in
it. MapLibre's own mouse, finger and key handlers are off meanwhile, and the tilt stops at 72 degrees.

**Startup is kept small on purpose.** The buildings archive is added to the map only when the camera
reaches zoom 12 (`src/buildings.ts`), so the national view doesn't fetch its header. The scale bar is computed
from zoom and latitude (`src/scale.ts`) instead of MapLibre's ScaleControl, which reads the depth buffer
back from the GPU on every move when terrain is on. Hover runs at most one feature query per frame, and none
below zoom 14; a click runs one query for click-for-info, on visible layers only. `npm run budget` (also in CI and the Pages build) fails if the gzip size of
`index.html`, its scripts and styles, the MapLibre worker and what these import passes `budget.json`, or if there are more of
those files than it allows (each is a request before the first frame). Tools load with `import()` so they
stay outside that budget (`src/tools/`, wired in `src/ui.ts`); the optional layers (`src/overlays.ts`) do the
same, and each adds its source only when it is first switched on.

**MapLibre is built from its source.** Its npm package holds two bundles that need nothing else, one for the page and
one for the worker that prepares tiles, and each carries its own copy of what both use. `scripts/maplibre-once.ts`
builds them from the source in the same package instead, so the common part is one file (`maplibre-gl-shared`) that the
page and the worker both import. That took startup from 471.7 to 351.0 KB, for one more request. MapLibre's own compiler
setting for class fields is kept, because the usual one would wipe values its classes inherit. In an iframe with
`sandbox` the worker starts from one line that imports it by full address. File names carry
a hash of their content, so an old worker never meets a new common part. `npm run dev` still uses the package's
bundles, so after a MapLibre upgrade run `npm run render-check`, which draws the build.

**Two drawings of the same buildings.** From zoom 15 the buildings are drawn by `src/closeup/`, a three.js layer in
MapLibre's own canvas, from the same tiles. The plain extrusions stay in the style at zero opacity: MapLibre skips
drawing them but still answers which building is under the pointer, and they return at once if the close-up layer
cannot run. Tiles nearer than 3 km to the camera are drawn in detail from z14, further ones from z13, and tiles that
leave the view are dropped, all but the last six. Buildings stand on the ground MapLibre draws: it renders its
terrain heights into a texture for us, and our shader reads it. `src/closeup/attributes.ts` is the only place that
knows the property names, so measured heights or a `year_built` show as soon as the data carries them.

**Building tiles do not thin out with distance.** MapLibre takes coarser tiles further from the camera. The buildings
archive has none below zoom 13, and blocks need zoom 14, so the city used to end on a straight line. `buildingTileZoom` in
`src/buildings.ts` replaces that rule for this one source: full depth up to a reach, then nothing. A steep view at zoom 13
still loses its far footprints, because each of those tiles is a download and Masada has none to spare.

**Shadows are pictures taken from the sun.** `src/closeup/cascades.ts` cuts the view into three slices by distance
and draws the buildings' depth as seen from the sun for each, side by side in one texture; walls, roofs and a
see-through sheet over MapLibre's ground then look up whether something stands nearer to the sun. The map's light is
the one place the sun is kept: the slider writes it (`src/tools/sun.ts`) and the close-up layer reads it. With no sun
time set, buildings are lit by a fixed September afternoon (`DEFAULT_LIGHT` in `src/style.ts`), the plain extrusions
and the close-up ones alike, so no lit wall changes sides at zoom 15. A shadow thrown south at noon would look wrong
to anyone who lives there. Only the relief is lit from the north-west, by the mapmaker's convention, and it stays so
when the sun slider moves.

**Facades are drawn, not photographed.** `src/closeup/facade-art.ts` paints eleven patterns with rectangles when the
close-up layer starts, so nothing is downloaded and there is no licence to track (they are original and CC0).
`src/closeup/facades.ts` picks one per building from its use, floors and, once published, `year_built`. They illustrate
a type of building and are no record of the real one. A building of unknown height always gets the plain pattern in
grey. "Plaster" in the panel turns them off at every zoom and colours the buildings by height, as the legend
then explains.

**The city has one set of colours, on both sides of zoom 15.** The plain blocks wear the plaster, the grey and the office
glass of the close-up city, as one colour each (`src/style.ts`), and MapLibre darkens the foot of their walls. The two
are lit by different shaders, so the match is measured, not derived: after touching a colour or a light on either side,
run `npm run score -- --only jump,dark`. Shadows on the ground multiply what they fall on by a pale violet, so a road in
shade stays lighter than the ground beside it.

**Quality.** `src/quality.ts` holds the steps: pixels per CSS pixel, shadow size, and how far buildings are drawn. Auto
starts high and steps down when the middle frame of a run on the move takes over 36 ms, never up again in that visit
(`src/closeup/governor.ts`). Off keeps the plain blocks and downloads no close-up code. `?quality=high` in the address
overrides the panel. Edge smoothing (four samples a pixel) can only be asked for when the canvas is made, so a change
of quality reaches it at the next load.

**The street sign has its own names.** The road tiles carry none, so `scripts/build-streets.py` cuts
`public/streets-tlv.json` from Overture's road segments (OpenStreetMap names) for Tel Aviv-Yafo and its neighbours. It is
fetched on arrival at zoom 15. Names in the road tiles would let the sign cover the country.

**A picture comes first.** `index.html` shows `public/poster-home.webp`, taken from the opening camera, until the map can
take its place. The opening camera depends on the window, so the page works it out ahead of the map and lays the picture
over it with one projective transform; the render check fails if the two differ. A link to another view has no picture.

**The pan limit is also a zoom limit.** MapLibre keeps the viewport inside `maxBounds`, so a tight
box around a tall, narrow country stops a wide screen from zooming out far enough. That is the
reason the wide surround exists.

**The interface can be hidden whole.** `H` or the crossed eye under the zoom buttons sets the class `bare` on `<html>`
(`src/interface.ts`); the credits stay, as the data's licences ask. `?` lists the keys. Esc does one thing a press: it stops a camera flight, or else closes what is open.
Keys are read by their place on the keyboard as well as by letter, because `H` types another letter in a Hebrew layout.

**The source details open on a click.** The credits in the corner start closed behind their icon, with a short
"© OpenStreetMap" beside it (`#osm-credit`) that never needs a click; opening the details puts it away, because they
carry it too. Neither goes with the interface (`H`) or in an embed.

**The pointer is an open cross.** `src/pointer.css` draws it: open at rest, a red centre while a tool takes clicks,
a ring over a building. A map held by hand shows the closed hand. `ui.ts` writes only the state, on
`#map[data-pointer]`. Touch screens and high-contrast settings keep the system's own. It loads after the first frame
with the 2D / 3D button (`src/pointer.ts`, started by `src/interface.ts`), so the browser's pointer shows until then.

**The panel is on the right in both languages, and it folds.** `#panel` is pinned with physical `right`, so
the text direction turns its contents and not its side; the zoom buttons stand top left. Its button
(`#panel-toggle`) collapses it to that button alone, and every section is a `<details>` under its heading.
Whether the panel is open is written on `<html data-panel>` by the script in `index.html` before the panel
is on screen: folded on a first visit and always on a phone, otherwise as the visitor left it (`src/panel.ts` keeps the panel's
state and the open sections in `localStorage`). Nothing around the map may end up under the panel: its
height stops short of the credits (`--below`), cards, the readout and the street sign centre on the part
of the map it leaves free (`--ps`), an info popup beside it opens to the left of the click
(`src/tools/info.ts`), and on a phone the panel folds when a tool or a popup opens. The opening view pads
the right side in the map (`viewPadding`) and in the picture shown first (`index.html`) alike.
`npm run layout-check` measures all of it in a browser, in both languages at three widths, and CI runs it.

## Known limits (read before trusting the picture)

- **Most building heights are a placeholder.** 37,299 of 3,253,443 footprints (1.1%) carry a
  height or floor count, all from OpenStreetMap. The rest are drawn at a flat 9 m in grey; with height
  colours on, coloured buildings are the ones with real data. Closing this gap is the main work ahead.
- **The terrain is interpolated from 5 m contours**, so features under 5 m of relief are absent,
  and tiles stop at zoom 12 (about 16 m per pixel) to stay within what GitHub Pages hosts well.
- **The terrain can step by one to three metres where survey data meets the SRTM fill.** The two are on
  different vertical references and neither is converted. At 13 benchmarks published by Steinberg and
  Tuchin (FIG Working Week 2009), Israeli levelled heights differ from EGM96 heights by -1.65 to
  +1.19 m, and EGM2008 minus EGM96 runs from -1.4 m along the Dead Sea to +2.5 m on the Egypt border
  (computed on rough border lines). The two elevation models also disagree regionally: where both
  exist, on ground gentler than 5 degrees, survey minus SRTM as shipped has tile medians from -2.0 to
  +2.6 m on eight zoom-12 sample tiles outside cities, and SRTM reads 2.8 and 4.6 m above the survey
  terrain on two Tel Aviv tiles. Moving the fill from EGM96 to EGM2008 is an open option; it narrows
  the eight medians only to -1.7 to +2.1 m, so it would reduce the step, not remove it. Swapping the
  fill to Copernicus GLO-30 is not a fix either: it differs from SRTM by -3.2 to +1.2 m on the same
  tiles. Figures computed 22 December 2026 with the NGA EGM96 and EGM2008 grids from PROJ-data.
- **In the English interface, labels exist only where the source has an English name**: about 1,300
  localities and 1,150 neighbourhoods in Israel. There, places mapped only in Hebrew or Arabic are unlabelled.
- **The streams are flow paths computed from an elevation model**, not a survey of channels. Ditches, culverts and
  diversions are not in it. In the Golan only about half of the length fits our terrain, which lies about 150 m off its place
  there, so many streams are missing until that is corrected and `09_streams.py` is run again.
- **Building footprints are a mix** of OpenStreetMap (hand-drawn) and Microsoft ML Buildings
  (model-derived, blockier, sometimes merged).
- **No boundaries are drawn.** The extent is a plain bounding box.

## Roadmap

1. ~~Own the data~~: done for geometry. Next: a fused `height`, `height_source`, `height_error` per building.
2. **Measured heights where they exist**: Tel Aviv-Yafo municipal buildings layer (IView2 layer 513).
   - Height above ground is `max_height - min_height` (roof elevation minus bottom elevation), stored with
     `height_source = "tlv-513-2019"`. On the 43,916 records that carry all three fields it equals the
     layer's 2019 height field, `gova_simplex_2019`, to within 1 cm (read from the live server, 22 December 2026).
   - Not the 2009 field, `gova_mpi_2009`, which gives 9 m for a building the 2019 field puts at 98 m, and not
     the floors field, `ms_komot`, without a cross-check.
   - The layer's `min_height` is an absolute elevation of the bottom of the structure and is not always the
     ground: 5 records have it above 75 m. `src/style.ts` already reads a property named `min_height` as the
     extrusion base relative to the ground, which is Overture's meaning. So Tel Aviv's bottom elevation is kept
     under another name (for example `base_elevation`) for the 3D Tiles phase, and never written to `min_height`.
   - **Open decision: whether to publish tiles derived from layer 513.** The municipality's open-data FAQ
     (English) says "you are free to share and adapt our data for any purpose, provided you give the
     appropriate credit". Its terms of use provide the data "AS IS" under "this license" and name no
     licence. Neither page mentions the map server that hosts layer 513, and the layer's own page carries no
     copyright text. The portal lists a "Structures" dataset; whether it is layer 513 was not confirmed.
3. **Predicted heights elsewhere**: a regressor trained on the measured ones, with spatial cross-validation.
   GlobalBuildingAtlas is a baseline to score in the evaluation table only and is never merged into the
   published building table. Its README gives its heights, polygons and LoD1 models as CC BY-NC 4.0 and its
   code as "MIT with Commons Clause (no commercial use allowed)"; this repository's code is MIT and the
   building table here derives from data that includes ODbL sources. Its coverage of Israel is only partly confirmed: its tile index lists
   the two 5-degree tiles for 30 to 35°N, and none was seen for the band south of 30°N, which holds Eilat.
4. **Real 3D**: 3D Tiles 1.1 meshes (and later Gaussian splats) through a Three.js custom layer. 3D Tiles
   heights are ellipsoidal, so this phase converts with EGM2008 (h = H + N) and states the error in the
   tileset metadata: at fourteen benchmarks published by Steinberg and Tuchin (FIG Working Week 2009),
   levelled heights minus EGM2008-derived heights run from -0.04 to +0.63 m, mean +0.25 m, largest in the
   north. N itself (EGM2008) is about 17.1 m at Eilat, 24.0 m at Metula and 25.6 m at the Hermon summit.

The reasoning, sources and the state of the art behind this are in [docs/research.md](docs/research.md)
(written before the move to own data; its description of the POC is of the first version).

### Optional aerial imagery (Ofek)

The Ofek service URL carries an access key, so it never reaches the browser or the repository. A small
Cloudflare Worker in `workers/ofek-proxy/` holds it as a secret and answers plain tile requests
(`<proxy>/<layer>/<z>/<x>/<y>.png`), turning each into a WMTS GetTile call (the service's matrix ids are
zero-padded, `00`-`21`, which is why a direct `{z}` template can't be used). The map build only needs the
Worker's public address. Without it the imagery toggle is hidden and nothing is requested.

The Worker serves the Web Mercator mosaics (`arzi2019`-`arzi2026`, `arzi2025_2026`), zooms 5-19, tiles over
Israel only, and only to the origins listed in `ALLOWED_ORIGINS` in `wrangler.toml`. Tiles are cached at
Cloudflare's edge for a week. The Workers free plan covers 100,000 requests a day.

Set it up once (needs a free Cloudflare account and Node 18+):

1. `cd workers/ofek-proxy`
2. `npx wrangler login` (opens the browser to sign in to Cloudflare)
3. `npx wrangler secret put OFEK_WMTS_URL` and paste `https://maps.ofekonline.com/mapservice/<key>/service` when asked
4. `npx wrangler deploy`, and note the address it prints, such as `https://ofek-proxy.<account>.workers.dev`
5. In GitHub: Settings > Secrets and variables > Actions > Variables > New repository variable,
   name `OFEK_TILE_URL`, value the address from step 4. It is public, so it is a variable, not a secret.
6. Run the Pages workflow (or push to `main`) to rebuild with the layer.

For local work, put `OFEK_WMTS_URL=...` in `workers/ofek-proxy/.dev.vars` (git-ignored), run `npx wrangler dev`
in that folder, and put `VITE_OFEK_TILE_URL=http://localhost:8787` in `.env.local`.

## Data and licences

- Elevation: Survey of Israel 5 m contour layer, as the 10 m DEM published by [omap.org.il](https://omap.org.il); SRTM via [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) outside the survey area. What each source's own pages say about the survey data, as read on 22 December 2026 (Hebrew, translated here):
  - omap's [download page](https://omap.org.il/help#dem): "Data source: the elevation contours of the Survey of Israel. When using the file, cite the source." It names no licence for the DEM. omap's [repository](https://github.com/zomer-g/topo-il) says its MIT licence "applies to the code only" and that the data, the Survey of Israel contour lines included, "have their own terms".
  - The Survey of Israel's gov.il service page [for a licence to publish one of its products](https://www.gov.il/he/service/license-for-advertising-product-survey-of-israel) says that usage restrictions (copyright) apply to Survey of Israel products, as set out in the Survey's usage licence; that a product or part of one may be displayed only after receiving approval, with the Survey's copyright noted; that some products carry royalties; and that the service is for those who wish to publish a product or part of one "in literature or research, in print, on the internet or by other means of publication".
- Vector data: [Overture Maps](https://overturemaps.org) release 2026-11-18.0, which includes © OpenStreetMap contributors (ODbL), Microsoft ML Buildings (CDLA-Permissive-2.0) and ESA WorldCover (CC BY 4.0).
- Aerial imagery (optional): Ofek WMTS mosaic `arzi2025_2026`. Off unless the build gets the proxy address; see "Optional aerial imagery (Ofek)" above. Its capabilities list no fees or access constraints but give no licence or attribution terms, so public use still needs Ofek's confirmation.
- Bike tracks and stream lines: OpenStreetMap, through the same Overture release.
- Streams and rain trace (`streams/`): the published files of [3D-hydrology](https://github.com/Zeevmala/3D-hydrology), derived from Copernicus GLO-30 and named from OpenStreetMap (ODbL); rivers and the lines that stay are OpenStreetMap through the same Overture release. The credit Copernicus asks for is in the map's credits while the layer is on: "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved".
- Search index (`public/search-index.json`): place names from the divisions theme of the same Overture release (© OpenStreetMap contributors, ODbL, among its sources). The file names its source in its `attribution` field.
- Street names (`public/streets-tlv.json`): the transportation theme of the same Overture release (© OpenStreetMap contributors, ODbL). The file names its source in its `attribution` field.
- Optional layers, present only if their pipeline step was run: marked trails from OpenStreetMap through the Overpass API (ODbL); forest reserves and drainage sub-basins from the Ministry of Agriculture's open GIS, which the ministry lists on data.gov.il under that site's open licence (credit required; the listing was read from a third party's notes and should be confirmed before publishing).
- Sea beyond the tiles (`public/sea-beyond.json`): the base theme of the same Overture release (© OpenStreetMap contributors, ODbL).
- Font: Rubik, SIL Open Font License (`public/fonts/OFL.txt`).
- Code: MIT.
