import {
  LANG_KEY,
  SAVE_KEY,
  SAVE_VERSION,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
} from './sim/constants';

export interface SaveV1 {
  version: typeof SAVE_VERSION;
  seed: number;
  w: number;
  h: number;
  d: number;
  surfaceY: number;
  dug: number[];
  queen: [number, number, number] | null;
}

export function loadSave(): SaveV1 | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SaveV1>;
    if (data.version !== SAVE_VERSION) return null;
    if (data.w !== WORLD_W || data.h !== WORLD_H || data.d !== WORLD_D || data.surfaceY !== SURFACE_Y) {
      return null;
    }
    if (typeof data.seed !== 'number' || !Array.isArray(data.dug)) return null;
    const queen = data.queen;
    const queenOk =
      queen === null ||
      (Array.isArray(queen) && queen.length === 3 && queen.every((n) => Number.isFinite(n)));
    if (!queenOk) return null;
    return {
      version: SAVE_VERSION,
      seed: data.seed >>> 0,
      w: WORLD_W,
      h: WORLD_H,
      d: WORLD_D,
      surfaceY: SURFACE_Y,
      dug: data.dug.filter((n) => Number.isInteger(n)),
      queen: queen as SaveV1['queen'],
    };
  } catch {
    return null;
  }
}

export function writeSave(save: SaveV1): void {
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
