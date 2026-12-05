import { describe, expect, it } from 'vitest';
import { diffuse, evaporate, fieldSum } from './pheromone';

function idx(x: number, y: number, z: number, w: number, h: number): number {
  return x + w * (y + h * z);
}

describe('pheromone diffusion', () => {
  it('conserves the total when nothing evaporates', () => {
    const w = 8;
    const h = 8;
    const d = 8;
    const src = new Float32Array(w * h * d);
    const dst = new Float32Array(src.length);
    src[idx(3, 3, 3, w, h)] = 100;
    const mask = new Uint8Array(src.length);
    mask.fill(1);

    let total = fieldSum(src);
    let current = src;
    let next = dst;
    for (let step = 0; step < 40; step++) {
      diffuse(current, next, w, h, d, 0.25, mask);
      total = fieldSum(next);
      expect(total).toBeCloseTo(100, 3);
      const swap = current;
      current = next;
      next = swap;
    }
    expect(current[idx(3, 3, 3, w, h)]).toBeLessThan(100);
    expect(current[idx(3, 3, 4, w, h)]).toBeGreaterThan(0);
    expect(current[idx(0, 0, 0, w, h)]).toBeGreaterThan(0);
  });

  it('does not leak into masked-out cells', () => {
    const w = 4;
    const h = 1;
    const d = 1;
    const src = new Float32Array([10, 0, 0, 0]);
    const dst = new Float32Array(4);
    const mask = new Uint8Array([1, 1, 0, 1]);
    diffuse(src, dst, w, h, d, 1, mask);
    expect(dst[2]).toBe(0);
    expect(fieldSum(dst)).toBeCloseTo(10, 4);
    expect(dst[1]).toBeGreaterThan(0);
  });
});

describe('pheromone evaporation', () => {
  it('decays every cell by the keep factor', () => {
    const field = new Float32Array([100, 40, 1]);
    evaporate(field, 0.1);
    expect(field[0]).toBeCloseTo(90, 6);
    expect(field[1]).toBeCloseTo(36, 6);
    expect(field[2]).toBeCloseTo(0.9, 6);
    for (let i = 0; i < 9; i++) evaporate(field, 0.1);
    expect(field[0]).toBeCloseTo(100 * 0.9 ** 10, 6);
    expect(fieldSum(field)).toBeCloseTo((100 + 40 + 1) * 0.9 ** 10, 5);
  });
});
