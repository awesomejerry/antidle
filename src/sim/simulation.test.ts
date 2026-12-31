import { describe, expect, it } from 'vitest';
import { Reason, WORKER_COUNT } from './constants';
import { Simulation } from './simulation';

function checksum(samples: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i] * (i + 1);
  return s;
}

function carveChamber(sim: Simulation, x: number, y: number, z: number): void {
  for (let zz = z - 1; zz <= z + 1; zz++) {
    for (let xx = x - 1; xx <= x + 1; xx++) {
      sim.excavate(xx, y, zz);
      sim.excavate(xx, y + 1, zz);
    }
  }
}

function carveShaft(sim: Simulation, x: number, z: number, fromY: number, surfaceY: number): void {
  for (let y = fromY; y < surfaceY; y++) sim.excavate(x, y, z);
}

describe('voxel digging', () => {
  it('turns soil into air and leaves bedrock and distant soil alone', () => {
    const sim = new Simulation({ seed: 3, w: 12, h: 10, d: 12, surfaceY: 6 });
    expect(sim.isSolid(4, 3, 4)).toBe(true);
    expect(sim.isSolid(4, 0, 4)).toBe(true);
    expect(sim.isSolid(4, 6, 4)).toBe(false);

    const changed = sim.dig(4.5, 3.5, 4.5, 1.2);
    expect(changed.length).toBeGreaterThan(0);
    expect(sim.isSolid(4, 3, 4)).toBe(false);
    expect(sim.isSolid(4, 0, 4)).toBe(true);
    expect(sim.isSolid(1, 2, 1)).toBe(true);
    for (const index of changed) {
      const x = index % sim.w;
      const y = Math.floor(index / sim.w) % sim.h;
      const z = Math.floor(index / (sim.w * sim.h));
      expect(sim.isSolid(x, y, z)).toBe(false);
      expect(y).toBeGreaterThan(0);
    }
  });
});

describe('queen and connectivity', () => {
  it('rejects a queen placed in soil or on the surface', () => {
    const sim = new Simulation({ seed: 1, w: 12, h: 10, d: 12, surfaceY: 6 });
    expect(sim.placeQueen(4, 3, 4).reason).toBe('solid');
    expect(sim.placeQueen(4, 6, 4).reason).toBe('surface');
    expect(sim.ants).toHaveLength(0);
  });

  it('spawns a colony only inside a dug chamber with a floor', () => {
    const sim = new Simulation({ seed: 1, w: 12, h: 10, d: 12, surfaceY: 6 });
    carveChamber(sim, 4, 3, 4);
    sim.refresh();
    const placed = sim.placeQueen(4, 3, 4);
    expect(placed.ok).toBe(true);
    expect(sim.ants.length).toBeGreaterThan(0);
    expect(sim.ants.length).toBeLessThanOrEqual(WORKER_COUNT);
    for (let i = 0; i < 400 && sim.ants.length < WORKER_COUNT; i++) sim.tick();
    // A 3×3 floor holds four body-sized slots per cell, so 36 workers fit.
    expect(sim.ants).toHaveLength(36);
    expect(sim.ants.filter((ant) => ant.emergeAt === 0).length).toBeLessThan(WORKER_COUNT);
    expect(sim.placeQueen(4, 3, 4).reason).toBe('occupied');
    const unique = new Set(sim.ants.map((ant) => `${ant.cx},${ant.cz}`));
    expect(unique.size).toBeGreaterThan(1);
    let stacked = 0;
    for (let i = 0; i < sim.ants.length; i++) {
      for (let j = i + 1; j < sim.ants.length; j++) {
        if (Math.abs(sim.ants[i].y - sim.ants[j].y) > 0.2) continue;
        const dx = sim.ants[i].x - sim.ants[j].x;
        const dz = sim.ants[i].z - sim.ants[j].z;
        if (dx * dx + dz * dz < 0.006) stacked++;
      }
    }
    expect(stacked).toBe(0);
  });

  it('keeps a buried nest disconnected from the surface food', () => {
    const sim = new Simulation({ seed: 11, w: 14, h: 10, d: 14, surfaceY: 6 });
    carveChamber(sim, 3, 3, 7);
    sim.refresh();
    expect(sim.placeQueen(3, 3, 7).ok).toBe(true);
    expect(sim.homeDist(sim.food.x, sim.food.y, sim.food.z)).toBe(-1);
    for (let i = 0; i < 400; i++) sim.tick();
    expect(sim.foodCollected).toBe(0);
    expect(sim.pheromoneSum()).toBe(0);
  });

  it('carries food home and lays a surface trail once a shaft exists', () => {
    const sim = new Simulation({ seed: 7, w: 14, h: 10, d: 14, surfaceY: 6 });
    carveChamber(sim, 3, 3, 7);
    carveShaft(sim, 3, 7, 3, sim.surfaceY);
    sim.refresh();
    expect(sim.placeQueen(3, 3, 7).ok).toBe(true);
    const foodDist = sim.homeDist(sim.food.x, sim.food.y, sim.food.z);
    expect(foodDist).toBeGreaterThan(2);

    let first = -1;
    for (let i = 0; i < 1600; i++) {
      sim.tick();
      if (sim.foodCollected > 0) {
        first = i;
        break;
      }
    }
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(1200);
    for (let i = 0; i < 400; i++) sim.tick();
    expect(sim.foodCollected).toBeGreaterThan(1);
    expect(sim.maxPheromoneAtY(sim.surfaceY)).toBeGreaterThan(1);
    expect(sim.ants.some((ant) => ant.reason === Reason.Follow || ant.reason === Reason.Carry)).toBe(
      true,
    );
  });
});

describe('determinism', () => {
  it('repeats ant positions and pheromone from the same seed and digs', () => {
    const run = () => {
      const sim = new Simulation({ seed: 99, w: 16, h: 12, d: 16, surfaceY: 7 });
      sim.dig(8.2, 4.2, 8.1, 1.55);
      sim.dig(8.2, 5.4, 8.1, 1.4);
      sim.dig(8.2, 6.5, 8.1, 1.3);
      const chamber = sim.dig(6.5, 3.4, 8.2, 1.5);
      expect(chamber.length).toBeGreaterThan(0);
      let placed = false;
      for (let z = 0; z < sim.d && !placed; z++) {
        for (let y = 1; y < sim.surfaceY && !placed; y++) {
          for (let x = 0; x < sim.w && !placed; x++) {
            if (!sim.isSolid(x, y, z) && sim.isSolid(x, y - 1, z)) {
              placed = sim.placeQueen(x, y, z).ok;
            }
          }
        }
      }
      expect(placed).toBe(true);
      for (let i = 0; i < 250; i++) sim.tick();
      return sim;
    };

    const a = run();
    const b = run();
    expect(a.foodCollected).toBe(b.foodCollected);
    expect(a.pheromoneSum()).toBe(b.pheromoneSum());
    const antsA = a.packAnts();
    const antsB = b.packAnts();
    expect(checksum(antsA)).toBe(checksum(antsB));
    expect(Array.from(antsA)).toEqual(Array.from(antsB));
    const pa = a.packPheromone(0);
    const pb = b.packPheromone(0);
    expect(Array.from(pa.index)).toEqual(Array.from(pb.index));
    expect(Array.from(pa.value)).toEqual(Array.from(pb.value));
  });
});
