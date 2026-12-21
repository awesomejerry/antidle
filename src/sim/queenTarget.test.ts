import { describe, expect, it } from 'vitest';
import { SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './constants';
import { chooseQueenCell } from './queenTarget';

function soil(): Uint8Array {
  const solid = new Uint8Array(WORLD_W * WORLD_H * WORLD_D);
  for (let z = 0; z < WORLD_D; z++) {
    for (let y = 0; y < SURFACE_Y; y++) {
      for (let x = 0; x < WORLD_W; x++) solid[x + WORLD_W * (y + WORLD_H * z)] = 1;
    }
  }
  return solid;
}

function dig(solid: Uint8Array, x: number, y: number, z: number): void {
  solid[x + WORLD_W * (y + WORLD_H * z)] = 0;
}

describe('chooseQueenCell', () => {
  it('accepts the floor of a dug cell under the cursor', () => {
    const solid = soil();
    dig(solid, 10, 4, 10);
    const choice = chooseQueenCell(solid, 10.5, 4.15, 10.5, 0, 1, 0);
    expect(choice.ok).toBe(true);
    expect(choice.cell).toEqual({ x: 10, y: 4, z: 10 });
    expect(choice.reason).toBeNull();
  });

  it('resolves a click on the wall of a narrow shaft to the floor cell', () => {
    const solid = soil();
    dig(solid, 10, 4, 10);
    dig(solid, 10, 5, 10);
    const choice = chooseQueenCell(solid, 10.96, 4.5, 10.5, -1, 0, 0);
    expect(choice.ok).toBe(true);
    expect(choice.cell).toEqual({ x: 10, y: 4, z: 10 });
  });

  it('snaps from the open cell above a floor down onto that floor', () => {
    const solid = soil();
    dig(solid, 10, 4, 10);
    dig(solid, 10, 5, 10);
    const choice = chooseQueenCell(solid, 10.5, 5.55, 10.5, 0, -1, 0);
    expect(choice.ok).toBe(true);
    expect(choice.cell).toEqual({ x: 10, y: 4, z: 10 });
  });

  it('does not leap across untouched soil to a distant chamber', () => {
    const solid = soil();
    dig(solid, 10, 4, 10);
    const choice = chooseQueenCell(solid, 10.5, 4.4, 14.5, 0, 1, 0);
    expect(choice.ok).toBe(false);
    expect(choice.reason).toBe('solid');
  });

  it('names the surface, solid soil, and bedrock', () => {
    const solid = soil();
    expect(chooseQueenCell(solid, 8.5, 12.2, 8.5, 0, 1, 0).reason).toBe('surface');
    expect(chooseQueenCell(solid, 8.5, 4.4, 8.5, 0, 1, 0).reason).toBe('solid');
    expect(chooseQueenCell(solid, 8.5, 0.2, 8.5, 0, 1, 0).reason).toBe('bedrock');
  });
});
