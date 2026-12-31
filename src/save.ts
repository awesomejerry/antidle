import {
  LANG_KEY,
  SAVE_KEY,
  SAVE_VERSION,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
} from './sim/constants';

export interface SaveV3 {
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
  tick: number;
  paintSupply: number;
  dugOnce: boolean;
  paintedOnce: boolean;
  sawOverview: boolean;
  pheroIndex: number[];
  pheroValue: number[];
  pheroPainted: number[];
}

export type SaveV2 = SaveV3;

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
  tick?: unknown;
  paintSupply?: unknown;
  dugOnce?: unknown;
  paintedOnce?: unknown;
  sawOverview?: unknown;
  pheroIndex?: unknown;
  pheroValue?: unknown;
  pheroPainted?: unknown;
}

function queenOf(value: unknown): [number, number, number] | null | undefined {
  if (value === null) return null;
  if (Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n))) {
    return value as [number, number, number];
  }
  return undefined;
}

function countOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function numbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((n) => typeof n === 'number' && Number.isFinite(n));
}

/** Load version 1 and 2 saves, filling fields those versions never stored. */
export function migrateSave(data: SaveDisk): SaveV3 | null {
  if (data.version !== 1 && data.version !== 2 && data.version !== SAVE_VERSION) return null;
  if (data.w !== WORLD_W || data.h !== WORLD_H || data.d !== WORLD_D || data.surfaceY !== SURFACE_Y) {
    return null;
  }
  if (typeof data.seed !== 'number' || !Array.isArray(data.dug)) return null;
  const queen = queenOf(data.queen);
  if (queen === undefined) return null;
  const foodCollected = data.version === 1 ? 0 : Math.floor(countOf(data.foodCollected));
  const farFoodCollected = data.version === 1 ? 0 : Math.floor(countOf(data.farFoodCollected));
  const pheroIndex = data.version === SAVE_VERSION ? numbers(data.pheroIndex).map((n) => Math.floor(n)) : [];
  const pheroValue = data.version === SAVE_VERSION ? numbers(data.pheroValue) : [];
  const pheroPainted = data.version === SAVE_VERSION ? numbers(data.pheroPainted) : [];
  const n = Math.min(pheroIndex.length, pheroValue.length, pheroPainted.length);
  return {
    version: SAVE_VERSION,
    seed: data.seed >>> 0,
    w: WORLD_W,
    h: WORLD_H,
    d: WORLD_D,
    surfaceY: SURFACE_Y,
    dug: data.dug.filter((v) => Number.isInteger(v)),
    queen,
    foodCollected,
    farFoodCollected: Math.min(foodCollected, farFoodCollected),
    tick: data.version === SAVE_VERSION ? Math.floor(countOf(data.tick)) : 0,
    paintSupply: data.version === SAVE_VERSION ? countOf(data.paintSupply) : 120,
    dugOnce: data.version === SAVE_VERSION ? data.dugOnce === true : data.dug.length > 0 || queen !== null,
    paintedOnce: data.version === SAVE_VERSION ? data.paintedOnce === true : false,
    sawOverview: data.version === SAVE_VERSION ? data.sawOverview === true : false,
    pheroIndex: pheroIndex.slice(0, n),
    pheroValue: pheroValue.slice(0, n),
    pheroPainted: pheroPainted.slice(0, n),
  };
}

export function loadSave(): SaveV3 | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return migrateSave(JSON.parse(raw) as SaveDisk);
  } catch {
    return null;
  }
}

export function writeSave(save: SaveV3): void {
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
