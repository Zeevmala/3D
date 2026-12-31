// Run with `npm test`. Each tool opened and driven against a stand-in page and map (tests/helpers/page.mjs).
// This checks the wiring: that a tool opens, reacts to input, asks the map for the right things and cleans up
// after itself. It cannot check what the map draws; that needs a browser and a person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeElement, FakeMap, makeContext, resetPage, text, wait } from './helpers/page.mjs';
import { Popup } from './helpers/maplibre-stub.mjs';
import { encodeLookup, encodeNetwork, FIT, LOOKUP, NETWORK } from './helpers/streams.mjs';

resetPage();
const modules = {
  info: () => import('../src/tools/info.ts'),
  search: () => import('../src/tools/search.ts'),
  measure: () => import('../src/tools/measure.ts'),
  track: () => import('../src/tools/import.ts'),
  sun: () => import('../src/tools/sun-tool.ts'),
  tour: () => import('../src/tools/tour.ts'),
  share: () => import('../src/tools/share.ts'),
  image: () => import('../src/tools/snapshot.ts'),
  streams: () => import('../src/tools/streams.ts'),
};
const { closeCard } = await import('../src/tools/card.ts');
const { distance, formatDistance } = await import('../src/tools/geodesy.ts');
const { CLOSEUP_MINZOOM, DEFAULT_LIGHT, HILLSHADE_EXAGGERATION } = await import('../src/style.ts');
const { PRESETS } = await import('../src/config.ts');

const card = () => document.querySelector('#tool-card');
const button = (label) => card().querySelectorAll('button').find((b) => text(b) === label);
test('measure: clicks draw a line, give its length, close into an area, and the card cleans up', async () => {
  resetPage();
  // Terrain: every tile exists and decodes to 128 * 256 + 250 - 32768 = 250 m.
  globalThis.fetch = async () => ({ ok: true, status: 200, blob: async () => ({}) });
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  FakeElement.canvasPixels = (width, height) => {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) { data[i] = 128; data[i + 1] = 250; }
    return data;
  };
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const measure = await modules.measure();
  measure.open(ctx);

  assert.ok(ctx.clickTaker, 'the tool takes the map clicks');
  assert.equal(map.doubleClickZoom.enabled, false);
  assert.ok(map.getSource('measure') && map.getLayer('measure-line'));

  const a = [34.78, 32.08], b = [34.79, 32.08], c = [34.79, 32.09];
  ctx.clickTaker(map.clickAt(...a));
  ctx.clickTaker(map.clickAt(...a));            // the second click of a double-click
  ctx.clickTaker(map.clickAt(...b));
  assert.ok(text(card()).includes(formatDistance(distance(a, b))), text(card()));
  ctx.clickTaker(map.clickAt(...c));
  const drawn = map.getSource('measure').data.features;
  assert.equal(drawn.filter((f) => f.properties.role === 'vertex').length, 3);
  assert.equal(drawn.find((f) => f.properties.role === 'line').geometry.coordinates.length, 3);

  // A click on the first point closes the shape: an area appears and the perimeter includes the closing side.
  ctx.clickTaker(map.clickAt(a[0] + 0.001, a[1]));
  assert.ok(text(card()).includes('Area'), text(card()));
  assert.ok(text(card()).includes(formatDistance(distance(a, b) + distance(b, c) + distance(c, a))));
  assert.ok(map.getSource('measure').data.features.some((f) => f.properties.role === 'area'));

  // The profile arrives after the debounce: flat terrain at 250 m.
  await wait(350);
  assert.ok(text(card()).includes('Highest250 m'), text(card()));
  assert.ok(card().querySelector('svg'));

  // Undo reopens the shape; Clear empties it.
  button('Undo point').click();
  assert.ok(!text(card()).includes('Area'));
  button('Clear').click();
  assert.equal(map.getSource('measure').data.features.length, 0);

  closeCard();
  assert.equal(ctx.clickTaker, null);
  assert.equal(map.doubleClickZoom.enabled, true);
  assert.equal(map.getSource('measure'), undefined);
  assert.equal(map.getLayer('measure-line'), undefined);
});

