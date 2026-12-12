import { addProtocol } from 'maplibre-gl';
import { DEM_UPSTREAM } from './config';

export const DEM_PROTOCOL = 'ildem';

/**
 * The upstream DEM carries sea-floor bathymetry, so with 3D terrain on, the Mediterranean and the
 * Gulf of Eilat render as deep basins rather than a water surface. Elevation alone cannot tell
 * sea floor from the Jordan Rift, which is legitimately below sea level (Dead Sea about -430 m,
 * Kinneret about -210 m), so the mask is geographic: every land cell below 0 m in this region
 * lies east of 35.25°E and south of 33.35°N.
 */
function isOpenSea(lon: number, lat: number): boolean {
  return lon < 35.25 || lat > 33.35;
}

async function loadClampedTile(z: number, x: number, y: number, signal: AbortSignal): Promise<ImageBitmap> {
  const res = await fetch(`${DEM_UPSTREAM}/${z}/${x}/${y}.png`, { signal });
  if (!res.ok) throw new Error(`DEM tile ${z}/${x}/${y}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const size = bitmap.width;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const img = ctx.getImageData(0, 0, size, size);
  const px = img.data;
  const n = 2 ** z;

  for (let row = 0; row < size; row++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (row + 0.5) / size)) / n))) * 180) / Math.PI;
    for (let col = 0; col < size; col++) {
      const i = (row * size + col) * 4;
      // Terrarium: elevation = R*256 + G + B/256 - 32768, so R < 128 means below sea level.
      if (px[i] >= 128) continue;
      const lon = ((x + (col + 0.5) / size) / n) * 360 - 180;
      if (isOpenSea(lon, lat)) {
        px[i] = 128;
        px[i + 1] = 0;
        px[i + 2] = 0;
      }
    }
  }
  return createImageBitmap(img);
}

/** Registers `ildem://{z}/{x}/{y}`: Terrarium tiles with open-sea bathymetry flattened to 0 m. */
export function registerDemProtocol(): void {
  addProtocol(DEM_PROTOCOL, async (params, abortController) => {
    const [z, x, y] = params.url.slice(`${DEM_PROTOCOL}://`.length).split('/').map(Number);
    return { data: await loadClampedTile(z, x, y, abortController.signal) };
  });
}
