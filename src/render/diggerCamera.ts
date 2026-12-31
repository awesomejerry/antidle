/**
 * Digger camera placement. Pure voxel tests, no Three.js, so Vitest can
 * check that the lens stays in open air and out of the character.
 */

import {
  DIGGER_EYE,
  DIGGER_HEIGHT,
  collisionSolid,
  lookVector,
  type VoxelWorld,
} from '../sim/digger';
import { SURFACE_Y } from '../sim/constants';

export interface CameraVec {
  x: number;
  y: number;
  z: number;
}

export interface DiggerCameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface DiggerCameraResult extends CameraVec {
  lookX: number;
  lookY: number;
  lookZ: number;
  /** 1 hides the digger mesh so a close camera never fills the frame with the body. */
  fade: number;
  near: number;
  fov: number;
}

export const THIRD_PERSON_NEAR = 0.05;
export const FIRST_PERSON_NEAR = 0.02;
export const CAMERA_RADIUS = 0.13;
export const FIRST_PERSON_RADIUS = 0.07;

function dist(a: CameraVec, b: CameraVec): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function lerp(a: CameraVec, b: CameraVec, t: number): CameraVec {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/** Sphere vs solid voxels, including the map rim. */
export function cameraSphereBlocked(
  world: VoxelWorld,
  x: number,
  y: number,
  z: number,
  radius: number,
): boolean {
  if (y - radius < 0.02) return true;
  const minX = Math.floor(x - radius);
  const maxX = Math.floor(x + radius);
  const minY = Math.floor(y - radius);
  const maxY = Math.floor(y + radius);
  const minZ = Math.floor(z - radius);
  const maxZ = Math.floor(z + radius);
  const r2 = radius * radius;
  for (let iz = minZ; iz <= maxZ; iz++) {
    for (let iy = minY; iy <= maxY; iy++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!collisionSolid(world, ix, iy, iz)) continue;
        const cx = Math.min(ix + 1, Math.max(ix, x));
        const cy = Math.min(iy + 1, Math.max(iy, y));
        const cz = Math.min(iz + 1, Math.max(iz, z));
        const dx = x - cx;
        const dy = y - cy;
        const dz = z - cz;
        if (dx * dx + dy * dy + dz * dz < r2) return true;
      }
    }
  }
  return false;
}

/** Last clear sample from `from` toward `to`. */
export function marchClear(
  world: VoxelWorld,
  from: CameraVec,
  to: CameraVec,
  radius: number,
): CameraVec {
  const span = dist(from, to);
  if (span < 1e-4) return { ...from };
  const steps = Math.max(1, Math.ceil(span / 0.05));
  let best = { ...from };
  if (cameraSphereBlocked(world, from.x, from.y, from.z, radius)) {
    best = nudgeOpen(world, from, radius);
  }
  for (let i = 1; i <= steps; i++) {
    const point = lerp(from, to, i / steps);
    if (cameraSphereBlocked(world, point.x, point.y, point.z, radius)) break;
    best = point;
  }
  return best;
}

function nudgeOpen(world: VoxelWorld, point: CameraVec, radius: number): CameraVec {
  if (!cameraSphereBlocked(world, point.x, point.y, point.z, radius)) return point;
  const cx = Math.floor(point.x) + 0.5;
  const cy = point.y;
  const cz = Math.floor(point.z) + 0.5;
  const toward = {
    x: point.x + (cx - point.x) * 0.8,
    y: cy,
    z: point.z + (cz - point.z) * 0.8,
  };
  if (!cameraSphereBlocked(world, toward.x, toward.y, toward.z, radius)) return toward;
  for (let step = 1; step <= 8; step++) {
    const up = { x: toward.x, y: point.y + step * 0.08, z: toward.z };
    if (!cameraSphereBlocked(world, up.x, up.y, up.z, radius)) return up;
  }
  return toward;
}

function wallCount(world: VoxelWorld, x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let walls = 0;
  if (collisionSolid(world, ix + 1, iy, iz)) walls += 1;
  if (collisionSolid(world, ix - 1, iy, iz)) walls += 1;
  if (collisionSolid(world, ix, iy, iz + 1)) walls += 1;
  if (collisionSolid(world, ix, iy, iz - 1)) walls += 1;
  return walls;
}

function confinement(
  world: VoxelWorld,
  pose: DiggerCameraPose,
): { shaft: boolean; tunnel: boolean } {
  const torsoY = pose.y + 0.4;
  const walls = wallCount(world, pose.x, torsoY, pose.z);
  const ceiling = collisionSolid(world, Math.floor(pose.x), Math.floor(pose.y + DIGGER_HEIGHT + 0.15), Math.floor(pose.z));
  return { shaft: walls >= 3, tunnel: walls >= 2 && (ceiling || pose.y < SURFACE_Y - 0.2) };
}

function lookFrom(origin: CameraVec, pose: DiggerCameraPose, reach: number): CameraVec {
  const look = lookVector(pose.yaw, pose.pitch);
  return {
    x: origin.x + look.x * reach,
    y: origin.y + look.y * reach,
    z: origin.z + look.z * reach,
  };
}

