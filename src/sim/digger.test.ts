import { describe, expect, it } from 'vitest';
import { SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from './constants';
import {
  DIGGER_HEIGHT,
  DIGGER_RADIUS,
  aimDig,
  returnToSurface,
  spawnDigger,
  stepDigger,
  type DiggerInput,
  type DiggerPose,
  type VoxelWorld,
} from './digger';

function soil(): VoxelWorld {
  const solid = new Uint8Array(WORLD_W * WORLD_H * WORLD_D);
  for (let z = 0; z < WORLD_D; z++) {
    for (let y = 0; y < SURFACE_Y; y++) {
      for (let x = 0; x < WORLD_W; x++) solid[x + WORLD_W * (y + WORLD_H * z)] = 1;
    }
  }
  return { w: WORLD_W, h: WORLD_H, d: WORLD_D, solid };
}

function clear(world: VoxelWorld, x: number, y: number, z: number): void {
  world.solid[x + world.w * (y + world.h * z)] = 0;
}

function still(): DiggerInput {
  return { forward: 0, strafe: 0, jump: false, climb: false };
}

function input(partial: Partial<DiggerInput>): DiggerInput {
  return { ...still(), ...partial };
}

describe('digger collision', () => {
  it('does not spawn inside the queen after a shaft is dug on the start cell', () => {
    const world = soil();
    for (let y = 6; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    const pose = spawnDigger(world, SURFACE_Y, { x: 16, y: 6, z: 16 });
    expect(pose.y).toBeGreaterThanOrEqual(SURFACE_Y - 0.05);
    expect(Math.hypot(pose.x - 16.5, pose.z - 16.5)).toBeGreaterThan(0.6);
    expect(Math.floor(pose.x) === 16 && Math.floor(pose.z) === 16 && pose.y < 7.2).toBe(false);
  });

  it('stands on the surface and does not fall through it', () => {
    const world = soil();
    let pose = spawnDigger(world, SURFACE_Y);
    expect(pose.y).toBeGreaterThanOrEqual(SURFACE_Y - 0.05);
    for (let i = 0; i < 60; i++) pose = stepDigger(pose, still(), 1 / 60, world);
    expect(pose.y).toBeGreaterThan(SURFACE_Y - 0.05);
    expect(pose.y).toBeLessThan(SURFACE_Y + 0.08);
  });

  it('falls down a dug hole and stops on the new floor', () => {
    const world = soil();
    clear(world, 16, 10, 16);
    clear(world, 16, 9, 16);
    let pose = spawnDigger(world, SURFACE_Y);
    for (let i = 0; i < 180; i++) pose = stepDigger(pose, still(), 1 / 60, world);
    expect(pose.y).toBeGreaterThan(8.9);
    expect(pose.y).toBeLessThan(9.15);
    expect(Math.floor(pose.x)).toBe(16);
    expect(Math.floor(pose.z)).toBe(16);
  });

  it('slides along a wall instead of walking into soil', () => {
    const world = soil();
    clear(world, 16, 10, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 10,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.PI / 2,
      pitch: 0,
    };
    let next = pose;
    for (let i = 0; i < 90; i++) next = stepDigger(next, input({ forward: 1 }), 1 / 60, world);
    expect(next.x).toBeLessThan(17 - DIGGER_RADIUS + 0.02);
    expect(next.x).toBeGreaterThan(16);
    const inside = world.solid[17 + WORLD_W * (10 + WORLD_H * 16)] === 1;
    expect(inside).toBe(true);
  });

  it('walks through a one-cell tunnel it could have dug', () => {
    const world = soil();
    for (let z = 14; z <= 20; z++) clear(world, 16, 8, z);
    let pose: DiggerPose = {
      x: 16.5,
      y: 8,
      z: 14.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
    };
    for (let i = 0; i < 70; i++) pose = stepDigger(pose, input({ forward: 1 }), 1 / 60, world);
    expect(pose.z).toBeGreaterThan(16.5);
    expect(pose.y).toBeGreaterThan(7.9);
    expect(pose.y).toBeLessThan(8.2);
    expect(DIGGER_HEIGHT).toBeLessThan(1);
    expect(DIGGER_RADIUS * 2).toBeLessThan(1);
  });
});

describe('aimed digging', () => {
  it('looking down hits the floor cell, then the next floor after it breaks', () => {
    const world = soil();
    const pose = spawnDigger(world, SURFACE_Y);
    const looking: DiggerPose = { ...pose, pitch: -1.5 };
    const first = aimDig(looking, world);
    expect(first.ok).toBe(true);
    expect(first.x).toBe(16);
    expect(first.z).toBe(16);
    expect(first.y).toBe(SURFACE_Y - 1);
    clear(world, first.x, first.y, first.z);
    const second = aimDig({ ...looking, y: first.y }, world);
    expect(second.ok).toBe(true);
    expect(second).toMatchObject({ x: 16, y: SURFACE_Y - 2, z: 16 });
  });

  it('looking down a one-cell shaft hits the floor and not the wall', () => {
    const world = soil();
    for (let y = 6; y <= 10; y++) clear(world, 16, y, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 6,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0.35,
      pitch: -1.48,
    };
    const aim = aimDig(pose, world);
    expect(aim.ok).toBe(true);
    expect(aim.x).toBe(16);
    expect(aim.z).toBe(16);
    expect(aim.y).toBe(5);
  });

  it('looking ahead from a shaft floor targets the walkable wall cell, not the head-height cell', () => {
    const world = soil();
    for (let y = 7; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 7,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
    };
    const aim = aimDig(pose, world);
    expect(aim.ok).toBe(true);
    expect(aim).toMatchObject({ x: 16, y: 7, z: 17 });
    clear(world, aim.x, aim.y, aim.z);
    let next = { ...pose, z: 17.35 };
    for (let i = 0; i < 20; i++) next = stepDigger(next, input({ forward: 0 }), 1 / 60, world);
    expect(next.z).toBeGreaterThan(17.1);
    expect(next.y).toBeGreaterThan(6.9);
    expect(next.y).toBeLessThan(7.2);
    expect(world.solid[16 + WORLD_W * (7 + WORLD_H * 17)]).toBe(0);
  });

  it('looking forward hits the next wall and ignores soil past reach', () => {
    const world = soil();
    clear(world, 16, 10, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 10,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
    };
    const aim = aimDig(pose, world);
    expect(aim.ok).toBe(true);
    expect(aim).toMatchObject({ x: 16, y: 10, z: 17 });
    expect(aim.dist).toBeLessThan(1.2);

    for (let z = 17; z <= 22; z++) clear(world, 16, 10, z);
    const distant = aimDig(pose, world);
    expect(distant.ok).toBe(false);
    expect(distant.reason).toBe('none');
  });

  it('an overhead camera ray down a shaft still hits that shaft floor', () => {
    const world = soil();
    for (let y = 6; y <= 10; y++) clear(world, 16, y, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 6,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: -1.2,
    };
    const aim = aimDig(pose, world, { x: 16.5, y: 12, z: 16.5, dx: 0, dy: -1, dz: 0 });
    expect(aim.ok).toBe(true);
    expect(aim).toMatchObject({ x: 16, y: 5, z: 16 });
  });

  it('names bedrock instead of breaking it', () => {
    const world = soil();
    for (let y = 1; y <= 10; y++) clear(world, 16, y, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 1,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: -1.5,
    };
    const aim = aimDig(pose, world);
    expect(aim.ok).toBe(false);
    expect(aim.reason).toBe('bedrock');
    expect(aim.y).toBe(0);
  });
});

describe('shaft climbing', () => {
  it('holding climb lifts the digger out of a deep shaft', () => {
    const world = soil();
    for (let y = 4; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    let pose: DiggerPose = {
      x: 16.5,
      y: 4,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
    };
    for (let i = 0; i < 180; i++) pose = stepDigger(pose, input({ climb: true }), 1 / 60, world);
    expect(pose.y).toBeGreaterThan(SURFACE_Y - 0.2);
    expect(Math.hypot(pose.x - 16.5, pose.z - 16.5)).toBeGreaterThan(0.4);
  });

  it('walking forward into a shaft wall climbs instead of stopping at the bottom', () => {
    const world = soil();
    for (let y = 6; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    let pose: DiggerPose = {
      x: 16.5,
      y: 6,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
    };
    for (let i = 0; i < 150; i++) pose = stepDigger(pose, input({ forward: 1 }), 1 / 60, world);
    expect(pose.y).toBeGreaterThan(8.5);
  });

  it('holding climb slips past an overhang instead of hanging under it', () => {
    const world = soil();
    for (let y = 4; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    // Open a side pocket so a climb can slip past the lip.
    for (let y = 8; y <= 10; y++) clear(world, 17, y, 16);
    // Lip over the shaft: the head hits this cell while the body is still below the rim.
    world.solid[16 + WORLD_W * (9 + WORLD_H * 16)] = 1;
    let pose: DiggerPose = {
      x: 16.5,
      y: 7.4,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
    };
    for (let i = 0; i < 240; i++) pose = stepDigger(pose, input({ climb: true }), 1 / 60, world);
    expect(pose.y).toBeGreaterThan(8.4);
  });

  it('return to surface puts the digger back on the grass above the shaft', () => {
    const world = soil();
    for (let y = 4; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    const pose: DiggerPose = {
      x: 16.5,
      y: 4,
      z: 16.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0.4,
      pitch: -0.3,
    };
    const up = returnToSurface(pose, world, SURFACE_Y);
    expect(up.y).toBeGreaterThan(SURFACE_Y - 0.08);
    expect(up.y).toBeLessThan(SURFACE_Y + 0.08);
    expect(Math.hypot(up.x - 16.5, up.z - 16.5)).toBeLessThan(2.2);
    expect(up.yaw).toBe(0.4);
  });
});
