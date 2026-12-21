import { SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './constants';
import type { QueenReject } from './simulation';

export interface QueenCell {
  x: number;
  y: number;
  z: number;
}

export interface QueenChoice {
  cell: QueenCell | null;
  ok: boolean;
  reason: QueenReject | null;
}

function inBounds(x: number, y: number, z: number): boolean {
  return x >= 0 && y >= 0 && z >= 0 && x < WORLD_W && y < WORLD_H && z < WORLD_D;
}

function solidAt(solid: Uint8Array, x: number, y: number, z: number): boolean {
  if (!inBounds(x, y, z)) return false;
  return solid[x + WORLD_W * (y + WORLD_H * z)] === 1;
}

/** Why this exact cell cannot hold the queen. Null means it can. */
export function queenRejectAt(solid: Uint8Array, x: number, y: number, z: number): QueenReject | null {
  if (!inBounds(x, y, z)) return 'bounds';
  if (y === 0) return 'bedrock';
  if (y >= SURFACE_Y) return 'surface';
  if (solidAt(solid, x, y, z)) return 'solid';
  if (!solidAt(solid, x, y - 1, z)) return 'nofloor';
  return null;
}

/**
 * Pick a dug floor cell near the cursor. A click on the wall of a narrow
 * shaft still resolves to the air cell beside that wall.
 */
export function chooseQueenCell(
  solid: Uint8Array,
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
): QueenChoice {
  const seen = new Set<string>();
  const candidates: Array<QueenCell & { dist: number }> = [];
  // Clicks on a wall should still land in the air beside that wall, but not
  // leap across two cells of untouched soil.
  const maxReach2 = 1.9 * 1.9;
  const consider = (x: number, y: number, z: number, dist: number) => {
    const key = `${x},${y},${z}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ x, y, z, dist });
  };

  for (const sign of [1, -1]) {
    consider(
      Math.floor(px + nx * 0.45 * sign),
      Math.floor(py + ny * 0.45 * sign),
      Math.floor(pz + nz * 0.45 * sign),
      0.05,
    );
  }
  const bx = Math.floor(px);
  const by = Math.floor(py);
  const bz = Math.floor(pz);
  for (let dz = -2; dz <= 2; dz++) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = bx + dx;
        const y = by + dy;
        const z = bz + dz;
        const ddx = x + 0.5 - px;
        const ddy = y + 0.5 - py;
        const ddz = z + 0.5 - pz;
        consider(x, y, z, ddx * ddx + ddy * ddy + ddz * ddz);
      }
    }
  }

  let best: (QueenCell & { dist: number }) | null = null;
  let nearest: (QueenCell & { dist: number }) | null = null;
  for (const cell of candidates) {
    if (!nearest || cell.dist < nearest.dist) nearest = cell;
    if (queenRejectAt(solid, cell.x, cell.y, cell.z) !== null) continue;
    if (!best || cell.dist < best.dist) best = cell;
  }
  if (best && best.dist <= maxReach2) {
    return { cell: { x: best.x, y: best.y, z: best.z }, ok: true, reason: null };
  }
  if (!nearest) return { cell: null, ok: false, reason: 'bounds' };
  return {
    cell: { x: nearest.x, y: nearest.y, z: nearest.z },
    ok: false,
    reason: queenRejectAt(solid, nearest.x, nearest.y, nearest.z),
  };
}
