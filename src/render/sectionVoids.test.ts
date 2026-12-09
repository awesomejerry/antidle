import { describe, expect, it } from 'vitest';
import { sectionVoidCells } from './sectionVoids';

function soil(w: number, h: number, d: number, surfaceY: number): Uint8Array {
  const solid = new Uint8Array(w * h * d);
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < surfaceY; y++) {
      for (let x = 0; x < w; x++) solid[x + w * (y + h * z)] = 1;
    }
  }
  return solid;
}

describe('section void marks', () => {
  it('marks only the shaft cell the plane cuts', () => {
    const w = 8;
    const h = 10;
    const d = 8;
    const surfaceY = 7;
    const solid = soil(w, h, d, surfaceY);
    for (let y = 2; y < surfaceY; y++) solid[3 + w * (y + h * 4)] = 0;
    const marks = sectionVoidCells(solid, w, h, d, surfaceY, 'y', 4.4);
    expect(marks).toEqual([{ x: 3, y: 4, z: 4 }]);
  });

  it('skips a shaft the plane misses, and skips open sky', () => {
    const w = 6;
    const h = 8;
    const d = 6;
    const surfaceY = 5;
    const solid = soil(w, h, d, surfaceY);
    solid[2 + w * (3 + h * 2)] = 0;
    expect(sectionVoidCells(solid, w, h, d, surfaceY, 'y', 1.2)).toEqual([]);
    expect(sectionVoidCells(solid, w, h, d, surfaceY, 'y', 6.2)).toEqual([]);
  });

  it('stacks a vertical cut through a narrow shaft', () => {
    const w = 6;
    const h = 8;
    const d = 6;
    const surfaceY = 6;
    const solid = soil(w, h, d, surfaceY);
    for (let y = 2; y < surfaceY; y++) solid[4 + w * (y + h * 1)] = 0;
    const marks = sectionVoidCells(solid, w, h, d, surfaceY, 'x', 4.2);
    expect(marks.map((cell) => cell.y)).toEqual([2, 3, 4, 5]);
    expect(marks.every((cell) => cell.x === 4 && cell.z === 1)).toBe(true);
  });
});
