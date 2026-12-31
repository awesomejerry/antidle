import {
  LANG_KEY,
  SAVE_KEY,
  SAVE_VERSION,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
} from './sim/constants';

export interface SaveV2 {
  version: typeof SAVE_VERSION;
  seed: number;
  w: number;
  h: number;
  d: number;
  surfaceY: number;
  dug: number[];
  queen: [number, number, number] | null;
  foodCollected: number;
  farFoodCollected: number;
}

/** @deprecated Use SaveV2. Kept so older call sites can name the save shape. */
export type SaveV1 = SaveV2;

interface SaveDisk {
  version?: number;
  seed?: number;
  w?: number;
  h?: number;
  d?: number;
  surfaceY?: number;
  dug?: unknown;
  queen?: unknown;
  foodCollected?: unknown;
  farFoodCollected?: unknown;
}

function queenOf(value: unknown): [number, number, number] | null | undefined {
  if (value === null) return null;
  if (Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n))) {
    return value as [number, number, number];
  }
  return undefined;
}

/** Accept version 1 saves and fill the food counts they never stored. */
export function migrateSave(data: SaveDisk): SaveV2 | null {
  if (data.version !== 1 && data.version !== SAVE_VERSION) return null;
  if (data.w !== WORLD_W || data.h !== WORLD_H || data.d !== WORLD_D || data.surfaceY !== SURFACE_Y) {
    return null;
  }
  if (typeof data.seed !== 'number' || !Array.isArray(data.dug)) return null;
  const queen = queenOf(data.queen);
  if (queen === undefined) return null;
  const foodCollected =
    data.version === 1 ? 0 : typeof data.foodCollected === 'number' && Number.isFinite(data.foodCollected)
      ? Math.max(0, Math.floor(data.foodCollected))
      : 0;
  const farFoodCollected =
    data.version === 1
      ? 0
      : typeof data.farFoodCollected === 'number' && Number.isFinite(data.farFoodCollected)
        ? Math.max(0, Math.floor(data.farFoodCollected))
        : 0;
  return {
    version: SAVE_VERSION,
    seed: data.seed >>> 0,
    w: WORLD_W,
    h: WORLD_H,
    d: WORLD_D,
    surfaceY: SURFACE_Y,
    dug: data.dug.filter((n) => Number.isInteger(n)),
    queen,
    foodCollected,
    farFoodCollected: Math.min(foodCollected, farFoodCollected),
  };
}

export function loadSave(): SaveV2 | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return migrateSave(JSON.parse(raw) as SaveDisk);
  } catch {
    return null;
  }
}

export function writeSave(save: SaveV2): void {
  localStorage.setItem(SAVE_KEY, JSON.stringify(save));
}

export function clearSave(): void {
  localStorage.removeItem(SAVE_KEY);
}

export function loadLang(): 'zh-TW' | 'en' {
  const value = localStorage.getItem(LANG_KEY);
  return value === 'en' ? 'en' : 'zh-TW';
}

export function writeLang(lang: 'zh-TW' | 'en'): void {
  localStorage.setItem(LANG_KEY, lang);
}

export function dugFromSolid(solid: Uint8Array): number[] {
  const dug: number[] = [];
  for (let i = 0; i < solid.length; i++) {
    const y = Math.floor(i / WORLD_W) % WORLD_H;
    if (y > 0 && y < SURFACE_Y && solid[i] === 0) dug.push(i);
  }
  return dug;
}
