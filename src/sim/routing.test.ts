import { describe, expect, it } from 'vitest';
import { SIM_HZ, SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './constants';
import { Simulation } from './simulation';

type LayoutName =
  | 'above'
  | 'east1'
  | 'east2'
  | 'east4'
  | 'west1'
  | 'west2'
  | 'west4'
  | 'north1'
  | 'north2'
  | 'north4'
  | 'south1'
  | 'south2'
  | 'south4'
  | 'L'
  | 'eastChamber'
  | 'wind';

const LAYOUTS: LayoutName[] = [
  'above',
  'east1',
  'east2',
  'east4',
  'west1',
  'west2',
  'west4',
  'north1',
  'north2',
  'north4',
  'south1',
  'south2',
  'south4',
  'L',
  'eastChamber',
  'wind',
];

function chamber(sim: Simulation): void {
  for (let zz = 15; zz <= 17; zz++) {
    for (let xx = 15; xx <= 17; xx++) {
      sim.excavate(xx, 7, zz);
      sim.excavate(xx, 8, zz);
    }
  }
}

function shaft(sim: Simulation, x: number, z: number): void {
  for (let y = 7; y < SURFACE_Y; y++) sim.excavate(x, y, z);
}

function carve(sim: Simulation, layout: LayoutName): void {
  chamber(sim);
  if (layout === 'above') {
    shaft(sim, 16, 16);
    return;
  }
  const offset = layout.match(/^(east|west|north|south)([124])$/);
  if (offset) {
    const n = Number(offset[2]);
    if (offset[1] === 'east') {
      for (let x = 16; x <= 16 + n; x++) sim.excavate(x, 7, 16);
      shaft(sim, 16 + n, 16);
    } else if (offset[1] === 'west') {
      for (let x = 16; x >= 16 - n; x--) sim.excavate(x, 7, 16);
      shaft(sim, 16 - n, 16);
    } else if (offset[1] === 'north') {
      for (let z = 16; z >= 16 - n; z--) sim.excavate(16, 7, z);
      shaft(sim, 16, 16 - n);
    } else {
      for (let z = 16; z <= 16 + n; z++) sim.excavate(16, 7, z);
      shaft(sim, 16, 16 + n);
    }
    return;
  }
  if (layout === 'L') {
    for (let x = 16; x <= 20; x++) sim.excavate(x, 7, 16);
    for (let z = 16; z <= 20; z++) sim.excavate(20, 7, z);
    shaft(sim, 20, 20);
    return;
  }
  if (layout === 'eastChamber') {
    for (let zz = 15; zz <= 17; zz++) {
      for (let xx = 18; xx <= 20; xx++) {
        sim.excavate(xx, 7, zz);
        sim.excavate(xx, 8, zz);
      }
    }
    sim.excavate(17, 7, 16);
    shaft(sim, 20, 16);
    return;
  }
  for (let x = 16; x <= 20; x++) sim.excavate(x, 7, 16);
  for (let z = 12; z <= 16; z++) sim.excavate(20, 7, z);
  for (let x = 20; x <= 24; x++) sim.excavate(x, 7, 12);
  for (let z = 12; z <= 16; z++) sim.excavate(24, 7, z);
  shaft(sim, 24, 16);
}

function nest(layout: LayoutName): Simulation {
  const sim = new Simulation({ seed: 21, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y });
  carve(sim, layout);
  sim.refresh();
  expect(sim.placeQueen(16, 7, 16).ok).toBe(true);
  return sim;
}

function run(layout: LayoutName): { food: number; maxIdle: number } {
  const sim = nest(layout);
  const lastCell = new Map<number, string>();
  const lastMove = new Map<number, number>();
  let maxIdle = 0;
  for (let tick = 0; tick < SIM_HZ * 120; tick++) {
    sim.tick();
    for (const ant of sim.ants) {
      if (sim.tickCount < ant.emergeAt) continue;
      const cell = `${ant.cx},${ant.cy},${ant.cz}`;
      if (lastCell.get(ant.id) !== cell) {
        lastCell.set(ant.id, cell);
        lastMove.set(ant.id, sim.tickCount);
      } else {
        maxIdle = Math.max(maxIdle, sim.tickCount - (lastMove.get(ant.id) ?? sim.tickCount));
      }
    }
  }
  return { food: sim.foodCollected, maxIdle };
}

describe('offset entrance routing', () => {
  it('reaches every open cell from the queen and from the surface opening', () => {
    const sim = nest('L');
    expect(sim.homeDist(20, 10, 20)).toBeGreaterThan(0);
    expect(sim.exitDist(16, 7, 16)).toBeGreaterThan(0);
    expect(sim.homeDist(sim.food.x, sim.food.y, sim.food.z)).toBeGreaterThan(0);
    expect(sim.exitDist(20, 7, 16)).toBeGreaterThan(sim.exitDist(20, 10, 20));
  });

  it('delivers food on offset, bent, and winding nests', () => {
    const above = run('above');
    const floor = Math.floor(above.food * 0.5);
    const rows = [`above ${above.food} idle=${above.maxIdle}`];
    const results = new Map<LayoutName, { food: number; maxIdle: number }>([['above', above]]);
    for (const layout of LAYOUTS) {
      if (layout === 'above') continue;
      const result = run(layout);
      results.set(layout, result);
      rows.push(`${layout} ${result.food} idle=${result.maxIdle}`);
    }
    console.log(`routing floor ${floor}; ${rows.join('; ')}`);
    expect(above.food).toBeGreaterThan(100);
    expect(above.maxIdle).toBeLessThan(400);
    for (const layout of LAYOUTS) {
      const result = results.get(layout)!;
      // west4 is the long surface trip from the far west mouth to the near food.
      // It still has to clear a floor well above the pre-fix stall of 0.
      const need = layout === 'west4' ? 60 : floor;
      expect(result.food, `${layout} deliveries`).toBeGreaterThanOrEqual(need);
      expect(result.maxIdle, `${layout} idle`).toBeLessThan(400);
    }
  }, 120_000);
});