test('track import: a dropped file is drawn, framed and handed to the profile card; a bad file says why', async () => {
  resetPage();
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const track = await modules.track();
  const gpx = '<gpx><trk><name>Evening &lt;ride&gt;</name><trkseg><trkpt lat="32.08" lon="34.78"/><trkpt lat="32.09" lon="34.79"/></trkseg></trk></gpx>';
  track.open(ctx, { name: 'ride.gpx', size: gpx.length, text: async () => gpx });
  await wait(20);
  assert.equal(map.getSource('track').data.geometry.coordinates[0].length, 2);
  assert.equal(map.called('fitBounds').length, 1);
  assert.deepEqual(map.called('fitBounds')[0][1], [[34.78, 32.08], [34.79, 32.09]]);
  // The measure card is open under the track's name, shown as text, and the map's clicks stay with click-for-info.
  assert.ok(text(card()).includes('Evening <ride>'));
  assert.ok(text(card()).includes('Length'));
  assert.equal(ctx.clickTaker, null);
  closeCard();
  assert.ok(map.getSource('track'), 'the track stays on the map when the card closes');

  // Reopening offers to remove it.
  track.open(ctx);
  button('Remove the track').click();
  assert.equal(map.getSource('track'), undefined);

  track.open(ctx, { name: 'grid.geojson', size: 80, text: async () => '{"type":"LineString","coordinates":[[178000,632000],[178100,632100]]}' });
  await wait(20);
  assert.ok(text(card()).includes('not WGS84'), text(card()));
  track.open(ctx, { name: 'huge.gpx', size: 1e9, text: async () => { throw new Error('must not be read'); } });
  await wait(20);
  assert.ok(text(card()).includes('too large'));
  closeCard();
});

test('sun: the slider turns the building light, leaves the relief\'s lamp alone, and Default light puts all back', async () => {
  resetPage();
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const sun = await modules.sun();

  // 21 June, 12:40 Israel time: the sun is nearly overhead, a little east of south.
  const position = sun.setSunTime(ctx, '2026-06-21T12:40');
  assert.ok(Math.abs(position.altitude - 81.3) < 0.2);
  assert.equal(sun.getSunTime(), '2026-06-21T12:40');
  // Relief lit from the south reads inside out: valleys look like ridges. The sun here is in the south at every noon.
  const relief = () => map.called('setPaintProperty').filter((c) => c[1] === 'hillshade');
  assert.deepEqual(relief().map((c) => c[2]), ['hillshade-exaggeration']);
  assert.deepEqual(relief().at(-1)[3], HILLSHADE_EXAGGERATION, 'by day the relief is the map\'s own');
  const light = map.called('setLight').at(-1)[1];
  assert.equal(light.anchor, 'map');
  assert.ok(light.position[2] < 10, 'the light is nearly straight above');

  sun.setSunTime(ctx, '2026-06-21T23:00');
  assert.notDeepEqual(relief().at(-1)[3], HILLSHADE_EXAGGERATION, 'at night it is fainter');

  sun.open(ctx);
  assert.ok(text(card()).includes('Sun altitude') || text(card()).includes('below the horizon'));
  assert.ok(ctx.viewChanges > 0, 'the address is told');
  button('Default light').click();
  assert.equal(sun.getSunTime(), null);
  assert.deepEqual(map.called('setLight').at(-1)[1], DEFAULT_LIGHT);
  assert.deepEqual(relief().at(-1)[3], HILLSHADE_EXAGGERATION);
  assert.ok(relief().every((c) => c[2] === 'hillshade-exaggeration'), 'nothing ever turned the lamp');
  // Text that is not a time changes nothing but the reset.
  assert.equal(sun.setSunTime(ctx, 'tomorrow'), null);
  closeCard();
});

