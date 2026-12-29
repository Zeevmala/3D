# Cartography: what a good map is, for this map

`docs/scorecard.md` holds speed and resolution. This file holds the look: what the map is graded against,
the test behind each criterion, the source behind each test, and what has been measured on this map so far.

How to use it:

- Grade a change to the look against the nine criteria below, by their tests, before and after.
- Add a finding under "Measured on this map" with its date and the commit it was measured at. Append; do
  not rewrite an older finding.
- Change a criterion or a test only with a source, and say how much of the source was read.

**How the sources were read.** On 29 December 2026, through a tool that fetches a page and returns extracts.
"Full" means the whole text was retrieved and queried, not that every page was read by eye. Three quotes
were checked again against their pages (Tait, the British Cartographic Society's principles, Tversky).
Check any other quote at its source before repeating it outside this file. The books that the field rests
on are paywalled and were not read; they are listed under "Not read".

## The rule above the nine: nothing false

A change that makes the map look better by drawing what the data does not support fails, whatever it scores
below. Examples from this map: water drawn moving in a stream bed that is dry most of the year, a cliff that
exists only where two elevation sources meet, a cast shadow of the wrong length, a tint that promises
plants. This rule is this project's own wording. Its usual citation is Monmonier (1991), *How to Lie with
Maps*, which was not read.

## The nine criteria

| | Criterion | Test | Main sources |
|---|---|---|---|
| **Readable** | 1. Hierarchy and figure-ground | Blur each check view: the three things that survive must be the intended top three. Land and water still separate in greyscale. | Tait 2018 (full); British Cartographic Society 1999, through Krygier 2008 |
| | 2. Legible names | Smallest label as drawn, in pixels. Contrast on its worst background, 4.5 to 1 or more. No overlaps, none upside down after a half turn. Share of names hidden by buildings or ridges. | Guidero 2017 (full); Jenny, Jenny and Räber 2008 (extract); Vaaraniemi and others 2012 (full); WCAG 2.2, 1.4.3 |
| | 3. Generalization across zoom | Features and names per screen stay in one band from zoom 5 to 18. No class appears or restyles in a single step. | Raposo 2017 (full); Woodruff and others 1998 (extract); Dumont and others 2017 (extract) |
| **Appealing** | 4. Quiet colour | Chroma falls as a class's area grows. Ordered ramps rise steadily in lightness. Classes survive a red-green simulation. | Imhof 1982 as quoted by Tufte 1990; White 2017 (full); Christophe 2019 (full); Crameri and others 2020 (main text, extract) |
| | 5. Relief | The lamp's angle to the screen, not to north. Both flanks of a ridge differ in tone. Contrast sharpest at the peaks, flat ground one tone. | Biland and Çöltekin 2017 (full); Jenny 2001 (full); Kennelly and Stewart 2014 (full) |
| | 6. Restraint | Share of the screen left to the map. Every visible control serves a named task. Hide each layer in turn and drop what costs nothing. | British Cartographic Society 1999; Roth 2013 (pages 59 to 94) |
| **Exciting** | 7. Depth and viewpoint | Share of the frame lost to sky and haze at the default and the steepest tilt. Detail spent on landmarks, plain elsewhere. | Jobst and Döllner 2008 (full); Patterson 2002 (full) |
| | 8. Motion and response | Everything that moves shows real change or a camera move, and can be paused. The map answers within 100 ms and holds 24 frames a second or more. | Tversky and others 2002 (full); Harrower and Fabrikant 2008 (full, poor scan); Roth 2017 (full) |
| | 9. Pull | Blind pairs: the map beside a reference, unlabelled, and the grader picks. Score is the share of pairs won. | Kent 2012 (full); Kent and others 2012 (full); method from Jenny and others 2020 (part) |

## What the evidence says, in short

- **Hierarchy is contrast.** Tait: "Contrast is the essential factor controlling the prominence of elements
  in a visual hierarchy." The British Cartographic Society: "Important things must look important, and the
  most important thing should look the most important." (Some writers date these principles 1991; Krygier,
  and Perkins, Dodge and Kitchin 2011, say 1999.)
- **Base colours stay quiet.** Imhof, page 72, as quoted by Tufte: "Large area background or base-colors
  should do their work most quietly."
- **Hue is for kinds, lightness is for order.** White, crediting Bertin: "Color hue is the only color
  variable appropriate for representing qualitative information". Crameri and others: "Scientifically
  derived colour maps are perceptually uniform", and they give 8% of men and 0.5% of women as having a
  colour-vision deficiency.
