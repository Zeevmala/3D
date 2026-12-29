// Which building tiles the map asks for. The archive holds z13 (footprints) and z14 (blocks), and nothing coarser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetPage } from './helpers/page.mjs';

resetPage();
const { buildingTileZoom } = await import('../src/buildings.ts');

const KM = 1000 / (40075016 * Math.cos((31.5 * Math.PI) / 180));
/** The tile zoom at `km` from the camera, for a camera `far` km from the middle of the view and tilted by `pitch` degrees. */
const at = (km, zoom, far, pitch) => Math.floor(buildingTileZoom(zoom, km * KM, far * KM * Math.cos((pitch * Math.PI) / 180), far * KM));

test('seen from above, footprints fill a large screen: no tile coarser than the archive holds', () => {
  for (const km of [0, 5, 12, 18]) assert.equal(at(km, 13, 9.8, 0), 13);
});

test('blocks are asked for at z14 wherever the camera sees them, and not without end', () => {
  for (const km of [0, 3, 6, 10.9]) assert.equal(at(km, 14.6, 2.6, 60), 14);
  assert.equal(at(12, 14.6, 2.6, 60), 0);
  assert.equal(at(6, 15.2, 1.7, 60), 0, 'the close-up city is drawn there instead');
});

test('at any tilt the middle of the view has its footprints, and a steep view asks for few beyond it', () => {
  for (const pitch of [0, 35, 60, 72]) assert.equal(at(5.7 * Math.sin((pitch * Math.PI) / 180), 13.2, 5.7, pitch), 13);
  assert.equal(at(10, 13.2, 5.7, 72), 0);
});
