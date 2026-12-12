# 3D — a 3D map of Israel (POC)

Terrain and extruded buildings for the whole country, rendered in the browser from open data.
No backend, no API keys, no tiles of our own: a static site that reads public cloud-hosted tiles.

![Tel Aviv](docs/tel-aviv.png)
![Dead Sea from above Masada](docs/dead-sea.png)

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + static build in dist/
```

Pushing to `main` deploys `dist/` to GitHub Pages via `.github/workflows/pages.yml`
(enable once under Settings → Pages → Source: GitHub Actions).

The URL hash is `#zoom/lat/lng/bearing/pitch`, so any view is a shareable link. `?lang=en` switches the UI to English.

## Architecture

| Concern | Choice | Why |
|---|---|---|
| Engine | MapLibre GL JS 6.x | Open source, native terrain + `fill-extrusion`, built-in RTL text and local font files. Enough for 2.5D; see the roadmap for where it stops being enough. |
| Terrain | AWS Terrain Tiles, Terrarium PNG (SRTM ~30 m) | Keyless, CORS-enabled, decodes below-sea-level terrain. Capped at z12, the DEM's native resolution. |
| Buildings, water, land cover, roads, place names | Overture Maps planet PMTiles, read by HTTP range request | Zero hosting for a POC. |
| Labels | Rubik via the style's `font-faces` | Hebrew, Arabic and Latin from three small local font files; no glyph server. |
| Build/hosting | Vite + TypeScript, GitHub Pages | Static. |

```
src/
  main.ts      map bootstrap, protocols, controls
  style.ts     the MapLibre style: sources, layers, height and colour expressions
  dem.ts       custom tile protocol that flattens open-sea bathymetry
  overture.ts  resolves the newest Overture release at runtime
  ui.ts        panel, presets, legend, popup, elevation readout
  i18n.ts      Hebrew/English strings
  config.ts    endpoints, constants, fly-to presets
```

### Two things that are not obvious

**The sea mask is geographic, not by elevation.** The DEM includes sea-floor bathymetry, so with 3D
terrain on, the Mediterranean renders as a basin hundreds of metres deep. Clamping "everything below
0 m" would also flatten the Dead Sea (about -430 m) and the Kinneret (about -210 m). `dem.ts`
rewrites tiles in the browser and zeroes negative cells only west of 35.25°E or north of 33.35°N.

**Heights only exist at zoom 14.** Overture's tiles drop `height`/`num_floors` below z14, so
buildings are flat footprints from z11.5 and extruded from z14.

## Known limits (read before trusting the picture)

- **Most building heights are a placeholder.** Roughly 1% of the ~3.2 M footprints in the country
  carry a height or floor count (about 10% in Tel Aviv). Everything else is drawn at a flat 9 m in
  grey; coloured buildings are the ones with real data. Closing this gap is the main work ahead.
- **The Overture tile URL is a moving target.** Overture keeps about two releases online. The app
  lists the bucket and picks the newest, but a schema change in a future release would still break it.
  Fine for a POC, wrong for production: the next step is our own Israel-only PMTiles.
- **Terrain is 30 m SRTM from 2000.** The Dead Sea surface is about 20 m lower today than the DEM says.
- **Place names are in the local language only** (Overture's primary name); the English toggle
  affects the UI, not map labels.
- **No boundaries are drawn.** The extent is a plain bounding box.

## Roadmap

1. **Own the data**: Israel-only PMTiles with a fused `height`, `height_source`, `height_error` per building.
2. **Measured heights where they exist**: Tel Aviv-Yafo municipal buildings layer.
3. **Predicted heights elsewhere**: a regressor trained on the measured ones, with spatial cross-validation.
4. **Real 3D**: 3D Tiles meshes (and later Gaussian splats) through a Three.js custom layer.

The reasoning, sources and the state of the art behind this are in [docs/research.md](docs/research.md).

## Data and licences

- Terrain: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen/AWS; SRTM, GEBCO and others).
- Vector data: [Overture Maps](https://overturemaps.org), which includes © OpenStreetMap contributors (ODbL), Microsoft ML Buildings and ESA WorldCover.
- Font: Rubik, SIL Open Font License (`public/fonts/OFL.txt`).
- Code: MIT.
