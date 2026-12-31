import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVE_KEY, SAVE_VERSION, SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './sim/constants';
import { loadSave, migrateSave, writeSave, type SaveV3 } from './save';
import { Simulation } from './sim/simulation';

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
});

function sample(): SaveV3 {
  return {
    version: SAVE_VERSION,
    seed: 21,
    w: WORLD_W,
    h: WORLD_H,
    d: WORLD_D,
    surfaceY: SURFACE_Y,
    dug: [12, 40],
    queen: [16, 7, 16],
    foodCollected: 18,
    farFoodCollected: 5,
    tick: 300,
    paintSupply: 44,
    dugOnce: true,
    paintedOnce: true,
    sawOverview: true,
    pheroIndex: [100, 200],
    pheroValue: [12.5, 40],
    pheroPainted: [0, 18],
  };
}

describe('save migration', () => {
  it('round-trips clock, scent, supply, and onboarding, and still loads older saves', () => {
    writeSave(sample());
    expect(localStorage.getItem(SAVE_KEY)).toContain('"tick":300');
    expect(loadSave()).toMatchObject(sample());

    localStorage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        seed: 9,
        w: WORLD_W,
        h: WORLD_H,
        d: WORLD_D,
        surfaceY: SURFACE_Y,
        dug: [3],
        queen: null,
      }),
    );
    expect(loadSave()).toMatchObject({
      version: 3,
      seed: 9,
      foodCollected: 0,
      tick: 0,
      pheroIndex: [],
      paintedOnce: false,
    });

    localStorage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 2,
        seed: 9,
        w: WORLD_W,
        h: WORLD_H,
        d: WORLD_D,
        surfaceY: SURFACE_Y,
        dug: [3],
        queen: [16, 7, 16],
        foodCollected: 11,
        farFoodCollected: 2,
      }),
    );
    expect(loadSave()).toMatchObject({
      version: 3,
      foodCollected: 11,
      farFoodCollected: 2,
      tick: 0,
      paintSupply: 120,
    });
    expect(migrateSave({ version: 1, seed: 9, w: 1, h: 1, d: 1, surfaceY: 1, dug: [], queen: null })).toBeNull();
  });

  it('writes the latest colony snapshot immediately', () => {
    const save = sample();
    save.foodCollected = 429;
    writeSave(save);
    expect(loadSave()?.foodCollected).toBe(429);
    expect(loadSave()?.tick).toBe(300);
    expect(loadSave()?.paintSupply).toBe(44);
  });

  it('restores tick, paint supply, and both scent grids into the simulation', () => {
    const sim = new Simulation({ seed: 21, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y });
    sim.restoreProgress(300, 44, [100, 200], [12.5, 40], [0, 18]);
    expect(sim.tickCount).toBe(300);
    expect(sim.paintSupply).toBe(44);
    expect(sim.pheromoneAt(100 % WORLD_W, Math.floor(100 / WORLD_W) % WORLD_H, Math.floor(100 / (WORLD_W * WORLD_H)))).toBeCloseTo(12.5);
    const packed = sim.packPheromone(0.3);
    expect(Array.from(packed.index)).toEqual(expect.arrayContaining([100, 200]));
    const paintAt = Array.from(packed.index).indexOf(200);
    expect(packed.painted[paintAt]).toBeCloseTo(18);
  });
});
