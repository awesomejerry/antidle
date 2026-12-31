import { edgeTable, triTable } from './mcTables';

const CORNERS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];

const EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface MeshQuery {
  solid: Uint8Array;
  w: number;
  h: number;
  d: number;
  surfaceY: number;
  /** Inclusive cube-origin range. Origins run from -1 to size-1. */
  ox0?: number;
  ox1?: number;
  oy0?: number;
  oy1?: number;
  oz0?: number;
  oz1?: number;
}

function solidAt(solid: Uint8Array, w: number, h: number, d: number, x: number, y: number, z: number): number {
  if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d) return 0;
  return solid[x + w * (y + h * z)] ? 1 : 0;
}

function fieldAt(
  solid: Uint8Array,
  w: number,
  h: number,
  d: number,
  sx: number,
  sy: number,
  sz: number,
): number {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const z0 = Math.floor(sz);
  const tx = sx - x0;
  const ty = sy - y0;
  const tz = sz - z0;
  const c000 = solidAt(solid, w, h, d, x0, y0, z0);
  const c100 = solidAt(solid, w, h, d, x0 + 1, y0, z0);
  const c010 = solidAt(solid, w, h, d, x0, y0 + 1, z0);
  const c110 = solidAt(solid, w, h, d, x0 + 1, y0 + 1, z0);
  const c001 = solidAt(solid, w, h, d, x0, y0, z0 + 1);
  const c101 = solidAt(solid, w, h, d, x0 + 1, y0, z0 + 1);
  const c011 = solidAt(solid, w, h, d, x0, y0 + 1, z0 + 1);
  const c111 = solidAt(solid, w, h, d, x0 + 1, y0 + 1, z0 + 1);
  const c00 = c000 * (1 - tx) + c100 * tx;
  const c01 = c001 * (1 - tx) + c101 * tx;
  const c10 = c010 * (1 - tx) + c110 * tx;
  const c11 = c011 * (1 - tx) + c111 * tx;
  const c0 = c00 * (1 - ty) + c10 * ty;
  const c1 = c01 * (1 - ty) + c11 * ty;
  return c0 * (1 - tz) + c1 * tz;
}

function normalAt(
  solid: Uint8Array,
  w: number,
  h: number,
  d: number,
  wx: number,
  wy: number,
  wz: number,
): [number, number, number] {
  const sx = wx - 0.5;
  const sy = wy - 0.5;
  const sz = wz - 0.5;
  const e = 0.75;
  let dx = fieldAt(solid, w, h, d, sx + e, sy, sz) - fieldAt(solid, w, h, d, sx - e, sy, sz);
  let dy = fieldAt(solid, w, h, d, sx, sy + e, sz) - fieldAt(solid, w, h, d, sx, sy - e, sz);
  let dz = fieldAt(solid, w, h, d, sx, sy, sz + e) - fieldAt(solid, w, h, d, sx, sy, sz - e);
  dx = -dx;
  dy = -dy;
  dz = -dz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return [0, 1, 0];
  return [dx / len, dy / len, dz / len];
}

function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

function strataColor(depth: number): [number, number, number] {
  // Topsoil, loam, clay, then deep earth. Depth is world units below the grass.
  if (depth < 1.15) return [0.46, 0.3, 0.18];
  if (depth < 3.2) return [0.62, 0.4, 0.2];
  if (depth < 6.2) return [0.68, 0.3, 0.16];
  return [0.34, 0.22, 0.16];
}

