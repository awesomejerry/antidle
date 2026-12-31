import { describe, expect, it } from 'vitest';
import {
  PAINT_COST,
  PAINT_SUPPLY_MAX,
  SIM_HZ,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
} from './constants';
import { Simulation } from './simulation';

function carveNest(sim: Simulation, x: number, y: number, z: number): void {
  for (let zz = z - 1; zz <= z + 1; zz++) {
    for (let xx = x - 1; xx <= x + 1; xx++) {
      sim.excavate(xx, y, zz);
      sim.excavate(xx, y + 1, zz);
    }
  }
  for (let yy = y; yy < sim.surfaceY; yy++) sim.excavate(x, yy, z);
  sim.refresh();
}

/** 4-connected stroke so workers can step from cell to cell. */
function line(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y: number,
): Array<[number, number, number]> {
  const cells: Array<[number, number, number]> = [];
  let x = x0;
  let z = z0;
  cells.push([x, y, z]);
  while (x !== x1 || z !== z1) {
    if (x !== x1 && (z === z1 || Math.abs(x1 - x) >= Math.abs(z1 - z))) x += x < x1 ? 1 : -1;
    else z += z < z1 ? 1 : -1;
    cells.push([x, y, z]);
  }
  return cells;
}

function nestSim(seed: number): Simulation {
  const sim = new Simulation({
    seed,
    w: WORLD_W,
    h: WORLD_H,
    d: WORLD_D,
    surfaceY: SURFACE_Y,
  });
  carveNest(sim, 16, 7, 16);
  expect(sim.placeQueen(16, 7, 16).ok).toBe(true);
  return sim;
}

function firstFarDelivery(seed: number, paint: boolean, limit: number): number {
  const sim = nestSim(seed);
  for (let i = 0; i < limit; i++) {
    if (paint && i === 120) {
      const stroke = line(16, 16, sim.farFood.x, sim.farFood.z, sim.surfaceY);
      expect(sim.paintStroke(stroke)).toBe(stroke.length);
    }
    sim.tick();
    if (sim.farFoodCollected > 0) return i + 1;
  }
  return -1;
}

describe('paint supply', () => {
  it('spends a cell cost and refuses a stroke once the tank is empty', () => {
    const sim = nestSim(4);
    expect(sim.paintSupply).toBe(PAINT_SUPPLY_MAX);
    expect(sim.paint(16, sim.surfaceY, 16)).toBe(true);
    expect(sim.paintSupply).toBeCloseTo(PAINT_SUPPLY_MAX - PAINT_COST, 5);
    let painted = 1;
    while (sim.paint(16, sim.surfaceY, 15 + (painted % 2))) {
      painted++;
      if (painted > 40) break;
    }
    expect(sim.paintSupply).toBeLessThan(PAINT_COST);
    expect(sim.paint(17, sim.surfaceY, 16)).toBe(false);
  });

  it('refills over sim time and never past the tank', () => {
    const sim = nestSim(5);
    const stroke = line(16, 16, 16, 2, sim.surfaceY);
    sim.paintStroke(stroke);
    const after = sim.paintSupply;
    expect(after).toBeLessThan(PAINT_SUPPLY_MAX);
    for (let i = 0; i < SIM_HZ * 20; i++) sim.tick();
    expect(sim.paintSupply).toBeGreaterThan(after);
    expect(sim.paintSupply).toBeLessThanOrEqual(PAINT_SUPPLY_MAX);
  });

  it('charges each cell once during overlapping drag segments of one stroke', () => {
    const sim = nestSim(8);
    const stroke = line(16, 16, 10, 16, sim.surfaceY);
    expect(stroke.length).toBe(7);
    // Real drag flow: each move resends the segment from the previous cell,
    // including the shared endpoint, and small moves stay inside one cell.
    let previous = stroke[0];
    sim.paintStroke([previous], 4);
    for (const cell of stroke) {
      const segment = line(previous[0], previous[2], cell[0], cell[2], cell[1]);
      sim.paintStroke(segment, 4);
      sim.paintStroke([cell], 4);
      sim.paintStroke([cell], 4);
      previous = cell;
    }
    expect(PAINT_SUPPLY_MAX - sim.paintSupply).toBeCloseTo(PAINT_COST * stroke.length, 5);
    const afterFirst = sim.paintSupply;
    sim.paintStroke(stroke, 5);
    expect(afterFirst - sim.paintSupply).toBeCloseTo(PAINT_COST * stroke.length, 5);
  });

  it('lets an unreinforced painted stroke evaporate', () => {
    const sim = nestSim(6);
    expect(sim.paint(12, sim.surfaceY, 12)).toBe(true);
    const start = sim.pheromoneAt(12, sim.surfaceY, 12);
    expect(start).toBeGreaterThan(10);
    expect(sim.paintedAt(12, sim.surfaceY, 12)).toBeGreaterThan(10);
    for (let i = 0; i < SIM_HZ * 40; i++) sim.tick();
    expect(sim.pheromoneAt(12, sim.surfaceY, 12)).toBeLessThan(start * 0.45);
    expect(sim.paintedAt(12, sim.surfaceY, 12)).toBeLessThan(start * 0.45);
  });
});

describe('far food recruitment', () => {
  it('finds the far food clearly sooner when a stroke is painted toward it', () => {
    const seed = 21;
    const limit = SIM_HZ * 180;
    const without = firstFarDelivery(seed, false, limit);
    const withPaint = firstFarDelivery(seed, true, limit);
    // Reported by the playtest notes: ticks to first far-food delivery.
    console.log(`far-food first delivery ticks: without=${without} with=${withPaint}`);
    expect(withPaint).toBeGreaterThan(0);
    expect(withPaint).toBeLessThan(SIM_HZ * 60);
    expect(without).toBe(-1);
  });

  it('repeats the painted far-food run from the same seed', () => {
    const a = firstFarDelivery(21, true, SIM_HZ * 120);
    const b = firstFarDelivery(21, true, SIM_HZ * 120);
    expect(a).toBe(b);
    expect(a).toBeGreaterThan(0);
  });
});
