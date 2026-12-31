import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVE_KEY, SAVE_VERSION, SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './sim/constants';
import { loadSave, migrateSave, writeSave } from './save';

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

describe('save migration', () => {
  it('round-trips food counts and still loads a version 1 save', () => {
    writeSave({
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
    });
    expect(loadSave()).toMatchObject({
      version: 2,
      seed: 21,
      dug: [12, 40],
      queen: [16, 7, 16],
      foodCollected: 18,
      farFoodCollected: 5,
    });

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
      version: 2,
      seed: 9,
      dug: [3],
      queen: null,
      foodCollected: 0,
      farFoodCollected: 0,
    });
    expect(migrateSave({ version: 1, seed: 9, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y, dug: [], queen: null })?.foodCollected).toBe(0);
  });
});
