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
    let topY = 0;
    let topCount = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      if (mesh.normals[i + 1] > 0.7) {
        topY += mesh.positions[i + 1];
        topCount++;
      }
    }
    expect(topCount).toBeGreaterThan(10);
    expect(topY / topCount).toBeGreaterThan(surfaceY - 0.08);
    expect(topY / topCount).toBeLessThan(surfaceY + 0.08);
  });

  it('a carved one-cell shaft keeps walls on the voxel faces', () => {
    const w = 9;
    const h = 9;
    const d = 9;
    const solid = emptySolid(w, h, d, (_x, y) => y < 7);
    solid[4 + w * (5 + h * 4)] = 0;
    const mesh = buildIsosurface({ solid, w, h, d, surfaceY: 7 });
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i];
      const y = mesh.positions[i + 1];
      const z = mesh.positions[i + 2];
      if (y < 5.05 || y > 5.95) continue;
      if (x < 3.2 || x > 5.8 || z < 3.2 || z > 5.8) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    expect(maxX - minX).toBeGreaterThan(0.9);
    expect(maxZ - minZ).toBeGreaterThan(0.9);
    expect(minX).toBeGreaterThan(3.9);
    expect(maxX).toBeLessThan(5.1);
  });

  it('underground soil changes color with depth and keeps grain', () => {
    const w = 9;
    const h = 12;
    const d = 9;
    const surfaceY = 10;
    const solid = emptySolid(w, h, d, (_x, y) => y < surfaceY);
    solid[4 + w * (8 + h * 4)] = 0;
    solid[4 + w * (3 + h * 4)] = 0;
    const mesh = buildIsosurface({ solid, w, h, d, surfaceY });
    const sample = (minY: number, maxY: number): [number, number, number] => {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const y = mesh.positions[i + 1];
        if (y < minY || y > maxY) continue;
        if (mesh.normals[i + 1] > 0.7) continue;
        r += mesh.colors[i];
        g += mesh.colors[i + 1];
        b += mesh.colors[i + 2];
        n++;
      }
      expect(n).toBeGreaterThan(4);
      return [r / n, g / n, b / n];
    };
    const shallow = sample(7.6, 8.6);
    const deep = sample(2.6, 3.6);
    const delta =
      Math.abs(shallow[0] - deep[0]) + Math.abs(shallow[1] - deep[1]) + Math.abs(shallow[2] - deep[2]);
    expect(delta).toBeGreaterThan(0.04);
    const grains = new Set<string>();
    for (let i = 0; i < mesh.colors.length; i += 3) {
      grains.add(mesh.colors[i].toFixed(3));
    }
    expect(grains.size).toBeGreaterThan(6);
  });

  it('lights a shaft floor more than the shaft walls', () => {
    const w = 9;
    const h = 12;
    const d = 9;
    const surfaceY = 10;
    const solid = emptySolid(w, h, d, (_x, y) => y < surfaceY);
    for (let y = 4; y < surfaceY; y++) solid[4 + w * (y + h * 4)] = 0;
    const mesh = buildIsosurface({ solid, w, h, d, surfaceY });
    let floor = 0;
    let floorN = 0;
    let wall = 0;
    let wallN = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i];
      const y = mesh.positions[i + 1];
      const z = mesh.positions[i + 2];
      if (x < 3.4 || x > 5.6 || z < 3.4 || z > 5.6) continue;
      if (y < 3.7 || y > 8.2) continue;
      const lum = mesh.colors[i] + mesh.colors[i + 1] + mesh.colors[i + 2];
      if (mesh.normals[i + 1] > 0.45 && y < 4.6) {
        floor += lum;
        floorN++;
      } else if (Math.abs(mesh.normals[i + 1]) < 0.4 && y > 4.8) {
        wall += lum;
        wallN++;
      }
    }
    expect(floorN).toBeGreaterThan(0);
    expect(wallN).toBeGreaterThan(4);
    expect(floor / floorN).toBeGreaterThan((wall / wallN) * 1.8);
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
