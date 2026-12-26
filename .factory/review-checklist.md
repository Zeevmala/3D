# Review checklist

What a review of a pull request in this repository blocks on. A reviewer reads the pull request's
description, the diff and this file. A violation of any item is a blocking finding. Each item names where
its reason is written.

## Every change

- The gate was run, and the description reports what it printed.
- No test is deleted, skipped or loosened, and no number in `budget.json` is raised without the reason in the
  description.
- A claim about what the map draws says where it was seen. A change nobody saw drawn says so.
- The README still describes the behaviour after the change, above all "Things that are not obvious" and
  "Known limits".
- No key, token, `.dev.vars` file or Ofek service address is in the source, the tests or a workflow.
- A decision that a later session would otherwise make again has a dated entry in `docs/brain/DECISIONS.md`.
  No existing entry is rewritten.

## App

- A new tool or optional layer loads with `import()` and adds its map source only when it is first used.
  Nothing new is downloaded before the first frame without an edit to `budget.json` that the description
  explains. (README, "Startup is kept small on purpose")
- The running map calls no service it did not call before: no third-party tiles, glyphs or geocoder.
  (README, opening)
- Nothing reads back from the GPU or queries features on every frame or every camera move. (README, same
  section: the scale bar and the hover query)
- The address stays the view: the app reads only what it writes into the query and the hash, and the
  `quality` override that the README lists. (`src/tools/viewstate.ts`, `src/settings.ts`)

## Data

Read this section before touching `pipeline/`, a data source, or anything about heights and elevations.

- **Licence and credit.** Every source that reaches the published tiles or `main` is listed under "Data and
  licences" in the README, with its licence and with what its own pages say. A new source adds its entry in
  the same pull request, and the map's credits name it where its licence asks for that.
- **Tel Aviv layer 513.** Nothing derived from it is published while the decision is open: not on the `data`
  branch and not through the Pages build. `tlv` is not added to the default of the data workflow's `publish`
  field. (README, Roadmap item 2)
- **GlobalBuildingAtlas.** It is scored against and never merged into the published building table. (README,
  Roadmap item 3)
- **Vertical reference.** Every elevation says which reference it is on: Survey of Israel heights, SRTM on
  EGM96, or ellipsoidal. No elevation is converted or compared across references without a named geoid
  model and a stated error. 3D Tiles heights are ellipsoidal, h = H + N with EGM2008. (README, "Two vertical
  references, neither converted" and Roadmap item 4)
- **Horizontal reference.** Tiles and GeoJSON are WGS84 longitude and latitude (EPSG:4326). A source in
  Israel TM Grid (EPSG:2039) is converted with its datum shift, never by relabelling: the two datums are
  about 78 m apart. (`pipeline/arcgis.py`)
- **Below sea level is not sea.** The Jordan Rift is below zero, so no step clamps or masks terrain by
  elevation. The sea mask is geographic, and lake surfaces come from the survey. (README, "Things that are
  not obvious")
- **Nodata.** The survey DEM is NaN over the sea and the lakes. A step that resamples it keeps NaN as nodata
  on both sides, so an empty cell is never averaged in as zero. (`pipeline/02_dem_tiles.py`)
- **Building heights.** Each building has one `height`, `height_source` and `height_error`. A placeholder or
  a predicted height is never stored or drawn as a measured one. `min_height` is the extrusion base relative
  to the ground, and an absolute bottom elevation goes under another name. (README, Roadmap items 1 and 2)
- **The Overture pin.** `OVERTURE_RELEASE` changes only as a deliberate edit, and
  `public/search-index.json` and `public/streets-tlv.json` are rebuilt in the same pull request. (README, "Rebuilding the data")
- **Publishing.** No map data binary is committed to `main`. `data` moves only by fast-forward from a staged
  branch, and a pull request publishes nothing. (README, "Rebuilding the data")
