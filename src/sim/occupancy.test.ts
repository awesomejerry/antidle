import { describe, expect, it } from 'vitest';
import { SIM_HZ, SURFACE_Y, TUNNEL_CAP, WORLD_D, WORLD_H, WORLD_W } from './constants';
import { Simulation } from './simulation';

describe('tunnel occupancy', () => {
  it('never lets a narrow tunnel cell hold more than the cap', () => {
    const sim = new Simulation({ seed: 21, w: WORLD_W, h: WORLD_H, d: WORLD_D, surfaceY: SURFACE_Y });
    for (let zz = 14; zz <= 18; zz++) {
      for (let xx = 14; xx <= 18; xx++) {
        sim.excavate(xx, 7, zz);
        sim.excavate(xx, 8, zz);
      }
    }
    for (let y = 7; y < SURFACE_Y; y++) sim.excavate(16, y, 16);
    for (let x = 19; x <= 23; x++) sim.excavate(x, 7, 16);
    sim.refresh();
    expect(sim.placeQueen(16, 7, 16).ok).toBe(true);

    let peak = 0;
    for (let tick = 0; tick < SIM_HZ * 40; tick++) {
      sim.tick();
      const max = sim.maxTunnelOccupancy();
      peak = Math.max(peak, max);
      expect(max).toBeLessThanOrEqual(TUNNEL_CAP);
    }
    expect(peak).toBeGreaterThan(0);
  });
});