test('share: the address follows the toggles, and a shared address sets them', async () => {
  const doc = resetPage('https://example.org/3D/?lang=he#12/32.08/34.78/0/60');
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const share = await modules.share();
  const panel = doc.createElement('aside');
  doc.body.append(panel);
  const changes = [];
  const box = (layer, checked, hiddenRow = false) => {
    const row = doc.createElement('label');
    row.hidden = hiddenRow;
    const input = doc.createElement('input');
    input.dataset.layer = layer;
    input.checked = checked;
    input.addEventListener('change', () => changes.push(layer));
    row.append(input);
    panel.append(row);
    return input;
  };
  const buildings = box('buildings', true), labels = box('labels', true), imagery = box('imagery', false, true), bike = box('bike', false);

  await share.syncAddress(ctx);
  assert.equal(location.search, '?lang=he', 'defaults add nothing to the address');
  bike.checked = true;
  labels.checked = false;
  await share.syncAddress(ctx);
  assert.equal(location.search, '?lang=he&layers=buildings,bike');
  assert.equal(location.hash, '#12/32.08/34.78/0/60', 'the camera is left to MapLibre');

  // The card offers the link and an embed snippet.
  await share.open(ctx);
  const field = card().querySelector('input');
  assert.equal(field.value, 'https://example.org/3D/?lang=he&layers=buildings,bike#12/32.08/34.78/0/60');
  button('Copy link').click();
  await wait(5);
  assert.equal(navigator.clipboard.text, field.value);
  button('Copy embed code').click();
  await wait(5);
  assert.ok(navigator.clipboard.text.startsWith('<iframe src="https://example.org/3D/?lang=he&#38;layers=buildings,bike&#38;embed=1#12/'));
  closeCard();

  // A shared address: layers switch through their own handlers, the hidden imagery row is left alone, the sun is set.
  history.replaceState(null, '', '/3D/?layers=labels,imagery&sun=2026-12-21T08:00#9/31/35/0/40');
  changes.length = 0;
  await share.applyViewState(ctx);
  assert.deepEqual([buildings.checked, labels.checked, imagery.checked, bike.checked], [false, true, false, false]);
  assert.deepEqual(changes.sort(), ['bike', 'buildings', 'labels']);
  assert.equal((await modules.sun()).getSunTime(), '2026-12-21T08:00');
  // Writing the address back keeps what it said.
  await share.syncAddress(ctx);
  assert.equal(location.search, '?layers=labels&sun=2026-12-21T08:00');

  // On a phone and in a narrow embed the whole panel is hidden. The toggles still carry the state.
  (await modules.sun()).setSunTime(ctx, null);
  panel.hidden = true;
  history.replaceState(null, '', '/3D/?layers=buildings,bike');
  await share.applyViewState(ctx);
  assert.deepEqual([buildings.checked, labels.checked, bike.checked], [true, false, true]);
  await share.syncAddress(ctx);
  assert.equal(location.search, '?layers=buildings,bike', 'a hidden panel must not read as every layer off');

  // The share card's link follows the camera while the card is open.
  await share.open(ctx);
  location.hash = '#15/32.1/34.9/10/50';
  map.fire('moveend');
  await wait(5);
  assert.ok(card().querySelector('input').value.endsWith('?layers=buildings,bike#15/32.1/34.9/10/50'));
  closeCard();
  assert.equal((map.handlers.get('moveend') ?? []).length, 0);
});

test('presets: the cities open where the close-up buildings are drawn', () => {
  for (const id of ['tlv', 'jlm', 'haifa']) assert.ok(PRESETS.find((p) => p.id === id).zoom >= CLOSEUP_MINZOOM, id);
});

test('tour: flies the presets in order, waits for each to arrive, and gives way when the visitor takes the map', async () => {
  resetPage();
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const tour = await modules.tour();
  tour.open(ctx);
  assert.equal(map.called('flyTo').length, 1);
  assert.deepEqual(map.called('flyTo')[0][1].center, PRESETS[0].center);
  assert.deepEqual(map.called('flyTo')[0][2], { tour: true }, "the tour marks its own camera moves");
  assert.ok(text(card()).includes(`1 / ${PRESETS.length} · ${PRESETS[0].en}`));

  // Next: the interrupted flight's end must not count as the next stop's arrival.
  button('Next').click();
  assert.equal(map.called('flyTo').length, 2);
  map.fire('movestart', { tour: true });     // the tour's own flight starting changes nothing
  map.fire('moveend');                       // the second flight arrives
  await wait(5);
  assert.equal(map.called('easeTo').length, 1, 'one slow turn at the stop');
  assert.ok(text(card()).includes(`2 / ${PRESETS.length}`));

  map.fire('mousedown');                     // the visitor grabs the map
  assert.equal(card(), null);
  map.fire('moveend');
  await wait(5);
  assert.equal(map.called('flyTo').length, 2, 'nothing flies after the stop');
  for (const type of ['mousedown', 'touchstart', 'wheel', 'movestart']) assert.equal((map.handlers.get(type) ?? []).length, 0, type);

  // A camera move the tour did not start (a preset chip, a search result) ends it and is left to run.
  const other = new FakeMap();
  tour.open(makeContext(other, modules));
  other.calls.length = 0;
  other.fire('moveend');                     // the chip's flyTo cuts the tour's flight short...
  other.fire('movestart', {});               // ...and then starts its own
  await wait(5);
  assert.equal(card(), null);
  assert.deepEqual(other.calls, [], 'the tour neither stops the other movement nor starts one of its own');
});

