# 3D — a 3D map of Israel (POC)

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
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`, which builds the app and
adds the `data` branch under `data/` (enable once under Settings → Pages → Source: GitHub Actions).

The URL hash is `#zoom/lat/lng/bearing/pitch`, so any view is a shareable link. Map labels are
English only; `?lang=he` switches the interface (not the map) to Hebrew.

## Architecture

| Concern | Choice | Why |
|---|---|---|
| Engine | MapLibre GL JS 6.x | Open source, native terrain + `fill-extrusion`. Enough for 2.5D; see the roadmap for where it stops being enough. |
| Terrain | Own Terrarium tiles from the Survey of Israel 5 m contour layer (10 m DEM by omap.org.il) | Current and far more detailed than 30 m SRTM, which is used only outside the survey area. |
| Buildings, water, land cover, roads, places | Own PMTiles cut from a pinned Overture Maps release | No dependency on someone else's tile hosting; only the attributes the map uses. |
| Labels | English names only; Rubik via the style's `font-faces` | No glyph server. A feature without an English name is not labelled. |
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
scripts/     pull-data.mjs for local development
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
```

Steps 03 to 05 each download one outside source into `data-work/sources/`. Skip any of them and the build
still works: the buildings keep their OpenStreetMap heights only, and the map offers a layer toggle only for
the layers it finds in `base.pmtiles`. Step 03 reads the Tel Aviv-Yafo municipal map server; whether tiles
derived from it are published is an open decision (see the roadmap).

Output goes to `public/data/`; commit it to the `data` branch to publish. The Overture release is
pinned in `pipeline/config.py`. Overture removes releases from S3 after about two months, so a
rebuild later means bumping the pin, which is a deliberate act rather than a silent runtime change.

### Things that are not obvious

**One base archive, read through three sources.** Layers have different maximum zooms (land cover 9,
water and places 12, roads 14). The renderer overzooms a source past its own maximum, but a layer merged
into a deeper archive just disappears from the deeper tiles. So `base.pmtiles` holds every layer up to its
own maximum zoom, and the style reads it through three sources with declared maximum zooms of 9, 12 and 14
(`src/style.ts`): one file and one header request, with each layer overzoomed as if it had its own archive.
At low zoom the three sources ask for the same tile, and `src/tiles.ts` makes that a single download.
Buildings stay in their own archive because it is added only on demand.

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

**Startup is kept small on purpose.** The buildings archive is added to the map only when the camera
reaches zoom 12 (`src/buildings.ts`), so the national view doesn't fetch its header. The scale bar is computed
from zoom and latitude (`src/scale.ts`) instead of MapLibre's ScaleControl, which reads the depth buffer
back from the GPU on every move when terrain is on. Hover and click run at most one feature query per frame,
and none below zoom 14. `npm run budget` (also in CI and the Pages build) fails if the gzip size of
`index.html`, its scripts and styles and the MapLibre worker passes `budget.json`. New tools should load
with `import()` so they stay outside that budget; the optional layers (`src/overlays.ts`) already do, and
each adds its source only when it is first switched on.

**The pan limit is also a zoom limit.** MapLibre keeps the viewport inside `maxBounds`, so a tight
box around a tall, narrow country stops a wide screen from zooming out far enough. That is the
reason the wide surround exists.

## Known limits (read before trusting the picture)

- **Most building heights are a placeholder.** 37,299 of 3,253,443 footprints (1.1%) carry a
  height or floor count, all from OpenStreetMap. The rest are drawn at a flat 9 m in grey; coloured
  buildings are the ones with real data. Closing this gap is the main work ahead.
- **The terrain is interpolated from 5 m contours**, so features under 5 m of relief are absent,
  and tiles stop at zoom 12 (about 16 m per pixel) to stay within what GitHub Pages hosts well.
- **Labels exist only where the source has an English name**: about 1,300 localities and 1,150
  neighbourhoods in Israel. Places mapped only in Hebrew or Arabic are unlabelled.
- **Building footprints are a mix** of OpenStreetMap (hand-drawn) and Microsoft ML Buildings
  (model-derived, blockier, sometimes merged).
- **No boundaries are drawn.** The extent is a plain bounding box.

## Roadmap

1. ~~Own the data~~: done for geometry. Next: a fused `height`, `height_source`, `height_error` per building.
2. **Measured heights where they exist**: Tel Aviv-Yafo municipal buildings layer.
3. **Predicted heights elsewhere**: a regressor trained on the measured ones, with spatial cross-validation.
4. **Real 3D**: 3D Tiles meshes (and later Gaussian splats) through a Three.js custom layer.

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

- Elevation: Survey of Israel 5 m contour layer, as the 10 m DEM published by [omap.org.il](https://omap.org.il) (attribution requested); SRTM via [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) outside the survey area.
- Vector data: [Overture Maps](https://overturemaps.org) release 2026-11-18.0, which includes © OpenStreetMap contributors (ODbL), Microsoft ML Buildings (CDLA-Permissive-2.0) and ESA WorldCover (CC BY 4.0).
- Aerial imagery (optional): Ofek WMTS mosaic `arzi2025_2026`. Off unless the build gets the proxy address; see "Optional aerial imagery (Ofek)" above. Its capabilities list no fees or access constraints but give no licence or attribution terms, so public use still needs Ofek's confirmation.
- Bike tracks and stream lines: OpenStreetMap, through the same Overture release.
- Optional layers, present only if their pipeline step was run: marked trails from OpenStreetMap through the Overpass API (ODbL); forest reserves and drainage sub-basins from the Ministry of Agriculture's open GIS, which the ministry lists on data.gov.il under that site's open licence (credit required; the listing was read from a third party's notes and should be confirmed before publishing).
- Font: Rubik, SIL Open Font License (`public/fonts/OFL.txt`).
- Code: MIT.