- **The lamp.** Biland and Çöltekin tested 16 light directions on 27 people: light from 337.5° gave 96.3%
  correct landform readings, 315° gave 79.7%, and light from the south inverted the relief. Their maps were
  static, north-up and seen from straight above. This map's lamp is fixed to the map at 315°.
- **Sky light adds to a lamp and does not replace it.** Kennelly and Stewart: skies with no direction "lack
  the perceptual relief effect".
- **Swiss-style relief can be computed.** Jenny 2001: "contrast gradually sharpens towards the highest peaks
  and softens towards the lowlands". Jenny and Hurni 2006 modulate colour by elevation and by exposure to
  the light. So the choice is not hand-drawn against automatic; it is default parameters against designed
  ones.
- **Density.** Töpfer and Pillewizer's radical law, through Raposo: the count kept is the count before times
  the square root of the ratio of the scale denominators (formula from memory), so one zoom step keeps about
  71%. Woodruff and others: "the number of objects per display unit should be constant".
- **Type size.** Jenny, Jenny and Räber: 12 points or more for web maps. Ledermann 2022: on dense phone
  screens text stays readable well below that. So measure the size as drawn before setting a pass mark.
- **Realism.** Patterson: "Realistically designed NPS maps are not photorealistic." Lokka and others: route
  recall of 68.5% in a mixed scene, 56.0% in a realistic one, 49.8% in an abstract one (older adults on a
  virtual route: a pointer, not a rule for maps).
- **Motion.** Tversky, Morrison and Bétrancourt: an animation helps only if it matches the structure of what
  it shows (congruence) and can be "readily and accurately perceived and comprehended" (apprehension).
- **Beauty resists measurement.** Kent and others: "It is notoriously difficult to test the quality of a
  map's design or beauty with any rigor". Hence blind pairs for criterion 9, and no score invented for it.

## What changes in a tilted, turning 3D view

These lines are inference from the sources above unless a source is named.

1. Light, fog and tilt change contrast with distance, so the blur test runs at several tilts and sun times.
2. Tilt shrinks distant names, so size is measured as drawn. Buildings and ridges hide names, which paper
   never does. Vaaraniemi and others: "All labels should be readable, even occluded labels."
3. A tilted view holds several scales at once, so density is counted in the near, middle and far thirds of
   the frame. Zoom and tilt are continuous, so a class that pops in is seen every time.
4. Colour is measured on the drawn pixels, because lighting and haze shift chroma and lightness. An ordered
   ramp has to keep its order on lit and on shaded slopes.
5. On a map that turns, the lamp's angle to the screen is what the eye gets. Whether a lamp at the lower
   left of the screen matters in a steep view over real terrain geometry is not in anything read. Test it
   with pictures.
6. Occlusion adds clutter of its own, so there is more to take out, not less.
7. Jobst and Döllner: "The smaller the viewing angle becomes, the more dead values occur." (Their 90° is
   straight down.)
8. Moving water passes only if it follows the real direction of flow, shows water that is really there,
   and can be stopped.

## Measured on this map

### 2026-12-29, at `5410142`: the elevation tint is not one ordered ramp

The `color-relief` stops in `src/style.ts`, converted to CIELAB lightness (L\*, sRGB, D65):

| Elevation | Colour | L\* |
|---|---|---|
| -430 m | `#dcb29c` | 75.7 |
| -370 m | `#e8c9b6` | 83.1 |
| -250 m | `#edd5c5` | 86.8 |
| -50 m | `#f1e5da` | 91.6 |
| 20 m | `#f2f0ea` | 94.8 |
| 300 m | `#f3ecdc` | 93.5 |
| 650 m | `#f0e3ca` | 90.7 |
| 1000 m | `#e9d5b7` | 86.2 |
| 1600 m | `#dcc4a9` | 80.5 |
| 2200 m | `#ebe5de` | 91.2 |
| 2800 m | `#fdfcfa` | 99.0 |

Lightness turns round twice: it rises to sea level, falls to 1,600 m, and rises again to the top. The first
turn is the design (the README: paper by the sea, ochre in the hills, rose below sea level). Two things
follow that the design did not ask for. Distances are in CAM02-UCS, where about 1 is roughly the smallest
step an eye sees between two patches side by side.