test('click-for-info: one box query on visible layers, values written as text', async () => {
  resetPage();
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  map.zoom = 15;
  for (const id of ['roads-major', 'water', 'buildings-3d']) map.addLayer({ id, layout: {} });
  map.addLayer({ id: 'land-cover', layout: { visibility: 'none' } });
  map.rendered = [
    { layer: { id: 'buildings-3d' }, properties: { name: '<img src=x onerror=alert(1)>', height: 42, height_source: 'osm', height_error: 4.2 } },
    { layer: { id: 'roads-major' }, properties: { class: 'primary' } },
    { layer: { id: 'land-cover' }, properties: { subtype: 'urban' } },
  ];
  const info = await modules.info();
  info.showInfo(ctx, map.clickAt(34.78, 32.08));

  const queries = map.called('queryRenderedFeatures');
  assert.equal(queries.length, 2, 'one for the building under the pixel, one for everything else');
  assert.deepEqual(queries[1][2].layers, ['roads-major', 'water'], 'only layers that exist and are switched on');
  const [[x0, y0], [x1, y1]] = queries[1][1];
  assert.ok(x1 - x0 === 10 && y1 - y0 === 10);

  assert.equal(Popup.open.length, 1);
  const content = Popup.open[0].content;
  const shown = text(content);
  assert.ok(shown.includes('<img src=x onerror=alert(1)>'), 'a name from the data stays text');
  assert.equal(content.querySelectorAll('img').length, 0);
  for (const expected of ['42.0 m', 'OpenStreetMap height tag', '± 4.2 m', 'Ground elevation200 m', '32.08000, 34.78000', 'Road: primary']) {
    assert.ok(shown.includes(expected), `${expected} in: ${shown}`);
  }
  assert.ok(!shown.includes('urban'), 'a hidden layer says nothing');

  // A second click replaces the popup. Below the 3D zoom no building query is made.
  map.zoom = 10;
  map.calls.length = 0;
  info.showInfo(ctx, map.clickAt(34.8, 32.1));
  assert.equal(Popup.open.length, 1);
  assert.equal(map.called('queryRenderedFeatures').length, 1);
  assert.ok(text(Popup.open[0].content).includes("What's here"));
});

