// Writes the two stream files from a made-up network, so the decoders read bytes that the app did not produce.
// The layout is the "Data contract" of Zeevmala/3D-hydrology.
const pad4 = (n) => (n + 3) & ~3;

export function encodeNetwork({ names, segments }) {
  const n = segments.length, vertices = segments.reduce((sum, s) => sum + s.line.length, 0);
  const text = new TextEncoder().encode(JSON.stringify(names));
  const buffer = new ArrayBuffer(16 + 4 * (n + 1) + 20 * n + 2 * pad4(n) + 8 * vertices + pad4(text.length));
  const view = new DataView(buffer);
  new Uint8Array(buffer).set(new TextEncoder().encode('HYN1'));
  [n, vertices, text.length].forEach((v, i) => view.setUint32(4 + 4 * i, v, true));
  let at = 16, vertex = 0;
  for (const s of [...segments, { line: [] }]) { view.setUint32(at, vertex, true); vertex += s.line.length; at += 4; }
  for (const [key, set] of [['next', 'setInt32'], ['name', 'setInt32'], ['area', 'setFloat32'], ['km', 'setFloat32'], ['outletKm', 'setFloat32']]) {
    for (const s of segments) { view[set](at, s[key] ?? 0, true); at += 4; }
  }
  for (const key of ['dest', 'order']) { segments.forEach((s, i) => view.setUint8(at + i, s[key] ?? 1)); at += pad4(n); }
  for (const [lng, lat] of segments.flatMap((s) => s.line)) {
    view.setInt32(at, Math.round(lng * 1e5), true);
    view.setInt32(at + 4, Math.round(lat * 1e5), true);
    at += 8;
  }
  new Uint8Array(buffer).set(text, at);
  return buffer;
}

export function encodeLookup({ width, height, west, north, cell, seg, join, dist, dest }) {
  const n = width * height;
  const buffer = new ArrayBuffer(40 + 4 * n + 2 * pad4(2 * n) + pad4(n));
  const view = new DataView(buffer);
  new Uint8Array(buffer).set(new TextEncoder().encode('HYL1'));
  view.setUint32(4, width, true);
  view.setUint32(8, height, true);
  [west, north, cell].forEach((v, i) => view.setFloat64(16 + 8 * i, v, true));
  seg.forEach((v, i) => view.setInt32(40 + 4 * i, v, true));
  const joinAt = 40 + 4 * n, distAt = joinAt + pad4(2 * n), destAt = distAt + pad4(2 * n);
  join.forEach((v, i) => view.setUint16(joinAt + 2 * i, v, true));
  dist.forEach((v, i) => view.setUint16(distAt + 2 * i, v, true));
  dest.forEach((v, i) => view.setUint8(destAt + i, v));
  return buffer;
}

/** A > B > C and D > C meet and run C > E > F; G > F joins and F > H > I reaches the Dead Sea. */
export const at = { A: [35, 32], B: [35.1, 31.9], C: [35.2, 31.8], D: [35.3, 32], E: [35.25, 31.7], F: [35.3, 31.6], G: [35.5, 31.7], H: [35.4, 31.5], I: [35.5, 31.5] };
const { A, B, C, D, E, F, G, H, I } = at;
export const NETWORK = {
  names: [{ he: 'נחל אלף', en: 'Nahal Alef' }, { he: 'נחל בית', en: null }, { he: null, en: 'Nahal Gimel' }],
  segments: [
    { line: [A, B, C], next: 2, name: 0, km: 3, outletKm: 6.2, dest: 2 },
    { line: [D, C], next: 2, name: -1, km: 1.5, outletKm: 6.2, dest: 2 },
    { line: [C, E, F], next: 4, name: 1, km: 1.2, outletKm: 5, dest: 2 },
    { line: [G, F], next: 4, name: 2, km: 2.5, outletKm: 5, dest: 2 },
    { line: [F, H, I], next: -1, name: 2, km: 5, outletKm: 0, dest: 2 },
  ],
};
/** Four cells by three, 0.1 degrees each. The fourth column is sea, and the third cell of the second row runs straight out. */
export const LOOKUP = {
  width: 4, height: 3, west: 35, north: 32, cell: 0.1,
  seg: [0, 1, 3, -1, 2, 4, -2, -1, 0, 4, -1, -1],
  join: [1, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0, 0],
  dist: [88, 80, 78, 0, 60, 3, 7, 0, 95, 52, 0, 0],
  dest: [2, 2, 2, 0, 2, 2, 3, 0, 2, 2, 0, 0],
};
/** One byte per vertex: everything fits but the piece from C to E. */
export const FIT = Uint8Array.from([1, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0]);
