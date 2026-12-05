import { describe, expect, it } from 'vitest';
import { edgeTable, triTable } from './mcTables';
import { buildIsosurface } from './marchingCubes';

function emptySolid(w: number, h: number, d: number, fill: (x: number, y: number, z: number) => boolean): Uint8Array {
  const solid = new Uint8Array(w * h * d);
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (fill(x, y, z)) solid[x + w * (y + h * z)] = 1;
      }
    }
  }
  return solid;
}

describe('marching cubes', () => {
  it('has a full pair of lookup tables', () => {
    expect(edgeTable.length).toBe(256);
    expect(triTable.length).toBe(256);
    expect(edgeTable[0]).toBe(0);
    expect(edgeTable[255]).toBe(0);
    expect(triTable[0]).toEqual([]);
    expect(triTable[255]).toEqual([]);
  });

  it('meshing empty air produces no triangles', () => {
    const solid = emptySolid(6, 4, 6, () => false);
    const mesh = buildIsosurface({ solid, w: 6, h: 4, d: 6, surfaceY: 2 });
    expect(mesh.indices.length).toBe(0);
  });

  it('a soil slab has an upward-facing top', () => {
    const w = 8;
    const h = 6;
    const d = 8;
    const surfaceY = 3;
    const solid = emptySolid(w, h, d, (_x, y) => y < surfaceY);
    const mesh = buildIsosurface({ solid, w, h, d, surfaceY });
    expect(mesh.indices.length).toBeGreaterThan(30);
    let ny = 0;
    let tops = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      if (mesh.positions[i + 1] > surfaceY - 0.2) {
        ny += mesh.normals[i + 1];
        tops++;
      }
    }
    expect(tops).toBeGreaterThan(10);
    expect(ny / tops).toBeGreaterThan(0.65);
  });

  it('carving an interior voxel adds surface', () => {
    const w = 9;
    const h = 9;
    const d = 9;
    const solid = emptySolid(w, h, d, (_x, y) => y < 7);
    const before = buildIsosurface({ solid, w, h, d, surfaceY: 7 }).indices.length;
    solid[4 + w * (3 + h * 4)] = 0;
    const after = buildIsosurface({ solid, w, h, d, surfaceY: 7 }).indices.length;
    expect(after).toBeGreaterThan(before);
  });
});
