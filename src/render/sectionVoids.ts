export interface VoidCell {
  x: number;
  y: number;
  z: number;
}

/**
 * Underground air cells the cross-section plane passes through.
 * A one-voxel shaft becomes one tile on the cut, so the hole stays visible
 * even when the soil mesh rounds it shut.
 */
export function sectionVoidCells(
  solid: Uint8Array,
  w: number,
  h: number,
  d: number,
  surfaceY: number,
  axis: 'x' | 'y' | 'z',
  cut: number,
): VoidCell[] {
  const out: VoidCell[] = [];
  for (let z = 0; z < d; z++) {
    for (let y = 1; y < surfaceY && y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (solid[x + w * (y + h * z)] === 1) continue;
        const origin = axis === 'x' ? x : axis === 'y' ? y : z;
        if (cut < origin || cut >= origin + 1) continue;
        out.push({ x, y, z });
      }
    }
  }
  return out;
}