test('streams: one drawing per stream, a click follows the rain, and switching off puts everything back', async () => {
  resetPage();
  const asked = [];
  const files = { 'network.bin.gz': encodeNetwork(NETWORK), 'lookup.bin.gz': encodeLookup(LOOKUP), 'fit.bin.gz': FIT.buffer };
  let broken = false;
  globalThis.fetch = async (url) => {
    const name = new URL(url).pathname.split('/').at(-1);
    asked.push(name);
    return { ok: !broken, status: broken ? 503 : 200, arrayBuffer: async () => files[name].slice(0), json: async () => [[[35, 31.9], [35.1, 31.8]]] };
  };
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const filter = ['==', ['get', 'subtype'], 'stream'];
  map.addLayer({ id: 'waterways', type: 'line', filter });
  map.addLayer({ id: 'buildings-flat', type: 'fill' });
  map.addLayer({ id: 'label-hood', type: 'symbol' });
  const { OVERLAYS, giveContext, setOverlay } = await import('../src/overlays.ts');
  giveContext(ctx);
  const overlay = OVERLAYS.find((o) => o.id === 'streams');

  setOverlay(map, overlay, true);
  await wait(30);
  assert.deepEqual(map.getFilter('waterways'), ['literal', false], 'the base map gives its stream lines up');
  assert.ok(map.getLayer('streams') && map.getLayer('streams-flow'));
  assert.deepEqual(asked, ['rivers.json'], 'the 6 MB behind the trace wait for the first click');
  assert.ok(text(card()).includes('dry most of the year'), text(card()));

  // Click-for-info hands its click over. The first try fails and says so; the next one asks again.
  const info = await modules.info();
  const queries = map.called('queryRenderedFeatures').length;
  broken = true;
  const logged = console.error;
  console.error = () => {};
  info.showInfo(ctx, map.clickAt(35.05, 31.95));
  await wait(30);
  console.error = logged;
  assert.ok(text(card()).includes('did not load'), text(card()));
  broken = false;
  info.showInfo(ctx, map.clickAt(35.05, 31.95));
  await wait(30);
  assert.equal(map.called('queryRenderedFeatures').length, queries);
  for (const expected of ['the Dead Sea', '8.8 km', 'Nahal Gimel', 'Where the line is dashed']) assert.ok(text(card()).includes(expected), `${expected} in: ${text(card())}`);
  const roles = () => map.getSource('rain').data.features.map((f) => f.properties.role);
  assert.deepEqual(roles(), ['stream', 'unsure', 'stream', 'overland', 'point']);

  // MapLibre bakes each unbroken run of ground layers into textures of its own, so there is to be one run.
  const draped = [...map.layers.values()].map((l) => ['background', 'fill', 'line'].includes(l.type));
  assert.ok(draped.lastIndexOf(true) < draped.indexOf(false), [...map.layers.keys()].join());

  // The motion can be stopped, and the way shown whole.
  button('Pause the water').click();
  assert.ok(button('Move the water'));
  button('Show the whole way').click();
  assert.deepEqual(map.called('fitBounds').at(-1)[1], [[35.05, 31.5], [35.5, 31.95]]);

  // The sea answers, and draws no line.
  info.showInfo(ctx, map.clickAt(35.35, 31.95));
  await wait(10);
  assert.ok(text(card()).includes('Nothing to follow'), text(card()));
  assert.deepEqual(roles(), ['point']);

  setOverlay(map, overlay, false);
  await wait(10);
  assert.equal(document.querySelector('#tool-card'), null);
  assert.deepEqual(map.getFilter('waterways'), filter);
  assert.equal(map.getSource('rain'), undefined);
  assert.equal(map.getLayer('streams-flow'), undefined);
  // Info answers for itself again.
  info.showInfo(ctx, map.clickAt(35.05, 31.95));
  assert.ok(map.called('queryRenderedFeatures').length > queries);
});

test('search: the index loads once, results follow the typing, Enter flies there', async () => {
  const doc = resetPage();
  let fetched = 0;
  globalThis.fetch = async (url) => {
    fetched += 1;
    assert.equal(url, 'https://example.org/3D/search-index.json');
    return { ok: true, json: async () => ({ version: 1, attribution: 'test', places: [['חיפה', 'Haifa', 34.9984, 32.8191, 0], ['חדרה', 'Hadera', 34.9197, 32.4340, 0], ['', 'Hod HaSharon', 34.89, 32.15, 1]] }) };
  };
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const input = doc.createElement('input'), list = doc.createElement('ul');
  doc.body.append(input, list);
  (await modules.search()).attach(ctx, input, list);

  const type = async (value) => {
    input.value = value;
    input.dispatchEvent({ type: 'input' });
    await wait(10);
  };
  await type('ha');
  assert.deepEqual(list.children.map((li) => text(li)), ['Haifa · חיפהCity', 'Hadera · חדרהCity', 'Hod HaSharonTown']);
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  await type('חד');
  assert.deepEqual(list.children.map((li) => text(li)), ['חדרה · HaderaCity']);
  await type('zzz');
  assert.ok(text(list).includes('No place by that name'));
  await type('');
  assert.equal(list.hidden, true);
  assert.equal(fetched, 1, 'one download for the whole session');

  await type('hai');
  input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.deepEqual(map.called('flyTo')[0][1].center, [34.9984, 32.8191]);
  assert.equal(input.value, 'Haifa');
  assert.equal(list.hidden, true);
  assert.equal(Popup.open.at(-1).text, 'Haifa');
});

