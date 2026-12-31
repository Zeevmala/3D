# Scorecard: this map against "Tel Aviv, Alive"

One row per check, on three axes. Every pull request of this work re-runs it and reports before and after.

**Run it:** `npm run data:pull` once, then

```
npm run bench
```

It builds the app, measures it in this computer's Chrome or Edge (about three minutes, window in front, mains power), then prints an
address to open on a phone on the same Wi-Fi and waits for the phone's numbers. JSON lands in `bench/results/`.
`npm run bench -- --url https://tlv-alive-d26qt.spiritt.app` measures the scene (or any site) on the same laptop.

## Where the numbers come from

- **Scene**: a teardown on 23 December 2026, read from the scene's own files and credits. **(measured)** marks what was
  measured from outside on 26 December 2026, on the machine described under Today, in one run of four minutes at the
  scene's own opening view. **(rough)** marks figures from one short sample on one laptop with integrated Intel graphics: good for
  "about 15", not for "15.3".
- **Today**: commit `35a80e6`, measured 24 December 2026 with `bench/run.mjs` in Chromium, 1280 x 720 at one pixel per
  CSS pixel, on a simulated line of 50 Mbit/s with 40 ms added to every answer. That machine has **no graphics card**. Counts, bytes and
  shares carry over to any device. Times and frame rates do not, so those cells say **device run needed**.
- **CI** in the last column: held on every pull request by `npm run render-check` or `npm run budget`.
  **Device**: only `npm run bench` on real hardware can say.

## Resolution

| Check | Scene | This map today | Target | How it is measured | Held by |
|---|---|---|---|---|---|
| Area available at close-up detail | 3.1 km² | 0 km²: plain blocks everywhere | every tile with footprints, 47,530 km² | sum of the z14 tiles in `buildings.pmtiles` | data |
| Close-up detail loaded around the camera | 3.1 km², all of it, always | 0 km² | at least 3.1 km², dropped when left | `closeup.stats()` at the city view | Device, software |
| Buildings in view with a height that is not the default | all (claimed: measured height on each) | 13.9% of 3,817 | 95% in Tel Aviv | rendered features at the city view that carry a height or floor count | data. 76.9% of 3,824 since the `data` branch took in the city's heights on 26 December 2026. No code can move it |
| Pixels drawn per screen pixel | 1.0 (measured) | 1.0 | 1.0 at rest on High | canvas buffer over canvas size x device pixel ratio | Device |
| Edge smoothing, samples per pixel | 0 on its canvas; it may smooth in its own shaders (measured) | 0: jagged building edges | 4 on High | `gl.getParameter(gl.SAMPLES)` | Device, software |
| Ground surface | 0.5 m grid | about 16 m (terrain z12, from 5 m contours) | no target: needs a finer elevation source | tile zoom and size | data |

## Rendering

| Check | Scene | This map today | Target | How it is measured | Held by |
|---|---|---|---|---|---|
| Frame rate, gliding in Explore mode | not measured | device run needed | 30 on the same laptop, 30 on a phone | `exploreGlide`: W and the turn key held for 10 s over Dizengoff at the steepest tilt | Device |
| Frame rate, wide city view | not measured | device run needed | no worse | `wideSweep`: a quarter turn in 10 s at zoom 14.6 and a tilt of 72 degrees, where the plain blocks reach furthest | Device |
| Frame rate, first flight | about 15 a second (rough; not this path) | device run needed | 30 on the same laptop, 30 on a phone | frames over elapsed time on the fixed 20 s path, so stalls count | Device |
| Time spent in frames over 50 ms | "with stalls" (rough) | device run needed | 5% laptop, 10% phone | share of elapsed time, not of frames | Device |
| Time to first live frame, city view | 15 to 20 s (rough) | device run needed | 4 s laptop, 8 s phone | first drawn frame with every tile of the view in it, clock from navigation | Device |
| Downloaded before it, city view | 4.98 MB; it goes on to 13.6 MB just after and 22.9 MB within four minutes, untouched (measured) | 1.45 MB | 3 MB | bytes the server sent, compressed | CI |
| Requests before it, city view | 77; 206 within four minutes (measured) | 30 | 45 | requests the server answered | CI |
| Downloaded before it, home view | no such view | 4.53 MB in 43 requests | no worse | as above | CI (at 960 x 540: 3.25 MB, 27) |
| Script memory after two flights | 892 MB (rough); 850 MB after a collection, no flight (measured) | device run needed (29 MB after eight stops of the path in a software-drawn run) | 250 MB | `performance.memory` after a collection | Device, software |
| Graphics memory asked for | about 1.1 GB (measured) | 191 MB (estimate) | 450 MB | sizes of every buffer and texture allocated | CI |
| Draw calls, triangles per frame, city view | 213 to 270 and 1.7 to 2.4 million, redrawn without pause (measured) | 28 and 350,000 | 250 and 3 million | wrapped WebGL calls | software |
| Cast shadows by sun time | cascades | none | cascades, any date and hour | still picture | review |
| Facades | textures from photographs | flat colour | drawn, chosen by building attributes | still picture | review |
| Brightness of the buildings, city view | bright and near white (by eye) | not measured | middle at least 160 of 255, nearly black at most 0.6% | pixels that change when the buildings are switched off, 960 x 540 | CI |