function colorAt(
  wx: number,
  wy: number,
  wz: number,
  normal: [number, number, number],
  surfaceY: number,
): [number, number, number] {
  const up = Math.max(0, normal[1]);
  const grassBand = wy > surfaceY - 0.45 ? 1 : 0;
  const grass = up * up * grassBand;
  const depth = Math.max(0, surfaceY - wy);
  const strata = strataColor(depth);
  const grain = 0.84 + 0.28 * hash3(wx * 1.7, wy * 1.9, wz * 1.7);
  const band = 0.94 + 0.12 * Math.sin(wy * 2.4 + hash3(wx, 0, wz) * 1.5);
  const grassR = 0.46;
  const grassG = 0.66;
  const grassB = 0.3;
  let r = strata[0] * grain * band * (1 - grass) + grassR * grass;
  let g = strata[1] * grain * band * (1 - grass) + grassG * grass;
  let b = strata[2] * grain * band * (1 - grass) + grassB * grass;
  const sky = 0.7 + 0.3 * (normal[1] * 0.5 + 0.5);
  const cave = 1 - Math.min(1, depth / Math.max(1, surfaceY)) * 0.12;
  // Side walls and ceilings of a dug cell read darker than the soil mass,
  // so a shaft stays a dark opening instead of blending into the cut.
  const wall = 1 - Math.max(0, normal[1]);
  const cavity = wy < surfaceY - 0.35 ? 1 - 0.64 * wall : 1;
  // Floors catch more light than the shaft walls, so a downward look still has depth.
  const floorLift = wy < surfaceY - 0.2 ? 0.58 + 0.92 * Math.max(0, normal[1]) : 1;
  // Darken wall vertices that sit on a cell edge so the shaft reads as a carved opening.
  const edgeX = Math.min(wx - Math.floor(wx), Math.ceil(wx) - wx);
  const edgeZ = Math.min(wz - Math.floor(wz), Math.ceil(wz) - wz);
  const edge = Math.min(edgeX, edgeZ);
  const ao = wy < surfaceY - 0.3 && wall > 0.4 ? 0.62 + 0.38 * Math.min(1, edge / 0.16) : 1;
  const light = sky * cave * cavity * floorLift * ao;
  r *= light;
  g *= light;
  b *= light;
  return [r, g, b];
}

/** Smooth soil/air boundary. Sample (x,y,z) sits at world (x+0.5, y+0.5, z+0.5). */
export function buildIsosurface(query: MeshQuery): MeshData {
  const { solid, w, h, d, surfaceY } = query;
  const ox0 = query.ox0 ?? -1;
  const oy0 = query.oy0 ?? -1;
  const oz0 = query.oz0 ?? -1;
  const ox1 = query.ox1 ?? w - 1;
  const oy1 = query.oy1 ?? h - 1;
  const oz1 = query.oz1 ?? d - 1;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const weld = new Map<string, number>();

  const cornerValue = new Array<number>(8);
  const cornerPos: Array<[number, number, number]> = new Array(8);

  const addVertex = (wx: number, wy: number, wz: number): number => {
    const key = `${Math.round(wx * 1000)},${Math.round(wy * 1000)},${Math.round(wz * 1000)}`;
    const found = weld.get(key);
    if (found !== undefined) return found;
    const normal = normalAt(solid, w, h, d, wx, wy, wz);
    const color = colorAt(wx, wy, wz, normal, surfaceY);
    const id = positions.length / 3;
    positions.push(wx, wy, wz);
    normals.push(normal[0], normal[1], normal[2]);
    colors.push(color[0], color[1], color[2]);
    weld.set(key, id);
    return id;
  };

  for (let oz = oz0; oz <= oz1; oz++) {
    for (let oy = oy0; oy <= oy1; oy++) {
      for (let ox = ox0; ox <= ox1; ox++) {
        let cube = 0;
        for (let c = 0; c < 8; c++) {
          const cx = ox + CORNERS[c][0];
          const cy = oy + CORNERS[c][1];
          const cz = oz + CORNERS[c][2];
          const value = solidAt(solid, w, h, d, cx, cy, cz);
          cornerValue[c] = value;
          cornerPos[c] = [cx + 0.5, cy + 0.5, cz + 0.5];
          if (value > 0) cube |= 1 << c;
        }
        const mask = edgeTable[cube];
        if (mask === 0) continue;
        const edgeVertex: number[] = [];
        for (let e = 0; e < 12; e++) {
          if ((mask & (1 << e)) === 0) continue;
          const [a, b] = EDGES[e];
          const pa = cornerPos[a];
          const pb = cornerPos[b];
          const va = cornerValue[a];
          const vb = cornerValue[b];
          // Soil is 1 and air is 0, so the surface sits halfway between cell centers.
          // That puts a dug cell's walls on the voxel faces instead of collapsing
          // a one-cell shaft onto the air sample.
          const iso = 0.5;
          const denom = vb - va;
          const t = Math.abs(denom) > 1e-6 ? (iso - va) / denom : 0.5;
          edgeVertex[e] = addVertex(
            pa[0] + (pb[0] - pa[0]) * t,
            pa[1] + (pb[1] - pa[1]) * t,
            pa[2] + (pb[2] - pa[2]) * t,
          );
        }
        const tris = triTable[cube];
        for (let i = 0; i < tris.length; i += 3) {
          indices.push(edgeVertex[tris[i]], edgeVertex[tris[i + 1]], edgeVertex[tris[i + 2]]);
        }
      }
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    indices: Uint32Array.from(indices),
  };
}
