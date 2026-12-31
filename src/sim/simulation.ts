import {
  ANT_STRIDE,
  ANT_CELLS_PER_SEC,
  FOOD_SENSE,
  FORAGE_LEASH,
  SURFACE_CAP,
  TUNNEL_CAP,
  HOME_DELIVER_DIST,
  PAINT_AMOUNT,
  PAINT_COST,
  PAINT_REFILL_BASE,
  PAINT_REFILL_PER_WORKER,
  PAINT_SUPPLY_MAX,
  PHERO_CAP,
  PHERO_DEPOSIT,
  PHERO_DIFFUSION,
  PHERO_EVAP,
  PHERO_FOLLOW,
  Reason,
  SIM_DT,
  SIM_HZ,
  SURFACE_Y,
  WORKER_COUNT,
  WORLD_D,
  WORLD_H,
  WORLD_W,
  farFoodCell,
  foodCell,
  type ReasonCode,
} from './constants';
import { diffuse, evaporate } from './pheromone';
import { makeRng } from './rng';
import { BODY_GAP_MIN, bodyGap, capsuleSamples, queenGap, type BodyPose } from './body';
import { chamberSlotCount, preferredSlots, shaftPose, shaftSlotCount, slotPose, surfaceSlotCount, tunnelSlotCount } from './slots';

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
  carryingFar: boolean;
  reason: ReasonCode;
  /** Sim tick when this worker becomes visible and starts walking. */
  emergeAt: number;
  /** Slot held in the current cell. */
  slot: number;
  /** Slot reserved in the destination cell. */
  nslot: number;
  roll: number;
  pitch: number;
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
  readonly farFood: { x: number; y: number; z: number };

  ants: AntState[] = [];
  private pendingWorkers = 0;
  private nextAntId = 0;
  queen: { x: number; y: number; z: number } | null = null;
  foodCollected = 0;
  farFoodCollected = 0;
  paintSupply = PAINT_SUPPLY_MAX;
  tickCount = 0;
  private paintStrokeId = 0;
  private paintStrokeCells = new Set<number>();
  private nextPaintStroke = 1;

  private readonly rng: () => number;
  private readonly walk: Uint8Array;
  private readonly home: Int16Array;
  private readonly exit: Int16Array;
  private forageLeash = FORAGE_LEASH;
  private readonly crowd: Uint8Array;
  private readonly reserved: Uint8Array;
  private phero: Float32Array;
  private pheroNext: Float32Array;
  private painted: Float32Array;
  private paintedNext: Float32Array;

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
    this.exit = new Int16Array(n);
    this.crowd = new Uint8Array(n);
    this.reserved = new Uint8Array(n);
    this.phero = new Float32Array(n);
    this.pheroNext = new Float32Array(n);
    this.painted = new Float32Array(n);
    this.paintedNext = new Float32Array(n);
    this.food = foodCell(this.w, this.d, this.surfaceY);
    this.farFood = farFoodCell(this.w, this.d, this.surfaceY);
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

  paintedAt(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 0;
    return this.painted[this.index(x, y, z)];
  }

  restoreFood(foodCollected: number, farFoodCollected: number): void {
    this.foodCollected = Math.max(0, Math.floor(foodCollected));
    this.farFoodCollected = Math.min(this.foodCollected, Math.max(0, Math.floor(farFoodCollected)));
  }

  restoreProgress(
    tick: number,
    paintSupply: number,
    index: ArrayLike<number>,
    value: ArrayLike<number>,
    painted: ArrayLike<number>,
  ): void {
    this.tickCount = Math.max(0, Math.floor(tick));
    this.paintSupply = Math.max(0, paintSupply);
    const n = Math.min(index.length, value.length, painted.length);
    for (let k = 0; k < n; k++) {
      const i = index[k];
      if (i < 0 || i >= this.phero.length) continue;
      this.phero[i] = Math.max(0, value[k]);
      this.painted[i] = Math.max(0, painted[k]);
    }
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
    this.recomputeExit();
  }

  exitDist(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return -1;
    return this.exit[this.index(x, y, z)];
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
    this.pendingWorkers = WORKER_COUNT;
    this.nextAntId = 0;
    this.releaseWorkers();
    this.recountCrowd();
    this.reserved.set(this.crowd);
    for (const ant of this.ants) {
      this.chooseNext(ant);
      this.syncPosition(ant);
    }
    this.separateAnts();
    this.paintSupply = PAINT_SUPPLY_MAX;
    return { ok: true };
  }

  /**
   * Lay recruitment scent on a walkable floor cell. Spends paint supply.
   * Returns false when the cell cannot hold scent or the tank is empty.
   */
  paint(x: number, y: number, z: number): boolean {
    if (!this.queen) return false;
    if (!this.isWalkable(x, y, z)) return false;
    // Surface cells stay paintable over a shaft mouth, which has no floor.
    if (y < this.surfaceY && !this.hasFloor(x, y, z)) return false;
    if (this.paintSupply < PAINT_COST) return false;
    this.paintSupply -= PAINT_COST;
    this.deposit(x, y, z, PAINT_AMOUNT);
    const i = this.index(x, y, z);
    this.painted[i] = Math.min(PHERO_CAP, this.painted[i] + PAINT_AMOUNT);
    return true;
  }

  /**
   * Charge each cell at most once per stroke id. A later stroke may paint
   * the same cells again. Omitting the id starts a new stroke.
   */
  paintStroke(
    cells: ArrayLike<readonly [number, number, number]> | Array<[number, number, number]>,
    strokeId?: number,
  ): number {
    const id = strokeId ?? this.nextPaintStroke++;
    if (id !== this.paintStrokeId) {
      this.paintStrokeId = id;
      this.paintStrokeCells.clear();
    }
    let painted = 0;
    for (let k = 0; k < cells.length; k++) {
      const cell = cells[k];
      const x = cell[0];
      const y = cell[1];
      const z = cell[2];
      if (!this.inBounds(x, y, z)) continue;
      const i = this.index(x, y, z);
      if (this.paintStrokeCells.has(i)) continue;
      if (this.paint(x, y, z)) {
        this.paintStrokeCells.add(i);
        painted++;
      }
    }
    return painted;
  }

  /** Cells the colony dug on its own during the last tick. */
  autoDug: number[] = [];
  /** True after the colony first widens the entrance shaft. */
  colonyWidened = false;
  blockedDecisions = 0;
  moveDecisions = 0;
  slotBlocked = 0;
  slotChecks = 0;

  tick(): void {
    this.tickCount++;
    this.widenEntrance();
    this.releaseWorkers();
    this.recountCrowd();
    this.reserved.set(this.crowd);
    for (const ant of this.ants) {
      if (ant.nx === ant.cx && ant.ny === ant.cy && ant.nz === ant.cz) continue;
      const dest = this.index(ant.nx, ant.ny, ant.nz);
      if (this.reserved[dest] < 255) this.reserved[dest] += 1;
    }
    const step = ANT_CELLS_PER_SEC / SIM_HZ;
    for (const ant of this.ants) {
      if (this.tickCount < ant.emergeAt) continue;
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
    this.separateAnts();
    this.refillPaint();
    diffuse(this.phero, this.pheroNext, this.w, this.h, this.d, PHERO_DIFFUSION, this.walk);
    evaporate(this.pheroNext, PHERO_EVAP);
    const swap = this.phero;
    this.phero = this.pheroNext;
    this.pheroNext = swap;
    diffuse(this.painted, this.paintedNext, this.w, this.h, this.d, PHERO_DIFFUSION, this.walk);
    evaporate(this.paintedNext, PHERO_EVAP);
    const paintedSwap = this.painted;
    this.painted = this.paintedNext;
    this.paintedNext = paintedSwap;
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
      out[o + 7] = this.tickCount >= a.emergeAt ? 1 : 0;
      out[o + 8] = a.slot;
      out[o + 9] = a.roll;
      out[o + 10] = a.pitch;
    }
    return out;
  }

  packPheromone(
    threshold: number,
    cap = 8000,
  ): { index: Uint32Array; value: Float32Array; painted: Float32Array } {
    const indices: number[] = [];
    const values: number[] = [];
    const painted: number[] = [];
    const field = this.phero;
    for (let i = 0; i < field.length; i++) {
      if (field[i] >= threshold) {
        indices.push(i);
        values.push(field[i]);
        painted.push(this.painted[i]);
      }
    }
    if (indices.length > cap) {
      const order = indices.map((_cell, k) => k);
      order.sort((a, b) => values[b] - values[a]);
      order.length = cap;
      const index = new Uint32Array(cap);
      const value = new Float32Array(cap);
      const paint = new Float32Array(cap);
      for (let k = 0; k < cap; k++) {
        index[k] = indices[order[k]];
        value[k] = values[order[k]];
        paint[k] = painted[order[k]];
      }
      return { index, value, painted: paint };
    }
    return {
      index: Uint32Array.from(indices),
      value: Float32Array.from(values),
      painted: Float32Array.from(painted),
    };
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
    const foodHome = this.homeDist(this.food.x, this.food.y, this.food.z);
    this.forageLeash = Math.max(FORAGE_LEASH, foodHome + 1);
  }

  /** Distance through open cells to the nearest surface opening. */
  private recomputeExit(): void {
    this.exit.fill(-1);
    const qx: number[] = [];
    const qy: number[] = [];
    const qz: number[] = [];
    for (let z = 0; z < this.d; z++) {
      for (let x = 0; x < this.w; x++) {
        const y = this.surfaceY - 1;
        if (!this.isWalkable(x, y, z) || !this.isWalkable(x, this.surfaceY, z)) continue;
        this.exit[this.index(x, y, z)] = 0;
        qx.push(x);
        qy.push(y);
        qz.push(z);
      }
    }
    let head = 0;
    while (head < qx.length) {
      const cx = qx[head];
      const cy = qy[head];
      const cz = qz[head];
      head++;
      const base = this.exit[this.index(cx, cy, cz)];
      for (const [dx, dy, dz] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nz = cz + dz;
        if (ny >= this.surfaceY || !this.isWalkable(nx, ny, nz)) continue;
        const ni = this.index(nx, ny, nz);
        if (this.exit[ni] !== -1) continue;
        this.exit[ni] = base + 1;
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
      yaw: (id * 2.399963) % (Math.PI * 2),
      carrying: false,
      carryingFar: false,
      reason: Reason.Wander,
      emergeAt: 0,
      slot: 0,
      nslot: 0,
      roll: 0,
      pitch: 0,
    };
  }

  /**
   * The one-cell entrance shaft stays a bottleneck even with wall slots, so the
   * colony widens the shaft beside the queen, one cell at a time.
   */
  /**
   * Widen only the shaft that connects the nest to the surface.
   * Chamber cells and existing player tunnels are left alone.
   */
  private widenEntrance(): void {
    this.autoDug = [];
    if (!this.queen) return;
    if (this.tickCount % (SIM_HZ * 4) !== 0) return;
    const shaft = this.entranceShaft();
    if (!shaft) return;
    const sides: Array<[number, number]> = [
      [shaft.x + 1, shaft.z],
      [shaft.x - 1, shaft.z],
      [shaft.x, shaft.z + 1],
      [shaft.x, shaft.z - 1],
    ];
    for (let y = shaft.top; y >= shaft.bottom; y--) {
      if (this.shaftLevelWide(shaft.x, y, shaft.z)) continue;
      for (const [x, z] of sides) {
        if (!this.inBounds(x, y, z) || !this.isSolid(x, y, z)) continue;
        if (this.cellKind(x, y, z) === 'chamber') continue;
        if (!this.excavate(x, y, z)) continue;
        this.refresh();
        this.autoDug.push(this.index(x, y, z));
        this.colonyWidened = true;
        return;
      }
    }
  }

  /** Surface opening reached from the queen, and the vertical shaft under it. */
  private entranceShaft(): { x: number; z: number; top: number; bottom: number } | null {
    if (!this.queen) return null;
    const seen = new Uint8Array(this.solid.length);
    const queue: Array<[number, number, number]> = [[this.queen.x, this.queen.y, this.queen.z]];
    seen[this.index(this.queen.x, this.queen.y, this.queen.z)] = 1;
    let best: { x: number; z: number; dist: number } | null = null;
    while (queue.length > 0) {
      const [x, y, z] = queue.shift()!;
      if (y === this.surfaceY - 1 && this.isWalkable(x, this.surfaceY, z)) {
        const dist = Math.abs(x - this.queen.x) + Math.abs(z - this.queen.z);
        if (!best || dist < best.dist || (dist === best.dist && (x < best.x || (x === best.x && z < best.z)))) {
          best = { x, z, dist };
        }
      }
      for (const [dx, dy, dz] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (!this.isWalkable(nx, ny, nz) || ny >= this.surfaceY) continue;
        const i = this.index(nx, ny, nz);
        if (seen[i]) continue;
        seen[i] = 1;
        queue.push([nx, ny, nz]);
      }
    }
    if (!best) return null;
    let bottom = this.surfaceY - 1;
    for (let y = this.surfaceY - 1; y > this.queen.y; y--) {
      if (!this.isWalkable(best.x, y, best.z)) break;
      if (this.cellKind(best.x, y, best.z) === 'chamber') break;
      bottom = y;
    }
    return { x: best.x, z: best.z, top: this.surfaceY - 1, bottom };
  }

  private shaftLevelWide(x: number, y: number, z: number): boolean {
    return (
      this.isWalkable(x + 1, y, z) ||
      this.isWalkable(x - 1, y, z) ||
      this.isWalkable(x, y, z + 1) ||
      this.isWalkable(x, y, z - 1)
    );
  }

  /** Place waiting workers only into cells that are still under the occupancy cap. */
  private releaseWorkers(): void {
    if (!this.queen || this.pendingWorkers <= 0) return;
    const spots = this.chamberSpots(this.queen.x, this.queen.y, this.queen.z);
    this.recountCrowd();
    while (this.pendingWorkers > 0) {
      let spot: { x: number; y: number; z: number } | null = null;
      for (const candidate of spots) {
        const probe = this.makeAnt(-1, candidate.x, candidate.y, candidate.z);
        if (this.laneSlot(candidate.x, candidate.y, candidate.z, probe) >= 0) {
          spot = candidate;
          break;
        }
      }
      if (!spot) break;
      const id = this.nextAntId++;
      const ant = this.makeAnt(id, spot.x, spot.y, spot.z);
      ant.t = 0;
      ant.emergeAt = this.tickCount + Math.floor(id / 2) * 3;
      const slot = this.laneSlot(spot.x, spot.y, spot.z, ant);
      if (slot < 0) break;
      ant.slot = slot;
      ant.nslot = ant.slot;
      this.ants.push(ant);
      const i = this.index(spot.x, spot.y, spot.z);
      if (this.crowd[i] < 255) this.crowd[i] += 1;
      this.pendingWorkers--;
    }
  }

  private refillPaint(): void {
    if (!this.queen) return;
    let emerged = 0;
    for (const ant of this.ants) {
      if (this.tickCount >= ant.emergeAt) emerged++;
    }
    const perSec = PAINT_REFILL_BASE + emerged * PAINT_REFILL_PER_WORKER;
    this.paintSupply = Math.min(PAINT_SUPPLY_MAX, this.paintSupply + perSec * SIM_DT);
  }

  private foodAt(x: number, y: number, z: number): { far: boolean } | null {
    if (x === this.food.x && y === this.food.y && z === this.food.z) return { far: false };
    if (x === this.farFood.x && y === this.farFood.y && z === this.farFood.z) return { far: true };
    return null;
  }

  private nearestFood(
    x: number,
    y: number,
    z: number,
  ): { x: number; y: number; z: number; dist2: number } {
    const near2 =
      (x - this.food.x) * (x - this.food.x) +
      (y - this.food.y) * (y - this.food.y) +
      (z - this.food.z) * (z - this.food.z);
    const far2 =
      (x - this.farFood.x) * (x - this.farFood.x) +
      (y - this.farFood.y) * (y - this.farFood.y) +
      (z - this.farFood.z) * (z - this.farFood.z);
    if (far2 < near2) return { ...this.farFood, dist2: far2 };
    return { ...this.food, dist2: near2 };
  }

  /** Nearby floor cells so the colony does not spawn as one stacked point. */
  private chamberSpots(x: number, y: number, z: number): Array<{ x: number; y: number; z: number }> {
    const spots: Array<{ x: number; y: number; z: number }> = [];
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const sx = x + dx;
        const sz = z + dz;
        if (!this.isWalkable(sx, y, sz) || !this.hasFloor(sx, y, sz)) continue;
        // Keep the entrance corridor clear. A waiting worker in a one-wide
        // mouth occupies the only outbound slots and stalls the colony.
        if (this.narrowPassage(sx, y, sz)) continue;
        spots.push({ x: sx, y, z: sz });
      }
    }
    if (spots.length === 0) spots.push({ x, y, z });
    spots.sort((a, b) => {
      const da = (a.x - x) * (a.x - x) + (a.z - z) * (a.z - z);
      const db = (b.x - x) * (b.x - x) + (b.z - z) * (b.z - z);
      if (da !== db) return da - db;
      if (a.z !== b.z) return a.z - b.z;
      return a.x - b.x;
    });
    return spots;
  }

  private recountCrowd(): void {
    this.crowd.fill(0);
    for (const ant of this.ants) {
      const i = this.index(ant.cx, ant.cy, ant.cz);
      if (this.crowd[i] < 255) this.crowd[i] += 1;
    }
  }

  cellKind(x: number, y: number, z: number): 'surface' | 'chamber' | 'shaft' | 'tunnel' {
    if (y >= this.surfaceY) return 'surface';
    let exits = 0;
    if (this.isWalkable(x + 1, y, z)) exits++;
    if (this.isWalkable(x - 1, y, z)) exits++;
    if (this.isWalkable(x, y, z + 1)) exits++;
    if (this.isWalkable(x, y, z - 1)) exits++;
    if (exits > 2) return 'chamber';
    if (!this.hasFloor(x, y, z) && this.hasFloor(x, y - 1, z)) return 'chamber';
    if (!this.hasFloor(x, y, z) && (this.isWalkable(x, y + 1, z) || this.isWalkable(x, y - 1, z))) return 'shaft';
    const roomy = (nx: number, nz: number) => {
      if (!this.isWalkable(nx, y, nz)) return false;
      let n = 0;
      if (this.isWalkable(nx + 1, y, nz)) n++;
      if (this.isWalkable(nx - 1, y, nz)) n++;
      if (this.isWalkable(nx, y, nz + 1)) n++;
      if (this.isWalkable(nx, y, nz - 1)) n++;
      return n >= 3;
    };
    if (roomy(x + 1, z) || roomy(x - 1, z) || roomy(x, z + 1) || roomy(x, z - 1)) return 'chamber';
    return 'tunnel';
  }

  cellCap(x: number, y: number, z: number): number {
    const kind = this.cellKind(x, y, z);
    if (kind === 'surface') return Math.min(SURFACE_CAP, surfaceSlotCount());
    if (kind === 'chamber') return chamberSlotCount();
    if (kind === 'shaft') return shaftSlotCount();
    return tunnelSlotCount(this.isSolid(x, y + 1, z));
  }

  slotTaken(x: number, y: number, z: number, slot: number, ignore: AntState | null): boolean {
    for (const ant of this.ants) {
      if (ant === ignore) continue;
      if (ant.cx === x && ant.cy === y && ant.cz === z && ant.slot === slot) return true;
      if ((ant.nx !== ant.cx || ant.ny !== ant.cy || ant.nz !== ant.cz) && ant.nx === x && ant.ny === y && ant.nz === z && ant.nslot === slot) {
        return true;
      }
    }
    return false;
  }

  freeSlot(x: number, y: number, z: number, ant: AntState): number {
    const count = this.cellCap(x, y, z);
    for (const slot of preferredSlots(count, ant.carrying)) {
      if (!this.slotTaken(x, y, z, slot, ant)) return slot;
    }
    return -1;
  }

  private horizontalExits(x: number, y: number, z: number): number {
    let exits = 0;
    if (this.isWalkable(x + 1, y, z)) exits++;
    if (this.isWalkable(x - 1, y, z)) exits++;
    if (this.isWalkable(x, y, z + 1)) exits++;
    if (this.isWalkable(x, y, z - 1)) exits++;
    return exits;
  }

  /** One-wide corridors, shaft bottoms, and mouths still need opposite lanes. */
  private narrowPassage(x: number, y: number, z: number): boolean {
    if (y >= this.surfaceY) return false;
    const kind = this.cellKind(x, y, z);
    if (kind === 'tunnel' || kind === 'shaft') return true;
    // A widened shaft foot is labeled a chamber, but it is still the climb.
    if (
      !this.hasFloor(x, y, z) &&
      this.horizontalExits(x, y, z) >= 2 &&
      (this.isWalkable(x, y + 1, z) || this.isWalkable(x, y - 1, z))
    ) {
      return true;
    }
    if (this.horizontalExits(x, y, z) > 2) return false;
    // Shaft foot sits under the first climb cell and is labeled a chamber.
    if (!this.hasFloor(x, y, z) && this.hasFloor(x, y - 1, z)) return true;
    if (!this.hasFloor(x, y, z)) return false;
    // Chamber corners touch two roomy cells. A corridor mouth touches one.
    let roomyNeighbors = 0;
    const roomy = (nx: number, nz: number) => {
      if (!this.isWalkable(nx, y, nz)) return false;
      return this.horizontalExits(nx, y, nz) >= 3;
    };
    if (roomy(x + 1, z)) roomyNeighbors++;
    if (roomy(x - 1, z)) roomyNeighbors++;
    if (roomy(x, z + 1)) roomyNeighbors++;
    if (roomy(x, z - 1)) roomyNeighbors++;
    return roomyNeighbors <= 1;
  }

  /** In a narrow passage, each direction keeps its own slots so counterflow can pass. */
  laneSlot(x: number, y: number, z: number, ant: AntState): number {
    if (!this.narrowPassage(x, y, z)) return this.freeSlot(x, y, z, ant);
    const count = this.cellCap(x, y, z);
    const first = ant.carrying ? 1 : 0;
    for (let slot = first; slot < count; slot += 2) {
      if (!this.slotTaken(x, y, z, slot, ant)) return slot;
    }
    return -1;
  }

  /** After pickup or delivery, move onto this direction's lane when a slot is free. */
  private relane(ant: AntState): void {
    if (!this.narrowPassage(ant.cx, ant.cy, ant.cz)) return;
    const wantOdd = ant.carrying;
    if ((ant.slot % 2 === 1) === wantOdd) return;
    const count = this.cellCap(ant.cx, ant.cy, ant.cz);
    const first = wantOdd ? 1 : 0;
    for (let slot = first; slot < count; slot += 2) {
      if (!this.slotTaken(ant.cx, ant.cy, ant.cz, slot, ant)) {
        ant.slot = slot;
        ant.nslot = slot;
        return;
      }
    }
  }

  sharedSlot(): boolean {
    const seen = new Set<string>();
    for (const ant of this.ants) {
      const key = `${ant.cx},${ant.cy},${ant.cz},${ant.slot}`;
      if (seen.has(key)) return true;
      seen.add(key);
      if (ant.nx === ant.cx && ant.ny === ant.cy && ant.nz === ant.cz) continue;
      const next = `${ant.nx},${ant.ny},${ant.nz},${ant.nslot}`;
      if (seen.has(next)) return true;
      seen.add(next);
    }
    return false;
  }

  reservedAt(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 255;
    return this.reserved[this.index(x, y, z)];
  }

  maxTunnelOccupancy(): number {
    let max = 0;
    const counts = new Map<number, number>();
    for (const ant of this.ants) {
      if (ant.cy >= this.surfaceY) continue;
      if (this.cellCap(ant.cx, ant.cy, ant.cz) !== TUNNEL_CAP) continue;
      const i = this.index(ant.cx, ant.cy, ant.cz);
      const next = (counts.get(i) ?? 0) + 1;
      counts.set(i, next);
      if (next > max) max = next;
    }
    return max;
  }

  private crowdAt(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 0;
    return this.crowd[this.index(x, y, z)];
  }

  private stand(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const onFloor = y > 0 && this.isSolid(x, y - 1, z);
    return { x: x + 0.5, y: onFloor ? y + 0.04 : y + 0.42, z: z + 0.5 };
  }

  private poseIn(x: number, y: number, z: number, slot: number, yaw: number, climbUp: boolean) {
    const kind = this.cellKind(x, y, z);
    if (kind === 'shaft') return shaftPose(x, y, z, Math.min(slot, shaftSlotCount() - 1), climbUp);
    return slotPose(x, y, z, slot, yaw, this.hasFloor(x, y, z), kind === 'tunnel');
  }

  private syncPosition(ant: AntState): void {
    this.faceTravel(ant);
    const climbUp = ant.ny >= ant.cy;
    const a = this.poseIn(ant.cx, ant.cy, ant.cz, ant.slot, ant.yaw, climbUp);
    const b = this.poseIn(ant.nx, ant.ny, ant.nz, ant.nslot, ant.yaw, climbUp);
    const t = Math.min(1, Math.max(0, ant.t));
    ant.x = a.x + (b.x - a.x) * t;
    ant.y = a.y + (b.y - a.y) * t;
    ant.z = a.z + (b.z - a.z) * t;
    ant.roll = a.roll + (b.roll - a.roll) * t;
    ant.pitch = a.pitch + (b.pitch - a.pitch) * t;
  }

  /** Ease the heading toward the current step so workers face where they walk. */
  private faceTravel(ant: AntState): void {
    const dx = ant.nx - ant.cx;
    const dz = ant.nz - ant.cz;
    if (dx === 0 && dz === 0) return;
    const target = Math.atan2(dx, dz);
    let diff = target - ant.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    ant.yaw += diff * 0.45;
  }

  bodyPose(ant: AntState): BodyPose {
    return { x: ant.x, y: ant.y, z: ant.z, yaw: ant.yaw, roll: ant.roll, pitch: ant.pitch };
  }

  minBodyGap(): number {
    let gap = Infinity;
    for (let i = 0; i < this.ants.length; i++) {
      if (this.tickCount < this.ants[i].emergeAt) continue;
      for (let j = i + 1; j < this.ants.length; j++) {
        if (this.tickCount < this.ants[j].emergeAt) continue;
        gap = Math.min(gap, bodyGap(this.bodyPose(this.ants[i]), this.bodyPose(this.ants[j])));
      }
      const queen = this.queenPose();
      if (queen) gap = Math.min(gap, queenGap(this.bodyPose(this.ants[i]), queen));
    }
    return gap;
  }

  queenPose(): BodyPose | null {
    if (!this.queen) return null;
    const y = this.hasFloor(this.queen.x, this.queen.y, this.queen.z) ? this.queen.y + 0.04 : this.queen.y + 0.2;
    return { x: this.queen.x + 0.5, y, z: this.queen.z + 0.5, yaw: 0, roll: 0, pitch: 0 };
  }

  bodyOutsideCavity(): boolean {
    for (const ant of this.ants) {
      if (this.tickCount < ant.emergeAt) continue;
      if (this.poseOutsideCavity(ant)) return true;
    }
    return false;
  }

  private poseOutsideCavity(ant: AntState): boolean {
    for (const point of capsuleSamples(this.bodyPose(ant))) {
      const x = Math.floor(point.x);
      const y = Math.floor(point.y);
      const z = Math.floor(point.z);
      if (y >= this.surfaceY) continue;
      if (!this.isWalkable(x, y, z)) return true;
    }
    return false;
  }


  /** Push overlapping bodies apart, then put anyone pushed into soil back in the cavity. */
  private separateAnts(): void {
    for (let iter = 0; iter < 16; iter++) {
      const queen = this.queenPose();
      if (queen) {
        for (const ant of this.ants) {
          if (this.tickCount < ant.emergeAt) continue;
          const gap = queenGap(this.bodyPose(ant), queen);
          if (gap >= BODY_GAP_MIN) continue;
          let dx = ant.x - queen.x;
          let dz = ant.z - queen.z;
          let dist = Math.hypot(dx, dz);
          if (dist < 1e-4) {
            dx = 0.04;
            dz = 0.02;
            dist = Math.hypot(dx, dz);
          }
          const push = BODY_GAP_MIN - gap + 0.04;
          const ax = ant.x;
          const ay = ant.y;
          const az = ant.z;
          ant.x += (dx / dist) * push;
          ant.z += (dz / dist) * push;
          if (this.poseOutsideCavity(ant)) {
            ant.x = ax;
            ant.y = ay;
            ant.z = az;
          }
        }
      }
      for (let i = 0; i < this.ants.length; i++) {
        const a = this.ants[i];
        if (this.tickCount < a.emergeAt) continue;
        for (let j = i + 1; j < this.ants.length; j++) {
          const b = this.ants[j];
          if (this.tickCount < b.emergeAt) continue;
          const gap = bodyGap(this.bodyPose(a), this.bodyPose(b));
          if (gap >= BODY_GAP_MIN) continue;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dz = b.z - a.z;
          let dist = Math.hypot(dx, dy, dz);
          if (dist < 1e-4) {
            dx = 0.02;
            dy = 0;
            dz = 0.01;
            dist = Math.hypot(dx, dy, dz);
          }
          const push = (BODY_GAP_MIN - gap) * 0.55 + 0.01;
          const ax = a.x;
          const ay = a.y;
          const az = a.z;
          const bx = b.x;
          const by = b.y;
          const bz = b.z;
          a.x -= (dx / dist) * push;
          a.y -= (dy / dist) * push;
          a.z -= (dz / dist) * push;
          b.x += (dx / dist) * push;
          b.y += (dy / dist) * push;
          b.z += (dz / dist) * push;
          if (this.poseOutsideCavity(a)) {
            a.x = ax;
            a.y = ay;
            a.z = az;
          }
          if (this.poseOutsideCavity(b)) {
            b.x = bx;
            b.y = by;
            b.z = bz;
          }
        }
      }
      for (const ant of this.ants) {
        if (this.tickCount < ant.emergeAt || !this.poseOutsideCavity(ant)) continue;
        const cx = ant.cx + 0.5;
        const cz = ant.cz + 0.5;
        ant.x += (cx - ant.x) * 0.35;
        ant.z += (cz - ant.z) * 0.35;
      }
    }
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
    ant.slot = ant.nslot;
    ant.t = 0;
    if (ant.carrying) {
      // Farther from the nest (closer to food) gets a stronger drop, so the
      // single food pheromone forms a gradient that points toward the food.
      this.deposit(ant.cx, ant.cy, ant.cz, this.trailAmount(ant.cx, ant.cy, ant.cz));
      const dist = this.homeDist(ant.cx, ant.cy, ant.cz);
      // Deliver on a chamber floor. Corridors and shaft feet stay passages, so a
      // carrier does not turn outbound while still blocking the inbound lane.
      if (
        dist >= 0 &&
        dist <= HOME_DELIVER_DIST &&
        this.hasFloor(ant.cx, ant.cy, ant.cz) &&
        !this.narrowPassage(ant.cx, ant.cy, ant.cz)
      ) {
        ant.carrying = false;
        this.foodCollected += 1;
        if (ant.carryingFar) this.farFoodCollected += 1;
        ant.carryingFar = false;
      }
    } else {
      const pickup = this.foodAt(ant.cx, ant.cy, ant.cz);
      if (pickup) {
        ant.carrying = true;
        ant.carryingFar = pickup.far;
        this.deposit(ant.cx, ant.cy, ant.cz, this.trailAmount(ant.cx, ant.cy, ant.cz) * 1.6);
      }
    }
    this.relane(ant);
    this.chooseNext(ant);
  }

  /** More pheromone near the food, less near the nest. */
  private trailAmount(x: number, y: number, z: number): number {
    const dist = this.homeDist(x, y, z);
    const far = dist < 0 ? 10 : dist;
    const amount = PHERO_DEPOSIT * (0.3 + Math.min(1.35, far / 12));
    // The entrance is walked constantly. A lighter drop keeps that scent a trail
    // instead of a saturated wash, while the path out to food stays strong.
    if (far <= 3) return amount * 0.38;
    return amount;
  }

  private chooseNext(ant: AntState): void {
    this.relane(ant);
    const options: Array<{
      x: number;
      y: number;
      z: number;
      dx: number;
      dy: number;
      dz: number;
      w: number;
    }> = [];
    const senseR2 = FOOD_SENSE * FOOD_SENSE;
    const hereP = this.pheromoneAt(ant.cx, ant.cy, ant.cz);
    const nearest = this.nearestFood(ant.cx, ant.cy, ant.cz);
    const fx = nearest.x;
    const fy = nearest.y;
    const fz = nearest.z;
    const hereFood = nearest.dist2;

    for (const [dx, dy, dz] of DIRS) {
      const x = ant.cx + dx;
      const y = ant.cy + dy;
      const z = ant.cz + dz;
      if (!this.isWalkable(x, y, z)) continue;
      if (!(x === ant.cx && y === ant.cy && z === ant.cz)) {
        this.slotChecks++;
        if (this.laneSlot(x, y, z, ant) < 0) {
          this.slotBlocked++;
          continue;
        }
      }
      let w = 1;
      if (x === ant.px && y === ant.py && z === ant.pz) w = 0.08;
      const occ = this.crowdAt(x, y, z);
      if (ant.carrying) {
        // Carriers may queue on the trail. Pushing them sideways is what
        // painted a wide scent field around the entrance.
        if (occ >= 4) w *= 0.45;
      } else {
        if (occ >= 1) w *= 0.55;
        if (occ >= 2) w *= 0.28;
        if (occ >= 3) w *= 0.12;
        if (occ >= 4) w *= 0.04;
      }
      if (ant.carrying) {
        if (this.hasFloor(x, y, z)) w *= 2.4;
        else w *= 0.4;
        if (dx === ant.dx && dy === ant.dy && dz === ant.dz) w *= 1.35;
        const d0 = this.homeDist(ant.cx, ant.cy, ant.cz);
        const d1 = this.homeDist(x, y, z);
        if (d0 < 0 || d1 < 0) w *= 0.15;
        else if (d1 < d0) {
          w *= 8;
          // Returning workers reuse the existing trail instead of fanning out
          // into a wide field of deposits.
          w *= 1 + this.pheromoneAt(x, y, z) * 2.4;
        } else if (d1 === d0) w *= 0.45;
        else if (d1 === d0 + 1) w *= ant.cy < this.surfaceY ? 0.04 : 0.16;
        else w *= 0.02;
      } else {
        if (hereP < 0.55 && ant.cy < this.surfaceY && dy > 0) w *= 7;
        else if (this.hasFloor(x, y, z)) w *= 1.8;
        else w *= 0.55;
        const p = this.pheromoneAt(x, y, z);
        w *= 1 + p * PHERO_FOLLOW;
        const dist2 = (x - fx) * (x - fx) + (y - fy) * (y - fy) + (z - fz) * (z - fz);
        if (dist2 <= senseR2) w *= 1 + (senseR2 - dist2) * 1.6;
        const d0 = this.homeDist(ant.cx, ant.cy, ant.cz);
        const d1 = this.homeDist(x, y, z);
        // A recruitment trail leads away from the nest. Faint diffused scent is
        // not a trail, so wanderers still turn back and the far food stays rare.
        const onTrail = hereP >= 3.2;
        if (onTrail && d0 >= 0 && d1 >= 0) {
          if (d1 > d0) w *= 2.4;
          else if (d1 < d0) w *= 0.42;
        } else if (!onTrail && d0 >= this.forageLeash && d1 > d0) {
          w *= 0.08;
        }
        if (ant.cy < this.surfaceY) {
          const e0 = this.exitDist(ant.cx, ant.cy, ant.cz);
          const e1 = this.exitDist(x, y, z);
          if (e0 >= 0 && e1 >= 0) {
            if (e1 < e0) w *= 5;
            else if (e1 > e0) w *= 0.22;
          }
        }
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

    if (ant.cy < this.surfaceY && options.length > 0) {
      if (ant.carrying) {
        const d0 = this.homeDist(ant.cx, ant.cy, ant.cz);
        const downhill = options.filter((option) => {
          const d1 = this.homeDist(option.x, option.y, option.z);
          return d0 >= 0 && d1 >= 0 && d1 < d0;
        });
        if (downhill.length > 0) {
          options.length = 0;
          options.push(...downhill);
        }
      }
    }
    if (!ant.carrying && ant.cy < this.surfaceY && options.length > 0) {
      const e0 = this.exitDist(ant.cx, ant.cy, ant.cz);
      const towardExit = options.filter((option) => {
        if (option.y >= this.surfaceY) return e0 === 0;
        const e1 = this.exitDist(option.x, option.y, option.z);
        return e0 >= 0 && e1 >= 0 && e1 < e0;
      });
      if (towardExit.length > 0) {
        options.length = 0;
        options.push(...towardExit);
      }
    }

    this.moveDecisions++;
    if (options.length === 0) {
      this.blockedDecisions++;
      ant.nx = ant.cx;
      ant.ny = ant.cy;
      ant.nz = ant.cz;
      ant.nslot = ant.slot;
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
    if (pick.x !== ant.cx || pick.y !== ant.cy || pick.z !== ant.cz) {
      const slot = this.laneSlot(pick.x, pick.y, pick.z, ant);
      ant.nslot = slot < 0 ? ant.slot : slot;
      // The worker still occupies the old cell until it arrives, so only the
      // destination is reserved now. The old cell is released on arrival.
      const to = this.index(pick.x, pick.y, pick.z);
      if (this.reserved[to] < 255) this.reserved[to] += 1;
    } else {
      ant.nslot = ant.slot;
    }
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