## UI and UX

| Check | Scene | This map today | Target | How it is measured | Held by |
|---|---|---|---|---|---|
| First picture of the place | loads picture first; time not measured | nothing before the map | 1.5 s on the simulated line | largest contentful paint | Device |
| Map labels in Hebrew | yes | no, English in both languages | Hebrew in the Hebrew interface | label expressions in the style | CI (unit test) |
| Street under the view, Hebrew and English | yes, in 3.1 km² | none | all of Tel Aviv | share of path stops that name a street | software |
| Quality switch | yes | none | Auto, High, Low, Off | in the panel | CI (unit test) |
| Share of the screen left to the map, 1280 x 720 | not measured | 76% | no worse | 40 x 40 grid of points that hit the map | software |
| Controls without a name for a screen reader | not measured | 0 of 28 | 0 | label, text, title or placeholder | software |
| Controls under 24 px | not measured | 1 | 0 | WCAG 2.2 target size, credits links excepted | software |
| Area the map covers | 3.1 km² and a backdrop | the whole country | no worse | extent | data |

## What CI can hold, and what it cannot

A CI runner draws with its processor. The shaders, the picture, the downloads and the memory requests are the same as on
a real card; the speed is about a hundred times lower and says nothing about a phone. So CI fails when

- a view is blank or nearly one colour (30 colours at least; a map without data shows 1 to 8),
- the city view does not change when buildings are switched off,
- the browser reports a script or WebGL error,
- a view passes its limit in `bench/budget.json` for requests, bytes or graphics memory, or `budget.json` for startup code.

A view counts as loaded once nothing it needs has been missing or on its way for half a second (`bench/client.mjs`).
Until 28 December 2026 the check asked the map alone, which also says yes before the first tile is asked for and between
two waves of downloads, so request counts and sizes from before that day can be too low.

It also runs the check with the data withheld and fails if the check does *not* fail. It never judges a frame rate or a
load time.

## Did a view change?

`npm run picture-check` (CI job `pictures`) draws the four check views twice, from this branch and from the commit it
goes onto, and compares them pixel by pixel. A pixel has moved if a channel differs by more than 3 of 255, and a view is
the same if at most 0.2% of its pixels moved. Drawn on the processor, two runs of the same page came out identical to
the last bit, also with half the machine busy (29 December 2026), so the limit is room for a stray glyph and not for a
tint: the paper colour moved by 6 of 255 is caught, and so is the relief lamp turned by 10 degrees, which every run tries.

A change that is meant to alter a view says so in `bench/picture-changes.json`, as view name and reason. The check then
fails if that view did *not* change. Before, after and a difference picture with the moved pixels in red are kept with
the CI run. It says that something moved, not whether it is better. It compares code on the published data, so a new data
release does not show here, and it sees four views at one size: what changes elsewhere on the map, it misses.

## Pictures to grade by

`npm run portraits` opens thirty fixed views of this map and the ten reference maps of the December 2026 plan, and keeps
a picture of each in `bench/results/portraits`. `numbers.json` beside them holds what a script can say about each view:
how many names it shows and in which third of the frame, the smallest text size, the contrast between each name and the
ground behind it (its halo left out, so a real reader has it easier), and the share of the frame with no ground in it.
Text sizes are those the style asks for; a tilted view draws far names smaller. `-- --software` needs no graphics card,
`-- --skip-references` leaves the other sites alone. Consent banners there are hidden, not answered.

## The score

`npm run score` prints one number for each step of the climbing plan of 27 December 2026, drawn on the processor, so none
is a speed. `bench/score.mjs` says how each is measured; `-- --only <names>` runs some, `-- --dist <folder>` measures
another build. It fails nothing: a number that must hold belongs in one of the CI checks above. Its definitions were
written after the plan, so a first reading can differ from the plan's own "before".

First reading, 28 December 2026. Before is `16d1fe2`, after is the end of stage 1.

