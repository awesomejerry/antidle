import { describe, expect, it } from 'vitest';
import { BODY_GAP_MIN } from './body';
import { SIM_HZ, SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './constants';
import { Simulation } from './simulation';

function nest(seed: number): Simulation {
  const sim = new Simulation({ seed, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y });
  for (let zz = 15; zz <= 17; zz++) {
    for (let xx = 15; xx <= 17; xx++) {
      sim.excavate(xx, 7, zz);
      sim.excavate(xx, 8, zz);
    }
  }
  for (let y = 7; y < SURFACE_Y; y++) sim.excavate(16, y, 16);
  sim.refresh();
  expect(sim.placeQueen(16, 7, 16).ok).toBe(true);
  return sim;
}

describe('tunnel slots', () => {
  it('never lets two workers share a slot', () => {
    const sim = nest(21);
    for (let tick = 0; tick < 400; tick++) {
      sim.tick();
      expect(sim.sharedSlot()).toBe(false);
    }
  });

  it('faces each worker along its last movement delta', () => {
    const sim = nest(21);
    let checked = 0;
    for (let tick = 0; tick < 200; tick++) {
      sim.tick();
      for (const ant of sim.ants) {
        if (sim.tickCount < ant.emergeAt) continue;
        const dx = ant.nx - ant.cx;
        const dz = ant.nz - ant.cz;
        if (dx === 0 && dz === 0) continue;
        if (ant.t < 0.45) continue;
        if (ant.cy < SURFACE_Y && sim.cellKind(ant.cx, ant.cy, ant.cz) === 'shaft') continue;
        const align = (Math.sin(ant.yaw) * dx + Math.cos(ant.yaw) * dz) / Math.hypot(dx, dz);
        expect(align).toBeGreaterThan(0.75);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('keeps seed 21 unpainted deliveries above the throughput floor', () => {
    const sim = nest(21);
    for (let tick = 0; tick < SIM_HZ * 180; tick++) sim.tick();
    expect(sim.foodCollected).toBeGreaterThanOrEqual(230);
  });

  it('keeps worker bodies apart and inside the cavity', () => {
    const sim = nest(21);
    for (let tick = 0; tick < 400; tick++) {
      sim.tick();
      expect(sim.minBodyGap()).toBeGreaterThanOrEqual(BODY_GAP_MIN);
      expect(sim.bodyOutsideCavity()).toBe(false);
    }
  });

  it('widens the entrance shaft on its own', () => {
    const sim = nest(21);
    expect(sim.isSolid(17, 10, 16)).toBe(true);
    for (let tick = 0; tick < SIM_HZ * 20; tick++) sim.tick();
    expect(sim.isSolid(17, 10, 16)).toBe(false);
    expect(sim.sharedSlot()).toBe(false);
  });

  it('widens a west entrance and leaves the queen east wall alone', () => {
    const sim = new Simulation({ seed: 21, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y });
    for (let zz = 15; zz <= 17; zz++) {
      for (let xx = 15; xx <= 17; xx++) {
        sim.excavate(xx, 7, zz);
        sim.excavate(xx, 8, zz);
      }
    }
    for (let x = 13; x <= 15; x++) sim.excavate(x, 7, 16);
    for (let y = 7; y < SURFACE_Y; y++) sim.excavate(13, y, 16);
    sim.refresh();
    expect(sim.placeQueen(16, 7, 16).ok).toBe(true);
    for (let tick = 0; tick < SIM_HZ * 20; tick++) sim.tick();
    expect(sim.isSolid(17, 10, 16)).toBe(true);
    const widened = [sim.isSolid(14, 10, 16), sim.isSolid(12, 10, 16), sim.isSolid(13, 10, 17), sim.isSolid(13, 10, 15)];
    expect(widened.some((solid) => !solid)).toBe(true);
  });

  it('widens an east entrance beside that shaft', () => {
    const sim = new Simulation({ seed: 21, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y });
    for (let zz = 15; zz <= 17; zz++) {
      for (let xx = 15; xx <= 17; xx++) {
        sim.excavate(xx, 7, zz);
        sim.excavate(xx, 8, zz);
      }
    }
    for (let x = 17; x <= 19; x++) sim.excavate(x, 7, 16);
    for (let y = 7; y < SURFACE_Y; y++) sim.excavate(19, y, 16);
    sim.refresh();
    expect(sim.placeQueen(16, 7, 16).ok).toBe(true);
    for (let tick = 0; tick < SIM_HZ * 20; tick++) sim.tick();
    expect(sim.isSolid(17, 10, 16)).toBe(true);
    const widened = [sim.isSolid(18, 10, 16), sim.isSolid(20, 10, 16), sim.isSolid(19, 10, 17), sim.isSolid(19, 10, 15)];
    expect(widened.some((solid) => !solid)).toBe(true);
  });

  it('does not dig past a shaft the player already widened', () => {
    const sim = nest(21);
    for (let y = 9; y < SURFACE_Y; y++) sim.excavate(17, y, 16);
    sim.refresh();
    for (let tick = 0; tick < SIM_HZ * 20; tick++) sim.tick();
    expect(sim.isSolid(18, 10, 16)).toBe(true);
    expect(sim.isSolid(15, 10, 16)).toBe(true);
    expect(sim.colonyWidened).toBe(false);
  });
});
