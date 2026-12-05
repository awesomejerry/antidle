import {
  ANT_STRIDE,
  ANT_CELLS_PER_SEC,
  FOOD_SENSE,
  HOME_DELIVER_DIST,
  PHERO_CAP,
  PHERO_DEPOSIT,
  PHERO_DIFFUSION,
  PHERO_EVAP,
  PHERO_FOLLOW,
  Reason,
  SIM_HZ,
  SURFACE_Y,
  WORKER_COUNT,
  WORLD_D,
  WORLD_H,
  WORLD_W,
  foodCell,
  type ReasonCode,
} from './constants';
import { diffuse, evaporate } from './pheromone';
import { makeRng } from './rng';

const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export type QueenReject = 'bounds' | 'bedrock' | 'surface' | 'solid' | 'nofloor' | 'occupied';

export interface AntState {
  id: number;
  cx: number;
  cy: number;
  cz: number;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  dx: number;
  dy: number;
  dz: number;
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  carrying: boolean;
  reason: ReasonCode;
}

export interface PlaceQueenResult {
  ok: boolean;
  reason?: QueenReject;
}

export interface SimulationOptions {
  seed: number;
  w?: number;
  h?: number;
  d?: number;
  surfaceY?: number;
}

/**
 * Pure fixed-tick colony. No DOM, no wall clock: callers decide how many
 * ticks to run. Ants use local rules only (walkable neighbors, a nest
 * distance field, food scent, and the food pheromone grid).
 */
export class Simulation {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly surfaceY: number;
  readonly seed: number;
  readonly solid: Uint8Array;
  readonly food: { x: number; y: number; z: number };

  ants: AntState[] = [];
  queen: { x: number; y: number; z: number } | null = null;
  foodCollected = 0;
  tickCount = 0;

  private readonly rng: () => number;
  private readonly walk: Uint8Array;
  private readonly home: Int16Array;
  private phero: Float32Array;
  private pheroNext: Float32Array;

  constructor(options: SimulationOptions) {
    this.seed = options.seed >>> 0;
    this.w = options.w ?? WORLD_W;
    this.h = options.h ?? WORLD_H;
    this.d = options.d ?? WORLD_D;
    this.surfaceY = options.surfaceY ?? SURFACE_Y;
    if (this.surfaceY < 2 || this.surfaceY >= this.h) {
      throw new Error('surfaceY must leave bedrock below and air above');
    }
    const n = this.w * this.h * this.d;
    this.solid = new Uint8Array(n);
    this.walk = new Uint8Array(n);
    this.home = new Int16Array(n);
    this.phero = new Float32Array(n);
    this.pheroNext = new Float32Array(n);
    this.food = foodCell(this.w, this.d, this.surfaceY);
    this.rng = makeRng(this.seed === 0 ? 1 : this.seed);
    this.fillSoil();
    this.rebuildWalk();
  }

  get simSeconds(): number {
    return this.tickCount / SIM_HZ;
  }

  index(x: number, y: number, z: number): number {
    return x + this.w * (y + this.h * z);
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.w && y < this.h && z < this.d;
  }

  isSolid(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    return this.solid[this.index(x, y, z)] === 1;
  }

  isWalkable(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    return this.walk[this.index(x, y, z)] === 1;
  }

  homeDist(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return -1;
    return this.home[this.index(x, y, z)];
  }

  pheromoneAt(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 0;
    return this.phero[this.index(x, y, z)];
  }

  pheromoneSum(): number {
    let s = 0;
    for (let i = 0; i < this.phero.length; i++) s += this.phero[i];
    return s;
  }

  maxPheromoneAtY(y: number): number {
    let m = 0;
    for (let z = 0; z < this.d; z++) {
      for (let x = 0; x < this.w; x++) {
        const v = this.phero[this.index(x, y, z)];
        if (v > m) m = v;
      }
    }
    return m;
  }

