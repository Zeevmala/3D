// Run with `npm test`. Track files are other people's data: the parser must read the common shapes and refuse the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_TRACK_POINTS, parseGeoJson, parseGpx, parseTrack, trackBounds, TrackFileError } from '../src/tools/track.ts';

const refuses = (fn, reason) => assert.throws(fn, (e) => e instanceof TrackFileError && e.reason === reason);

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>File name</name></metadata>
  <wpt lat="31.5" lon="35.0"><name>A waypoint</name></wpt>
  <!-- <trkseg><trkpt lat="0" lon="0"/></trkseg> -->
  <trk>
    <name>Ramon rim &amp; back</name>
    <trkseg>
      <trkpt lat="30.6100" lon="34.8010"><ele>850</ele><time>2026-03-01T06:00:00Z</time></trkpt>
      <trkpt lon='34.8020' lat='30.6110'/>
      <trkpt
         lat = "30.6120"
         lon = "34.8030" ></trkpt>
      <trkpt lat="30.6120" lon="34.8030"/>
    </trkseg>
    <trkseg>
      <trkpt lat="30.7" lon="34.9"/><trkpt lat="30.71" lon="34.91"/>
    </trkseg>
    <trkseg><trkpt lat="30.8" lon="34.95"/></trkseg>
  </trk>
  <rte><rtept lat="31.0" lon="35.0"/><rtept lat="31.1" lon="35.1"/></rte>
</gpx>`;

test('GPX: segments and routes become lines, waypoints and comments do not', () => {
  const track = parseGpx(GPX);
  assert.equal(track.name, 'Ramon rim & back');
  // Longitude first. The repeated point is dropped, and so is the one-point segment.
  assert.deepEqual(track.lines, [
    [[34.801, 30.61], [34.802, 30.611], [34.803, 30.612]],
    [[34.9, 30.7], [34.91, 30.71]],
    [[35.0, 31.0], [35.1, 31.1]],
  ]);
  assert.deepEqual(trackBounds(track.lines), [34.801, 30.61, 35.1, 31.1]);
});

test('GPX: a namespace prefix and a missing name are fine', () => {
  const track = parseGpx('<gpx:gpx><gpx:trk><gpx:trkseg><gpx:trkpt lat="32" lon="35"/><gpx:trkpt lat="32.1" lon="35.1"/></gpx:trkseg></gpx:trk></gpx:gpx>');
  assert.equal(track.name, null);
  assert.equal(track.lines[0].length, 2);
});

test('GPX: bad files are refused with a reason', () => {
  refuses(() => parseGpx('<html><body>not a track</body></html>'), 'not-a-track');
  refuses(() => parseGpx('<gpx><wpt lat="32" lon="35"/></gpx>'), 'empty');
  refuses(() => parseGpx('<gpx><trk><trkseg><trkpt lat="632000" lon="178000"/><trkpt lat="632100" lon="178100"/></trkseg></trk></gpx>'), 'not-wgs84');
  refuses(() => parseGpx('<gpx><trk><trkseg><trkpt lat="abc" lon="35"/><trkpt lat="32" lon="35"/></trkseg></trk></gpx>'), 'not-wgs84');
  refuses(() => parseGpx('<gpx><trk><trkseg><trkpt lon="35"/><trkpt lat="32" lon="35"/></trkseg></trk></gpx>'), 'not-wgs84');
});

test('GeoJSON: lines are found wherever they sit', () => {
  const file = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { name: 'Coast ride' }, geometry: { type: 'LineString', coordinates: [[34.76, 32.05, 12], [34.77, 32.06, 14]] } },
      { type: 'Feature', properties: null, geometry: { type: 'MultiLineString', coordinates: [[[34.8, 32.1], [34.81, 32.11]], [[34.9, 32.2], [34.91, 32.21]]] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [34.8, 32.1] } },
      { type: 'Feature', properties: {}, geometry: null },
      { type: 'Feature', properties: {}, geometry: { type: 'GeometryCollection', geometries: [{ type: 'Polygon', coordinates: [[[35, 31], [35.1, 31], [35.1, 31.1], [35, 31]]] }] } },
    ],
  };
  const track = parseGeoJson(JSON.stringify(file));
  assert.equal(track.name, 'Coast ride');
  assert.equal(track.lines.length, 4);
  // Heights in the file are dropped: the profile reads the map's own terrain.
  assert.deepEqual(track.lines[0], [[34.76, 32.05], [34.77, 32.06]]);
  assert.equal(parseGeoJson(JSON.stringify({ type: 'LineString', coordinates: [[35, 31], [35.1, 31.1]] })).lines.length, 1);
});

test('GeoJSON: bad files are refused with a reason', () => {
  refuses(() => parseGeoJson('{not json'), 'not-a-track');
  refuses(() => parseGeoJson('[1,2,3]'), 'not-a-track');
  refuses(() => parseGeoJson('{"type":"Feature","geometry":{"type":"Point","coordinates":[35,31]},"properties":{}}'), 'empty');
  refuses(() => parseGeoJson('{"type":"LineString","coordinates":[["a","b"],[1,2]]}'), 'not-a-track');
  refuses(() => parseGeoJson('{"type":"LineString","coordinates":"nope"}'), 'not-a-track');
  // Israel TM grid metres, not degrees.
  refuses(() => parseGeoJson('{"type":"LineString","coordinates":[[178000,632000],[178100,632100]]}'), 'not-wgs84');
});

test('the format is taken from the content, and a huge file is refused', () => {
  assert.equal(parseTrack(`\uFEFF  ${GPX}`).lines.length, 3);
  assert.equal(parseTrack(' {"type":"LineString","coordinates":[[35,31],[35.1,31.1]]}').lines.length, 1);
  refuses(() => parseTrack('lat,lon\n32,35'), 'not-a-track');
  const many = Array.from({ length: MAX_TRACK_POINTS + 1 }, (_, i) => [34 + i * 1e-6, 31]);
  refuses(() => parseGeoJson(JSON.stringify({ type: 'LineString', coordinates: many })), 'too-big');
});