| Step | Number | Before | After |
|---|---|---|---|
| 1 | Jerusalem view called loaded too early | 1 of 7 runs | 0 of 9 |
| 2 | Clicks heard from 3 drags in Explore mode | 3 | 0 |
| 3 | Tile errors when servers disagree on the tag, read as Chrome on Windows does | 30 | 0 |
| 4 | Screen covered on a first visit, 1280 x 720 | 23.2% | 22.1% with the side panel open; 2.3% since it starts folded (29 December) |
| 5 | Overlaps with a tool open, at three widths | 2 | 0 |
| 5 | English words in Hebrew cards and popups | 18 | 0 |
| Sprint 4 | Stream length on the valley floor of the map's own terrain | not drawn | 92.0% (90% where the ground is uneven; 29 December) |
| Sprint 4 | Known places whose rain is traced to the right sea | no trace | 12 of 12 (29 December) |
| 11 | Startup code | 471.7 KB in 4 files (`131d4af`) | 351.0 KB in 5 files (29 December) |

Step 2 of the sprint of 29 December 2026, one set of city colours. Before is `5410142`, after is that change; every other
number of the score was read on both builds too, and the two that moved the wrong way are here.

| Number | Before | After |
|---|---|---|
| Colour jump of the city across zoom 15, seen from above | 24.9 | 4.3 |
| Picture darker than L 55, Tel Aviv from above at zoom 16 | 24.1% | 5.2% |
| Closest rose (-430 to -250 m) and hill (above 100 m), red-green deficiency, CAM02-UCS (`tests/colour.test.mjs`) | 0.2 | 5.2 |
| Startup code, all of it from MapLibre 6.23.1 but 0.3 KB | 351.0 KB | 353.0 KB |
| Download of the opening view at 960 x 540 | 2.66 MB | 2.67 MB |

## Progress

Each pull request adds a column. Same commands, same machine without a graphics card, so only numbers that carry over are here.

| City view | Before (`35a80e6`) | Close-up tier | Sun and shadows | Drawn facades | Sign, labels, picture, quality | Opening view | Colour and glass | Cartography |
|---|---|---|---|---|---|---|---|---|
| Close-up detail loaded around the camera | 0 km² | 34.4 km² in 8 tiles | 34.4 km² | 34.4 km² | 34.4 km² | the same | the same | the same |
| Downloaded before the first live frame | 1.45 MB, 30 requests | 1.68 MB, 36 requests | 1.68 MB, 37 requests | 1.69 MB, 37 requests | 1.82 MB, 40 requests | 1.83 MB, 40 requests | the same | 1.90 MB, 41 requests in the render check |
| Graphics memory asked for, 1280 x 720 | 191 MB | 209 MB | 275 MB | 290 MB | 290 MB, and about 29 MB of edge samples the count does not see | the same | the same | 265 MB in the render check |
| Draw calls, triangles per frame, camera still | 28 and 350,000 | 54 and 337,000 | 55 and 466,000 | 55 and 466,000 | 55 and 466,000 | the same | the same | not re-measured |
| Draw calls, triangles per frame, camera moving | not measured | not measured | about 255 and 1.45 million | about 255 and 1.45 million | about 255 and 1.45 million on High | the same | the same | not re-measured |
| Startup code (`npm run budget`) | 465.9 KB | 466.0 KB | 466.0 KB | 466.3 KB | 468.0 KB | 468.8 KB | 468.9 KB | 471.0 KB |
| Edge samples per pixel, screen of one pixel per CSS pixel | 0 | 0 | 0 | 0 | 4 | the same | the same | the same |
| Stops of the path that name a street | 0 of 21 | 0 | 0 | 0 | 18 of 21 (the rest are over the Azrieli block, far from any) | the same | the same | the same |
| Labels in the Hebrew interface | English | English | English | English | Hebrew | the same | the same | the same |
| Controls under 24 px | 1 | 1 | 1 | 1 | 0 | the same | the same | the same |
| Downloaded before the first live frame, home view | 4.53 MB, 43 requests | | | | 4.61 MB, 44 requests (the opening picture is 79 KB) | 3.88 MB, 34 requests | the same | 2.79 MB, 27 requests in the render check |
| Opening view shows the whole country, 1280 x 720 | no: cut off in the south | no | no | no | no | yes | the same | the same |
| Middle brightness of the buildings, and their nearly black share | | | | | | 144, 1.3% | 174, 0% | 175, 0% |
| River and canal centre-lines filled as lakes | yes | yes | yes | yes | yes | yes | yes | none |
| Cities over 100,000 that OpenStreetMap calls towns, drawn as cities | no | no | no | no | no | no | no | yes |
