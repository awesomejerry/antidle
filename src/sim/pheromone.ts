/**
 * Conservative diffusion over a 3D grid, then a separate evaporation step.
 * Inactive mask cells (0) neither hold nor receive pheromone.
 * With evaporation 0 and a mask that doesn't change, the total is conserved
 * aside from floating-point rounding.
 */
export function diffuse(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  d: number,
  rate: number,
  mask: Uint8Array | null,
): void {
  dst.fill(0);
  const shareRate = Math.min(1, Math.max(0, rate));
  const dirs = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ] as const;

  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = x + w * (y + h * z);
        if (mask && mask[i] === 0) continue;
        const mass = src[i];
        if (mass === 0) continue;
        const nbs: number[] = [];
        for (const [dx, dy, dz] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= w || ny >= h || nz >= d) continue;
          const j = nx + w * (ny + h * nz);
          if (mask && mask[j] === 0) continue;
          nbs.push(j);
        }
        const share = mass * shareRate;
        dst[i] += mass - share;
        if (nbs.length === 0) {
          dst[i] += share;
        } else {
          const each = share / nbs.length;
          for (const j of nbs) dst[j] += each;
        }
      }
    }
  }
}

/** In-place multiply. `rate` 0.1 turns 100 into 90. */
export function evaporate(field: Float32Array, rate: number): void {
  const keep = 1 - Math.min(1, Math.max(0, rate));
  for (let i = 0; i < field.length; i++) field[i] *= keep;
}

export function fieldSum(field: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < field.length; i++) s += field[i];
  return s;
}
