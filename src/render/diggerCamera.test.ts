import { describe, expect, it } from 'vitest';
import { SURFACE_Y, WORLD_D, WORLD_H, WORLD_W } from '../sim/constants';
import { spawnDigger, type VoxelWorld } from '../sim/digger';
import {
  CAMERA_RADIUS,
  FIRST_PERSON_RADIUS,
  cameraSphereBlocked,
  resolveDiggerCamera,
} from './diggerCamera';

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

describe('digger camera collision', () => {
  it('keeps the third-person camera in open air behind the digger on the surface', () => {
    const world = soil();
    const pose = spawnDigger(world, SURFACE_Y);
    const camera = resolveDiggerCamera(pose, false, world);
    expect(cameraSphereBlocked(world, camera.x, camera.y, camera.z, CAMERA_RADIUS)).toBe(false);
    expect(camera.y).toBeGreaterThan(pose.y + 0.8);
    const behind = (camera.x - pose.x) * Math.sin(pose.yaw) + (camera.z - pose.z) * Math.cos(pose.yaw);
    expect(behind).toBeLessThan(-1.0);
    expect(camera.fade).toBeLessThan(0.2);
  });

  it('looks down at the digger while climbing a narrow shaft', () => {
    const world = soil();
    for (let y = 5; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    const pose = {
      x: 16.5,
      y: 7.2,
      z: 16.5,
      yaw: 0.2,
      pitch: 0.08,
    };
    const camera = resolveDiggerCamera(pose, false, world, true);
    expect(cameraSphereBlocked(world, camera.x, camera.y, camera.z, CAMERA_RADIUS)).toBe(false);
    expect(camera.y).toBeGreaterThan(pose.y + 1.4);
    expect(Math.abs(camera.x - 16.5)).toBeLessThan(0.42);
    expect(Math.abs(camera.z - 16.5)).toBeLessThan(0.42);
    expect(camera.lookY).toBeLessThan(camera.y - 1);
    expect(Math.abs(camera.lookX - pose.x)).toBeLessThan(0.2);
    expect(Math.abs(camera.lookZ - pose.z)).toBeLessThan(0.2);
    expect(camera.fade).toBeLessThan(0.2);
  });

  it('looks down a one-cell shaft without entering soil or the digger', () => {
    const world = soil();
    for (let y = 5; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    const pose = {
      x: 16.5,
      y: 5,
      z: 16.5,
      yaw: 0.2,
      pitch: -1.2,
    };
    const camera = resolveDiggerCamera(pose, false, world);
    expect(cameraSphereBlocked(world, camera.x, camera.y, camera.z, CAMERA_RADIUS)).toBe(false);
    expect(camera.y).toBeGreaterThan(pose.y + 1.1);
    expect(Math.abs(camera.x - 16.5)).toBeLessThan(0.42);
    expect(Math.abs(camera.z - 16.5)).toBeLessThan(0.42);
    expect(camera.lookY).toBeLessThan(camera.y - 1);
    const lookDown = (camera.y - camera.lookY) / Math.hypot(camera.lookX - camera.x, camera.lookY - camera.y, camera.lookZ - camera.z);
    expect(lookDown).toBeGreaterThan(0.85);
  });

  it('pulls the camera into a horizontal tunnel instead of the wall', () => {
    const world = soil();
    for (let z = 14; z <= 20; z++) clear(world, 16, 8, z);
    const pose = {
      x: 16.5,
      y: 8,
      z: 16.5,
      yaw: 0,
      pitch: 0,
    };
    const camera = resolveDiggerCamera(pose, false, world);
    expect(cameraSphereBlocked(world, camera.x, camera.y, camera.z, CAMERA_RADIUS)).toBe(false);
    expect(Math.floor(camera.x)).toBe(16);
    expect(camera.z).toBeLessThan(pose.z);
    expect(camera.lookZ).toBeGreaterThan(camera.z);
  });

  it('keeps the first-person eye in the shaft with clearance from the walls', () => {
    const world = soil();
    for (let y = 6; y < SURFACE_Y; y++) clear(world, 16, y, 16);
    const pose = {
      x: 16.5,
      y: 6,
      z: 16.5,
      yaw: 0,
      pitch: -1.45,
    };
    const camera = resolveDiggerCamera(pose, true, world);
    expect(camera.fade).toBe(1);
    expect(cameraSphereBlocked(world, camera.x, camera.y, camera.z, FIRST_PERSON_RADIUS)).toBe(false);
    expect(camera.x).toBeGreaterThan(16.12);
    expect(camera.x).toBeLessThan(16.88);
    expect(camera.z).toBeGreaterThan(16.12);
    expect(camera.z).toBeLessThan(16.88);
    expect(camera.lookY).toBeLessThan(camera.y - 1);
  });
});