test('image export: the frame is copied inside the render event, with the credit line', async () => {
  const doc = resetPage();
  const credit = doc.createElement('div');
  credit.className = 'maplibregl-ctrl-attrib-inner';
  credit.textContent = 'Overture Maps · © OpenStreetMap contributors';
  doc.body.append(credit);
  globalThis.URL.createObjectURL = () => 'blob:test';
  globalThis.URL.revokeObjectURL = () => {};
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  let downloaded = null;
  const originalCreate = doc.createElement;
  doc.createElement = (tag) => {
    const node = originalCreate(tag);
    if (tag === 'a') node.click = () => { downloaded = node; };
    if (tag === 'canvas') doc.lastCanvas = node;
    return node;
  };
  (await modules.image()).open(ctx);
  assert.deepEqual(map.calls.map((c) => c[0]), ['triggerRepaint']);
  assert.equal(doc.lastCanvas.drawn, map.getCanvas(), 'the map frame was copied');
  assert.equal(doc.lastCanvas.text, 'Overture Maps · © OpenStreetMap contributors');
  assert.match(downloaded.download, /^israel-3d-\d{4}-\d{2}-\d{2}-\d{4}\.png$/);
  assert.equal(text(doc.querySelector('.tool-toast')), 'Image saved');

  // Saving a picture of a measured line must not take the line off the map: the open card stays.
  (await modules.measure()).open(ctx);
  ctx.clickTaker(map.clickAt(34.78, 32.08));
  (await modules.image()).open(ctx);
  assert.ok(text(card()).includes('Undo point'));
  assert.ok(map.getSource('measure'));
  closeCard();
});

test('measure: a line survives Esc and another tool, and only Clear empties it', async () => {
  resetPage();
  const map = new FakeMap();
  const ctx = makeContext(map, modules);
  const measure = await modules.measure();
  measure.open(ctx);
  ctx.clickTaker(map.clickAt(34.78, 32.08));
  ctx.clickTaker(map.clickAt(34.79, 32.08));
  const length = formatDistance(distance([34.78, 32.08], [34.79, 32.08]));
  // An Esc that stopped the camera has done its work; the next one closes the card.
  document.dispatchEvent({ type: 'keydown', key: 'Escape', defaultPrevented: true });
  assert.ok(card());
  document.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(card(), null);
  measure.open(ctx);
  assert.ok(text(card()).includes(length));
  (await modules.sun()).open(ctx);
  measure.open(ctx);
  assert.ok(text(card()).includes(length));
  measure.open(ctx);
  assert.ok(text(card()).includes(length), 'pressing the tool again keeps it too');
  button('Clear').click();
  closeCard();
  measure.open(ctx);
  assert.ok(!text(card()).includes(length));
  closeCard();
  (await modules.sun()).setSunTime(ctx, null);
});

test('sun: a time left on shows on the map, opens the card again and can be ended there', async () => {
  resetPage();
  const ctx = makeContext(new FakeMap(), modules);
  const sun = await modules.sun();
  const chip = () => document.querySelector('#sun-chip');
  sun.setSunTime(ctx, '2026-06-21T14:30');
  assert.match(text(chip()), /14:30 · 21\.6\.2026/);
  chip().querySelectorAll('button')[0].click();
  assert.ok(card() && !chip(), 'the card shows the time itself');
  closeCard();
  assert.ok(chip());
  chip().querySelectorAll('button')[1].click();
  assert.equal(chip(), null);
  assert.equal(sun.getSunTime(), null);
});

test('tour: Esc ends it even though the same press stopped the camera', async () => {
  resetPage();
  const ctx = makeContext(new FakeMap(), modules);
  (await modules.tour()).open(ctx);
  document.dispatchEvent({ type: 'keydown', key: 'Escape', defaultPrevented: true });
  assert.equal(card(), null);
});
