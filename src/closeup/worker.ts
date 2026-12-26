/// <reference lib="webworker" />
/** Decodes a tile and builds its meshes away from the page's main thread, so a new tile does not stall a frame. */
import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { buffersOf, buildTile, type CellMesh, type Footprint, type MeshOptions } from './mesh';

export interface BuildRequest { id: number; bytes: Uint8Array; options: MeshOptions }
export type BuildAnswer = { id: number; cells: CellMesh[] } | { id: number; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = ({ data }: MessageEvent<BuildRequest>) => {
  try {
    const footprints: Footprint[] = [];
    if (data.bytes.byteLength) {
      const { layers } = new VectorTile(new PbfReader(data.bytes));
      for (const name of ['building', 'building_part']) {
        const layer = layers[name];
        for (let i = 0; i < (layer?.length ?? 0); i++) {
          const feature = layer.feature(i);
          // Type 3 is a polygon. A building with parts is drawn by its parts, as in the plain layer.
          if (feature.type !== 3 || feature.properties.has_parts === true) continue;
          footprints.push({ properties: feature.properties as Footprint['properties'], polygons: classifyRings(feature.loadGeometry()) });
        }
      }
    }
    const cells = buildTile(footprints, data.options);
    scope.postMessage({ id: data.id, cells } satisfies BuildAnswer, cells.flatMap(buffersOf));
  } catch (error) {
    scope.postMessage({ id: data.id, error: String(error) } satisfies BuildAnswer);
  }
};