  /** Clear one soil voxel. Does not rebuild navigation; call `refresh` after a batch. */
  excavate(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z) || y === 0) return false;
    const i = this.index(x, y, z);
    if (this.solid[i] === 0) return false;
    this.solid[i] = 0;
    return true;
  }

  excavateMany(indices: ArrayLike<number>): number {
    let n = 0;
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k];
      const x = i % this.w;
      const y = Math.floor(i / this.w) % this.h;
      const z = Math.floor(i / (this.w * this.h));
      if (this.excavate(x, y, z)) n++;
    }
    if (n > 0) this.refresh();
    return n;
  }

  refresh(): void {
    this.rebuildWalk();
    this.recomputeHome();
  }

  /**
   * Remove soil whose voxel center lies inside the sphere.
   * Returns packed indices that changed from solid to air.
   */
  dig(wx: number, wy: number, wz: number, radius: number): number[] {
    const r2 = radius * radius;
    const minX = Math.max(0, Math.floor(wx - radius));
    const maxX = Math.min(this.w - 1, Math.floor(wx + radius));
    const minY = Math.max(1, Math.floor(wy - radius));
    const maxY = Math.min(this.h - 1, Math.floor(wy + radius));
    const minZ = Math.max(0, Math.floor(wz - radius));
    const maxZ = Math.min(this.d - 1, Math.floor(wz + radius));
    const changed: number[] = [];
    for (let z = minZ; z <= maxZ; z++) {
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const dx = x + 0.5 - wx;
          const dy = y + 0.5 - wy;
          const dz = z + 0.5 - wz;
          if (dx * dx + dy * dy + dz * dz > r2) continue;
          if (this.excavate(x, y, z)) changed.push(this.index(x, y, z));
        }
      }
    }
    if (changed.length > 0) this.refresh();
    return changed;
  }

  placeQueen(x: number, y: number, z: number): PlaceQueenResult {
    if (!this.inBounds(x, y, z)) return { ok: false, reason: 'bounds' };
    if (y === 0) return { ok: false, reason: 'bedrock' };
    if (y >= this.surfaceY) return { ok: false, reason: 'surface' };
    if (this.isSolid(x, y, z)) return { ok: false, reason: 'solid' };
    if (this.isSolid(x, y - 1, z) === false) return { ok: false, reason: 'nofloor' };
    if (this.queen) return { ok: false, reason: 'occupied' };

    this.queen = { x, y, z };
    this.refresh();
    this.ants = [];
    for (let i = 0; i < WORKER_COUNT; i++) {
      const ant = this.makeAnt(i, x, y, z);
      this.chooseNext(ant);
      this.syncPosition(ant);
      this.ants.push(ant);
    }
    return { ok: true };
  }

  tick(): void {
    this.tickCount++;
    const step = ANT_CELLS_PER_SEC / SIM_HZ;
    for (const ant of this.ants) {
      if (ant.nx === ant.cx && ant.ny === ant.cy && ant.nz === ant.cz) {
        ant.t += step;
        if (ant.t >= 1) {
          ant.t = 0;
          this.chooseNext(ant);
        }
      } else {
        ant.t += step;
        if (ant.t >= 1) this.arrive(ant);
      }
      this.syncPosition(ant);
    }
    diffuse(this.phero, this.pheroNext, this.w, this.h, this.d, PHERO_DIFFUSION, this.walk);
    evaporate(this.pheroNext, PHERO_EVAP);
    const swap = this.phero;
    this.phero = this.pheroNext;
    this.pheroNext = swap;
  }

  /** Packed ant rows: id, x, y, z, yaw, carrying, reason, pad. */
  packAnts(): Float32Array {
    const out = new Float32Array(this.ants.length * ANT_STRIDE);
    for (let i = 0; i < this.ants.length; i++) {
      const a = this.ants[i];
      const o = i * ANT_STRIDE;
      out[o] = a.id;
      out[o + 1] = a.x;
      out[o + 2] = a.y;
      out[o + 3] = a.z;
      out[o + 4] = a.yaw;
      out[o + 5] = a.carrying ? 1 : 0;
      out[o + 6] = a.reason;
    }
    return out;
  }

  packPheromone(threshold: number, cap = 8000): { index: Uint32Array; value: Float32Array } {
    const indices: number[] = [];
    const values: number[] = [];
    const field = this.phero;
    for (let i = 0; i < field.length; i++) {
      if (field[i] >= threshold) {
        indices.push(i);
        values.push(field[i]);
      }
    }
    if (indices.length > cap) {
      const order = indices.map((_cell, k) => k);
      order.sort((a, b) => values[b] - values[a]);
      order.length = cap;
      const index = new Uint32Array(cap);
      const value = new Float32Array(cap);
      for (let k = 0; k < cap; k++) {
        index[k] = indices[order[k]];
        value[k] = values[order[k]];
      }
      return { index, value };
    }
    return { index: Uint32Array.from(indices), value: Float32Array.from(values) };
  }

  private fillSoil(): void {
    for (let z = 0; z < this.d; z++) {
      for (let y = 0; y < this.h; y++) {
        const solid = y < this.surfaceY ? 1 : 0;
        for (let x = 0; x < this.w; x++) {
          this.solid[this.index(x, y, z)] = solid;
        }
      }
    }
  }

  /** Open air at or below the surface, including dug tunnels. Sky is not walkable. */
  private cellWalkable(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z) || this.isSolid(x, y, z)) return false;
    return y <= this.surfaceY;
  }

  private hasFloor(x: number, y: number, z: number): boolean {
    return y > 0 && this.isSolid(x, y - 1, z);
  }

  private rebuildWalk(): void {
    for (let z = 0; z < this.d; z++) {
      for (let y = 0; y < this.h; y++) {
        for (let x = 0; x < this.w; x++) {
          this.walk[this.index(x, y, z)] = this.cellWalkable(x, y, z) ? 1 : 0;
        }
      }
    }
  }

  private recomputeHome(): void {
    this.home.fill(-1);
    if (!this.queen) return;
    const { x, y, z } = this.queen;
    if (!this.inBounds(x, y, z)) return;
    const qx = [x];
    const qy = [y];
    const qz = [z];
    this.home[this.index(x, y, z)] = 0;
    let head = 0;
    while (head < qx.length) {
      const cx = qx[head];
      const cy = qy[head];
      const cz = qz[head];
      head++;
      const base = this.home[this.index(cx, cy, cz)];
      for (const [dx, dy, dz] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nz = cz + dz;
        if (!this.isWalkable(nx, ny, nz)) continue;
        const ni = this.index(nx, ny, nz);
        if (this.home[ni] !== -1) continue;
        this.home[ni] = base + 1;
        qx.push(nx);
        qy.push(ny);
        qz.push(nz);
      }
    }
  }

  private makeAnt(id: number, x: number, y: number, z: number): AntState {
    return {
      id,
      cx: x,
      cy: y,
      cz: z,
      px: -999,
      py: -999,
      pz: -999,
      nx: x,
      ny: y,
      nz: z,
      dx: 0,
      dy: 0,
      dz: 0,
      t: 0,
      x: x + 0.5,
      y: y + 0.04,
      z: z + 0.5,
      yaw: 0,
      carrying: false,
      reason: Reason.Wander,
    };
  }

  private stand(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const onFloor = y > 0 && this.isSolid(x, y - 1, z);
    return { x: x + 0.5, y: onFloor ? y + 0.04 : y + 0.42, z: z + 0.5 };
  }

  private syncPosition(ant: AntState): void {
    const a = this.stand(ant.cx, ant.cy, ant.cz);
    const b = this.stand(ant.nx, ant.ny, ant.nz);
    const t = Math.min(1, Math.max(0, ant.t));
    ant.x = a.x + (b.x - a.x) * t;
    ant.y = a.y + (b.y - a.y) * t;
    ant.z = a.z + (b.z - a.z) * t;
  }

  private deposit(x: number, y: number, z: number, amount: number): void {
    if (!this.isWalkable(x, y, z)) return;
    const i = this.index(x, y, z);
    if (this.phero[i] >= PHERO_CAP) return;
    this.phero[i] = Math.min(PHERO_CAP, this.phero[i] + amount);
  }

  private arrive(ant: AntState): void {
    ant.px = ant.cx;
    ant.py = ant.cy;
    ant.pz = ant.cz;
    ant.cx = ant.nx;
    ant.cy = ant.ny;
    ant.cz = ant.nz;
    ant.t = 0;
    if (ant.carrying) {
      // Farther from the nest (closer to food) gets a stronger drop, so the
      // single food pheromone forms a gradient that points toward the food.
      this.deposit(ant.cx, ant.cy, ant.cz, this.trailAmount(ant.cx, ant.cy, ant.cz));
      const dist = this.homeDist(ant.cx, ant.cy, ant.cz);
      if (dist >= 0 && dist <= HOME_DELIVER_DIST) {
        ant.carrying = false;
        this.foodCollected += 1;
      }
    } else if (ant.cx === this.food.x && ant.cy === this.food.y && ant.cz === this.food.z) {
      ant.carrying = true;
      this.deposit(ant.cx, ant.cy, ant.cz, this.trailAmount(ant.cx, ant.cy, ant.cz) * 1.6);
    }
    this.chooseNext(ant);
  }

  /** More pheromone near the food, less near the nest. */
  private trailAmount(x: number, y: number, z: number): number {
    const dist = this.homeDist(x, y, z);
    const far = dist < 0 ? 10 : dist;
    return PHERO_DEPOSIT * (0.3 + Math.min(1.35, far / 12));
  }

  private chooseNext(ant: AntState): void {
    const options: Array<{
      x: number;
      y: number;
      z: number;
      dx: number;
      dy: number;
      dz: number;
      w: number;
    }> = [];
    const fx = this.food.x;
    const fy = this.food.y;
    const fz = this.food.z;
    const senseR2 = FOOD_SENSE * FOOD_SENSE;
    const hereP = this.pheromoneAt(ant.cx, ant.cy, ant.cz);
    const hereFood =
      (ant.cx - fx) * (ant.cx - fx) +
      (ant.cy - fy) * (ant.cy - fy) +
      (ant.cz - fz) * (ant.cz - fz);

    for (const [dx, dy, dz] of DIRS) {
      const x = ant.cx + dx;
      const y = ant.cy + dy;
      const z = ant.cz + dz;
      if (!this.isWalkable(x, y, z)) continue;
      let w = 1;
      if (x === ant.px && y === ant.py && z === ant.pz) w = 0.08;
      if (ant.carrying) {
        if (this.hasFloor(x, y, z)) w *= 2.4;
        else w *= 0.4;
        if (dx === ant.dx && dy === ant.dy && dz === ant.dz) w *= 1.35;
        const d0 = this.homeDist(ant.cx, ant.cy, ant.cz);
        const d1 = this.homeDist(x, y, z);
        if (d0 < 0 || d1 < 0) w *= 0.15;
        else if (d1 < d0) w *= 8;
        else if (d1 === d0) w *= 0.45;
        else if (d1 === d0 + 1) w *= 0.16;
        else w *= 0.02;
      } else {
        if (hereP < 0.55 && ant.cy < this.surfaceY && dy > 0) w *= 7;
        else if (this.hasFloor(x, y, z)) w *= 1.8;
        else w *= 0.55;
        const p = this.pheromoneAt(x, y, z);
        w *= 1 + p * PHERO_FOLLOW;
        const dist2 = (x - fx) * (x - fx) + (y - fy) * (y - fy) + (z - fz) * (z - fz);
        if (dist2 <= senseR2) w *= 1 + (senseR2 - dist2) * 1.6;
        if (hereP < 0.55) {
          if (dy > 0) w *= 1.85;
          else if (dy < 0) w *= 0.62;
          if (dy === 0 && dx === ant.dx && dz === ant.dz && (dx !== 0 || dz !== 0)) w *= 3.5;
        } else if (dx === ant.dx && dy === ant.dy && dz === ant.dz) {
          w *= 1.45;
        }
      }
      options.push({ x, y, z, dx, dy, dz, w });
    }

    if (options.length === 0) {
      ant.nx = ant.cx;
      ant.ny = ant.cy;
      ant.nz = ant.cz;
      ant.reason = ant.carrying ? Reason.Carry : Reason.Wander;
      return;
    }

    let total = 0;
    for (const option of options) total += option.w;
    let r = this.rng() * (total || 1);
    let pick = options[0];
    for (const option of options) {
      r -= option.w;
      if (r <= 0) {
        pick = option;
        break;
      }
    }

    ant.nx = pick.x;
    ant.ny = pick.y;
    ant.nz = pick.z;
    ant.dx = pick.dx;
    ant.dy = pick.dy;
    ant.dz = pick.dz;
    const from = this.stand(ant.cx, ant.cy, ant.cz);
    const to = this.stand(pick.x, pick.y, pick.z);
    if (to.x !== from.x || to.z !== from.z) {
      ant.yaw = Math.atan2(to.x - from.x, to.z - from.z);
    }

    if (ant.carrying) {
      ant.reason = Reason.Carry;
      return;
    }
    const pickFood =
      (pick.x - fx) * (pick.x - fx) +
      (pick.y - fy) * (pick.y - fy) +
      (pick.z - fz) * (pick.z - fz);
    if (pickFood <= senseR2 && pickFood < hereFood) {
      ant.reason = Reason.Sense;
      return;
    }
    if (this.pheromoneAt(pick.x, pick.y, pick.z) >= 0.85) {
      ant.reason = Reason.Follow;
      return;
    }
    ant.reason = Reason.Wander;
  }
}
