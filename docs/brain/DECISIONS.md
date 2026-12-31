# Decisions

Decisions in force in this repository, oldest first. Append; never rewrite an entry. To change a decision,
add a new dated entry that names the one it replaces. A question that is still open stays under "Open" until
it is decided, then moves up as a dated entry.

The entries dated 2026-12-24 were not made on that day. They record what the README and the code already
held when this file was started, each with where it is stated.

## In force

- 2026-12-24: The site is static: no backend, no API key in the browser, and no third-party tile service at
  runtime. The optional Ofek imagery goes through the repository's own proxy Worker. (README, opening and
  "Optional aerial imagery")
- 2026-12-24: Map data lives on the orphan `data` branch and never in `main`. Two small name files cut from
  Overture are the exception, because they deploy with the code that reads them: `public/search-index.json`
  and `public/streets-tlv.json`. Data is staged on a branch of its own and published by fast-forwarding
  `data`. (README, "Rebuilding the data")
- 2026-12-24: The Overture release is pinned in `pipeline/config.py`. It changes only as a deliberate edit,
  with the search index and the street names rebuilt in the same change. Nothing reads "latest" at runtime. (README, "Rebuilding
  the data")
- 2026-12-24: The code downloaded before the first frame is budgeted in `budget.json`, by size and by number
  of files. Tools and optional layers load with `import()` and stay outside that budget. (README, "Startup is
  kept small on purpose")
- 2026-12-24: The terrain mixes two vertical references and converts neither: Survey of Israel heights inside
  the survey area, SRTM on the EGM96 geoid outside it. `pipeline/02_dem_tiles.py` writes this into the tile
  set's description when it runs. (README, "Two vertical references, neither converted")
- 2026-12-24: The sea mask is geographic, not by elevation, because the Jordan Rift is below sea level. Lake
  surfaces come from the survey's shore elevations, not from SRTM. (README, "Things that are not obvious")
- 2026-12-24: A building's `min_height` is the extrusion base relative to the ground, which is Overture's
  meaning. An absolute bottom elevation is stored under another name. (README, Roadmap item 2)
- 2026-12-24: Each building carries one `height`, `height_source` and `height_error`. The order in which
  sources win is `HEIGHT_LADDER` in `pipeline/config.py`. (README, Roadmap item 1)
- 2026-12-24: GlobalBuildingAtlas is a baseline to score against only. It is never merged into the published
  building table, because its licence is non-commercial. (README, Roadmap item 3)
- 2026-12-24: The gate is `.factory/check.sh`, and CI runs it. (CLAUDE.md)
- 2026-12-26: The map is drawn in the Cartowolf light colours, with an ochre and rose relief of its own. Green means
  plants only, never height. (README, "Things that are not obvious")
- 2026-12-26: `public/sea-beyond.json` is a third small file cut from Overture that is kept in `main`, beside the two
  name files. It is a stopgap until the pipeline cuts the ocean wider, and goes then. (README, "Things that are not
  obvious")
- 2026-12-26: The side panel is docked to the right in both languages, by the owner's instruction, and it
  folds as a whole and section by section. Nothing around the map may stand under it; `npm run layout-check`
  holds that in CI. (README, "The panel is on the right in both languages, and it folds")
- 2026-12-26: Explore mode is a second way to move the camera, by the owner's instruction; the grab hand stays the
  default. It is written from scratch, with nothing taken from the product that gave the idea. Its tilt stops at 72
  degrees, because 80 draws a quarter more city than that. (README, "Explore mode drives the camera")
- 2026-12-26: Buildings and relief are lit from different sides on purpose. Every building tier takes `DEFAULT_LIGHT`, a
  September afternoon in the south-west; the relief stays lit from the north-west, also while the sun slider is on. A
  north-west light on buildings would put every wall seen in a north-facing view in shade. (README, "Shadows are
  pictures taken from the sun")
- 2026-12-28: The source details start closed and open only on their icon, by the owner's instruction. A short
  "© OpenStreetMap" stays on screen beside the icon, because OpenStreetMap asks for a credit that needs no click. (README,
  "The source details open on a click")
- 2026-12-28: The release of the map data is a query on the data addresses (`?v=<commit of data>`), not a folder. A folder
  would break every page still open, or still in a browser's cache, when a release goes out. (README, "The archives are
  recognised by size")
- 2026-12-28: In the Hebrew interface a term of the data with no translation is left out, never shown in English.
  `src/tools/terms.ts` holds the translations; names stay as the data has them. (`src/tools/terms.ts`)
- 2026-12-29: The side panel starts folded on a first visit, by the owner's instruction. Search, the zoom buttons and
  the panel's own button stay on screen, and a visitor who leaves the panel open finds it open. (README, "The panel is
  on the right in both languages, and it folds")
- 2026-12-29: MapLibre is built from the source in its npm package, so that the page and its worker share one file. The
  owner accepted five startup files instead of four and 31 requests on the opening view instead of 30, for a startup
  limit of 360 KB instead of 472. Its MLT tile decoder stays in, though our tiles do not use it (about 17 KB). (README,
  "MapLibre is built from its source")
- 2026-12-29: Buildings wear the same plaster at every zoom, and the height colours are a choice in the panel. Before, the
  city turned from orange to grey at zoom 15. The far blocks are matched to the close-up ones by measurement, and the legend
  explains the height colours only while the map shows them. (README, "The city has one set of colours")
- 2026-12-29: The rose below sea level leans to blue. From -430 to -250 m it stays at least 5 apart (CAM02-UCS) from every
  land colour above 100 m, for normal vision and for both kinds of red-green blindness. (README, "The colours each say one
  thing")
- 2026-12-29: MapLibre goes to 6.23, with the owner's yes, for wall shading and ambient light on the plain blocks. The wall
  shading is marked experimental there, so read its changelog before the next upgrade. (`src/style.ts`)
- 2026-12-29: The relief lamp stays at 315 degrees, fixed to the map. In blind pairs on today's map, graded by four runs of
  one model, neither 337.5 degrees (18 of 32 picks, all "slight") nor a lamp fixed to the screen (8 of 20) was preferred.
  (`HILLSHADE_DIRECTION` in `src/style.ts`)
- 2026-12-29: The buildings source has its own rule for tile depth, because MapLibre's asks for coarser tiles far away and
  the archive has none. Coarser building tiles would be the other way, and need a data rebuild. (README, "Building tiles do
  not thin out with distance")
- 2026-12-29: Streams come from Zeevmala/3D-hydrology and are drawn only where this map's own terrain, or on flat ground
  OpenStreetMap, bears them out; elsewhere the OpenStreetMap line stays. `pipeline/09_streams.py` runs again after every
  change of the terrain, and the thresholds are not tuned to bring back the Golan, whose terrain is misplaced. The files are
  in `streams/`, apart from `base.pmtiles`, so either can be rebuilt without the other. (README, "A stream is drawn once")
- 2026-12-29: Water is drawn moving only on a traced path and on a named list of rivers with evidence that they flow all
  year: the Jordan and its three sources, the Yarmuk, the Zarqa, the Yarkon and the Alexander. The Kishon is out because
  sources conflict; the Taninim, Hadera, Naaman, Litani, Mujib and Zerka Ma'in because no evidence was found; the
  Arava stream, Ruqqad and Dhuleil because they are dry most of the year although the open map does not say so. (README, "Moving water is a
  layer of its own")
- 2026-12-29: The movement is a custom WebGL layer. Stepping `line-dasharray` reloads tiles and redrapes the terrain at
  every step. (README, same section)
- 2026-12-29: The picture check compares a change with the commit it goes onto, both drawn on the same machine, and keeps
  no reference pictures in the repository. Another version of Chrome may draw the same page slightly differently, so stored
  pictures would need a tolerance that hides a shifted tint. A view that is meant to change is named in
  `bench/picture-changes.json`. (`docs/scorecard.md`, "Did a view change?")

## Open

- Whether tiles derived from Tel Aviv layer 513 are published. Until this is decided they are not. (README,
  Roadmap item 2)
- What the Survey of Israel's terms require for the published terrain. The README records what the Survey's
  and omap's pages say. (README, "Data and licences")
- Whether the SRTM fill moves from EGM96 to EGM2008. It would narrow the step at the seam, not remove it.
  (README, "Known limits")
- Public use of the Ofek imagery, which waits for Ofek's confirmation. (README, "Data and licences")
- The licence of the Ministry of Agriculture layers, which is to be confirmed before they are published.
  (README, "Data and licences")