| Pair | Normal vision | Red-green deficiency (deuteranopia) |
|---|---|---|
| -400 m against its closest hill colour, 1,600 m | 3.5 | 0.9 |
| -370 m against its closest hill colour, about 1,400 m | 3.1 | 1.5 |
| -300 m against its closest hill colour, about 1,150 m | 3.4 | 2.4 |
| 2,200 m against its closest low colour, about sea level | 1.6 | not run |
| 2,400 m against its closest low colour, sea level | 0.7 | not run |
| For scale: 300 m against 650 m, neighbouring stops | 3.7 | not run |

- **The rose does not belong to the rift alone.** The Dead Sea shore and a hill 1,500 m above it are about
  as far apart in colour as two neighbouring bands of the same hillside, and for a reader with a red-green
  deficiency most of that gap goes. The hue shift from rose to ochre is carrying the whole difference.
- **The top of the Hermon wears the coastal plain's paper.** Above about 2,000 m the tint returns to within
  2 of the sea-level colour.

Limits of this measurement: it is the tint alone, as defined, before the hillshade and land cover that are
drawn over it, and not a drawn picture. Colours between stops were interpolated in sRGB, as the style asks.
The colour-vision simulation is the Machado model at full severity. Computed with colorspacious 1.1.2; the
script is not in this repository.

## A pasted survey, checked

On 29 December 2026 the owner pasted an AI-written survey (Gemini, by his account) titled "The Science and
Art of Cartography: What Makes a Good Map". It is not a source. This is what holds after checking.

**Worth taking**

- Truth as a criterion of its own. The nine above graded look and use, and tested truth only inside single
  steps. It is now the rule above the nine.
- Colour ramps must be ordered in lightness and survive colour-vision deficiency, with Crameri and others
  2020 as the source. The test was already in criterion 4; the survey supplied the citation and the reason
  to run it, and the measurement above is the result.

**Already covered, no new evidence:** figure-ground over a quiet base (1 and 4), type as part of the map
(2), generalization across zoom (3), designed relief (5), little interface (6), abstraction over
photorealism in 3D (7).

**Does not apply to this map:** projection choice and the modifiable areal unit problem. Both matter for
world maps and for statistics drawn on zones. A terrain map of one country has neither problem.

**Wrong or overstated**

- It gives no test for any of its five criteria, and has nothing on motion, response or pull.
- Its exemplars are the same ten reference sites, described in the words they were handed to it with,
  including three descriptions that reading the sites had already corrected: Open Infrastructure Map
  separates voltages by colour in eight steps (plus two special classes), with width a weaker second cue,
  not "more than ten" tiers by stroke weight; Global Fishing Watch's main layer is a grid of activity cells,
  not vessel tracks, and additive blending was not confirmed; the sketch edges in Raluca Nicola's story are
  a feature of Esri's SDK in a 2021 comparison of four styles.
- "Human Terrain solves" the areal unit problem: a 250 m grid is still an areal unit.
- "Automated hillshading" against "designed" relief is a false split. Swiss-style relief has been computed
  for two decades (Jenny 2001; Jenny and Hurni 2006).
- "Far faster than orthophotos" for PeakFinder and "gray mud" for analytical hillshade are opinions with no
  test behind them.

**Its references:** the nine works exist as cited, as far as general knowledge goes. Only Crameri and
others 2020 was opened (main text). The rest are paywalled books or papers and were not read.

## Not read

Paywalled, known here only through the sources above: Imhof 1982, *Cartographic Relief Presentation*;
Imhof 1975, "Positioning Names on Maps"; Bertin, *Semiology of Graphics*; Robinson, *The Look of Maps*;
Dent; MacEachren, *How Maps Work*; Monmonier, *How to Lie with Maps*; Töpfer and Pillewizer 1966;
Häberling, Bär and Hurni 2008 (the paper closest to criterion 7); Semmo and others 2015 (abstract only);
Karssen 1980; Field and Demaj 2012; Tufte in the original; DiBiase and others 1992; Brewer's papers; the
Swiss Society of Cartography's handbook.

## Sources

- Biland, J. and Çöltekin, A. (2017). An empirical assessment of the impact of the light direction on the
  relief inversion effect in shaded relief maps: NNW is better than NW. *Cartography and Geographic
  Information Science* 44(4), 358-372.