export function resolveDiggerCamera(
  pose: DiggerCameraPose,
  firstPerson: boolean,
  world: VoxelWorld,
  climbing = false,
): DiggerCameraResult {
  if (firstPerson) {
    const cx = Math.floor(pose.x) + 0.5;
    const cz = Math.floor(pose.z) + 0.5;
    const lookingDown = pose.pitch < -0.85;
    const eye = nudgeOpen(
      world,
      {
        x: pose.x + (cx - pose.x) * 0.35,
        y: pose.y + DIGGER_EYE + (lookingDown ? 0.12 : 0),
        z: pose.z + (cz - pose.z) * 0.35,
      },
      FIRST_PERSON_RADIUS,
    );
    const target = lookFrom(eye, pose, 3);
    return {
      x: eye.x,
      y: eye.y,
      z: eye.z,
      lookX: target.x,
      lookY: target.y,
      lookZ: target.z,
      fade: 1,
      near: FIRST_PERSON_NEAR,
      fov: 72,
    };
  }

  const pivot = { x: pose.x, y: pose.y + DIGGER_HEIGHT * 0.58, z: pose.z };
  const space = confinement(world, pose);
  const look = lookVector(pose.yaw, pose.pitch);
  const flat = Math.hypot(look.x, look.z);
  const fx = flat > 1e-4 ? look.x / flat : Math.sin(pose.yaw);
  const fz = flat > 1e-4 ? look.z / flat : Math.cos(pose.yaw);
  const lookingDown = pose.pitch < -0.5;
  const underground = pose.y < SURFACE_Y - 0.15;

  let desired: CameraVec;
  let reach = 2.6;
  if (space.shaft || (lookingDown && underground)) {
    const cx = Math.floor(pose.x) + 0.5;
    const cz = Math.floor(pose.z) + 0.5;
    const shaftClimb = space.shaft && climbing;
    desired = {
      x: cx,
      y: Math.min(SURFACE_Y + (shaftClimb ? 0.55 : -0.25), pose.y + (lookingDown || shaftClimb ? 2.35 : 1.55)),
      z: cz,
    };
    reach = lookingDown || shaftClimb ? 2.1 : 2.4;
  } else if (space.tunnel) {
    desired = {
      x: pose.x - fx * 1.45,
      y: pose.y + 0.64,
      z: pose.z - fz * 1.45,
    };
    reach = 2.8;
  } else {
    desired = {
      x: pose.x - fx * 2.85 + Math.cos(pose.yaw) * 0.38,
      y: pose.y + (lookingDown ? 2.05 : 1.52),
      z: pose.z - fz * 2.85 - Math.sin(pose.yaw) * 0.38,
    };
    reach = lookingDown ? 2.2 : 2.8;
  }

  let resolved = marchClear(world, pivot, desired, CAMERA_RADIUS);
  if (cameraSphereBlocked(world, resolved.x, resolved.y, resolved.z, CAMERA_RADIUS)) {
    resolved = {
      x: Math.floor(pose.x) + 0.5,
      y: pose.y + 1.15,
      z: Math.floor(pose.z) + 0.5,
    };
  }
  if (dist(resolved, pivot) < 0.9) {
    const overhead = marchClear(
      world,
      pivot,
      { x: pose.x, y: pose.y + 2.7, z: pose.z },
      CAMERA_RADIUS,
    );
    if (dist(overhead, pivot) > dist(resolved, pivot) + 0.05) resolved = overhead;
  }

  let gap = dist(resolved, pivot);
  if (gap < 0.38) {
    const above = { x: pose.x, y: pose.y + DIGGER_HEIGHT + 0.32, z: pose.z };
    if (!cameraSphereBlocked(world, above.x, above.y, above.z, CAMERA_RADIUS)) {
      resolved = above;
      gap = dist(resolved, pivot);
    }
  }

  let fade = gap < 1.2 ? Math.min(1, Math.max(0, (1.2 - gap) / 0.75)) : 0;
  if (gap < 0.5) fade = Math.max(fade, 0.92);
  // Looking down a shaft, the body sits between the lens and the floor.
  if ((space.shaft || underground) && lookingDown) fade = Math.max(fade, 0.72);
  const pitched = lookFrom(resolved, pose, reach);
  // Climbing a narrow shaft while facing a wall fills the frame with soil.
  // Sit in the open column and look down at the digger instead.
  const shaftClimb = space.shaft && climbing;
  if (shaftClimb) fade = Math.min(fade, 0.12);
  const target = shaftClimb
    ? { x: pose.x, y: pose.y + 0.38, z: pose.z }
    : space.shaft || (underground && lookingDown)
      ? pitched
      : lookFrom(
          { x: pose.x, y: pose.y + DIGGER_EYE, z: pose.z },
          pose,
          reach,
        );
  return {
    x: resolved.x,
    y: resolved.y,
    z: resolved.z,
    lookX: target.x,
    lookY: target.y,
    lookZ: target.z,
    fade,
    near: THIRD_PERSON_NEAR,
    fov: space.shaft || space.tunnel ? 64 : 54,
  };
}

export function cameraAimRay(camera: DiggerCameraResult): {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
} {
  return {
    x: camera.x,
    y: camera.y,
    z: camera.z,
    dx: camera.lookX - camera.x,
    dy: camera.lookY - camera.y,
    dz: camera.lookZ - camera.z,
  };
}