- British Cartographic Society Design Group (1999). Five principles of cartographic design. Read through
  Krygier, J. (2008), [More Principles of Map Design](https://makingmaps.net/2008/02/05/more-principles-of-map-design/).
- Buckley, A. (2011). [Design principles for cartography](https://www.esri.com/arcgis-blog/products/product/mapping/design-principles-for-cartography/). ArcGIS Blog.
- Christophe, S. (2019). [Color Theory](https://gistbok-ltb.ucgis.org/current/print/concept/CV-03-009). GIS&T Body of Knowledge.
- Crameri, F., Shephard, G. and Heron, P. (2020). [The misuse of colour in science communication](https://pmc.ncbi.nlm.nih.gov/articles/PMC7595127). *Nature Communications* 11, 5444.
- Dumont, M., Touya, G. and Duchêne, C. (2017). Alternative transitions between existing representations in
  multi-scale maps. International Cartographic Conference 2017.
- ETH Zurich, Institute of Cartography and Geoinformation. [Relief shading: light direction](https://ikgrelief.ethz.ch/design/light-direction/).
- Guidero, E. (2017). [Typography](https://gistbok-ltb.ucgis.org/current/concept/CV-03-010). GIS&T Body of Knowledge.
- Harrower, M. and Fabrikant, S. (2008). The role of map animation for geographic visualization. In Dodge,
  McDerby and Turner (eds), *Geographic Visualization*, Wiley.
- Jenny, B. (2001). An interactive approach to analytical relief shading. *Cartographica* 38(1-2), 67-75.
- Jenny, B. and Hurni, L. (2006). Swiss-style colour relief shading modulated by elevation and by exposure
  to illumination. *The Cartographic Journal* 43(3), 198-207.
- Jenny, B., Jenny, H. and Räber, S. (2008). Map design for the Internet. In Peterson (ed.), *International
  Perspectives on Maps and the Internet*, Springer, 31-48.
- Jenny, B. and others (2020). [Cartographic relief shading with neural networks](https://arxiv.org/pdf/2010.01256).
- Jobst, M. and Döllner, J. (2008). [3D city model visualization with cartography-oriented design](https://www.corp.at/archive/CORP2008_35.pdf). REAL CORP 2008, 507-515.
- Kennelly, P. and Stewart, J. (2014). General sky models for illuminating terrains. *International Journal
  of Geographical Information Science* 28(2), 383-406.
- Kent, A. (2012). [From a dry statement of facts to a thing of beauty](https://cartographicperspectives.org/index.php/journal/article/download/cp73-kent/html?inline=1). *Cartographic Perspectives* 73.
- Kent, A., Field, K., Jenny, B. and Hopfstock, A. (2012). [Cartographic design and aesthetics "FAQ"](https://cartographicperspectives.org/index.php/journal/article/download/cp73-kent-et-al/html?inline=1). *Cartographic Perspectives* 73.
- Ledermann, F. (2022). The effect of display pixel density on the minimum legible size of fundamental
  cartographic symbols. *The Cartographic Journal*.
- Lokka, I. and others (2018). [Virtual environments as memory training devices in navigational tasks for older adults](https://pmc.ncbi.nlm.nih.gov/articles/PMC6050286). *Scientific Reports*.
- Patterson, T. (2002). [Getting Real: reflecting on the new look of National Park Service maps](https://shadedrelief.com/realism/index.html).
- Raposo, P. (2017). [Scale and Generalization](https://gistbok-ltb.ucgis.org/current/concept/CV-03-004). GIS&T Body of Knowledge.
- Roth, R. (2013). Interactive maps: what we know and what we need to know. *Journal of Spatial Information
  Science* 6, 59-115.
- Roth, R. (2017). [User Interface and User Experience (UI/UX) Design](https://gistbok-ltb.ucgis.org/current/concept/CV-05-013). GIS&T Body of Knowledge.
- Tait, A. (2018). [Visual Hierarchy and Layout](https://gistbok-ltb.ucgis.org/current/concept/CV-03-007). GIS&T Body of Knowledge.
- Tversky, B., Morrison, J. and Bétrancourt, M. (2002). Animation: can it facilitate? *International Journal
  of Human-Computer Studies* 57, 247-262.
- Vaaraniemi, M., Freidank, M. and Westermann, R. (2012). Enhancing the visibility of labels in 3D
  navigation maps. 3D GeoInfo 2012.
- W3C. [Understanding Success Criterion 1.4.3: Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), WCAG 2.2.
- White, T. (2017). [Symbolization and the Visual Variables](https://gistbok-ltb.ucgis.org/current/print/concept/CV-03-008). GIS&T Body of Knowledge.
- Woodruff, A., Landay, J. and Stonebraker, M. (1998). Constant information density in zoomable interfaces.
  Venue and year from memory.
