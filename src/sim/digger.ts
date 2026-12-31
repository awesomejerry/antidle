/**
 * Digger movement and aimed digging. Pure and deterministic: no DOM, no
 * clock of its own. The caller supplies dt and the voxel buffer.
 *
 * The body fits in a one-cell tunnel and a one-cell shaft, so the same holes
 * the ants walk are holes the digger can walk.
 */

import { SURFACE_Y } from './constants';

export const DIGGER_RADIUS = 0.22;
export const DIGGER_HEIGHT = 0.78;
export const DIGGER_EYE = 0.56;
export const DIGGER_REACH = 4.25;
export const WALK_SPEED = 3.5;
export const GRAVITY = 22;
export const JUMP_SPEED = 7.1;
export const CLIMB_SPEED = 4.4;
export const DIG_BLOCK_RADIUS = 0.45;

export interface DiggerPose {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
}

export interface DiggerInput {
  forward: number;
  strafe: number;
  jump: boolean;
  /** Held climb. Also used when walking into a shaft wall. */
  climb: boolean;
}

export interface VoxelWorld {
  w: number;
  h: number;
  d: number;
  solid: Uint8Array;
}

export interface DigAim {
  ok: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  dist: number;
  reason: 'bedrock' | 'none' | null;
}

const SUBSTEP = 1 / 90;

/** Collision treats the map edges and anything below the world as solid. */
export function collisionSolid(world: VoxelWorld, x: number, y: number, z: number): boolean {
  if (x < 0 || z < 0 || x >= world.w || z >= world.d || y < 0) return true;
  if (y >= world.h) return false;
  return world.solid[x + world.w * (y + world.h * z)] === 1;
}

/** Digging only sees real soil voxels, including bedrock. */
function digSolid(world: VoxelWorld, x: number, y: number, z: number): boolean {
  if (x < 0 || y < 0 || z < 0 || x >= world.w || y >= world.h || z >= world.d) return false;
  return world.solid[x + world.w * (y + world.h * z)] === 1;
}

function overlaps(world: VoxelWorld, x: number, y: number, z: number): boolean {
  const eps = 1e-4;
  const minX = Math.floor(x - DIGGER_RADIUS + eps);
  const maxX = Math.floor(x + DIGGER_RADIUS - eps);
  const minY = Math.floor(y + eps);
  const maxY = Math.floor(y + DIGGER_HEIGHT - eps);
  const minZ = Math.floor(z - DIGGER_RADIUS + eps);
  const maxZ = Math.floor(z + DIGGER_RADIUS - eps);
  for (let iz = minZ; iz <= maxZ; iz++) {
    for (let iy = minY; iy <= maxY; iy++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (collisionSolid(world, ix, iy, iz)) return true;
      }
    }
  }
  return false;
}

function onGround(world: VoxelWorld, x: number, y: number, z: number): boolean {
  return !overlaps(world, x, y, z) && overlaps(world, x, y - 0.03, z);
}

function touchingWall(world: VoxelWorld, x: number, y: number, z: number): boolean {
  return (
    overlaps(world, x + 0.08, y, z) ||
    overlaps(world, x - 0.08, y, z) ||
    overlaps(world, x, y, z + 0.08) ||
    overlaps(world, x, y, z - 0.08)
  );
}

/** Three or more solid sides at torso height: a one-cell shaft or a tight corner. */
export function inNarrowShaft(world: VoxelWorld, x: number, y: number, z: number): boolean {
  const ix = Math.floor(x);
  const iy = Math.floor(y + 0.35);
  const iz = Math.floor(z);
  let walls = 0;
  if (collisionSolid(world, ix + 1, iy, iz)) walls += 1;
  if (collisionSolid(world, ix - 1, iy, iz)) walls += 1;
  if (collisionSolid(world, ix, iy, iz + 1)) walls += 1;
  if (collisionSolid(world, ix, iy, iz - 1)) walls += 1;
  return walls >= 3;
}

export function canClimb(world: VoxelWorld, x: number, y: number, z: number): boolean {
  return touchingWall(world, x, y, z) || inNarrowShaft(world, x, y, z);
}

function slide(
  world: VoxelWorld,
  x: number,
  y: number,
  z: number,
  dx: number,
  dy: number,
  dz: number,
): { x: number; y: number; z: number; hit: boolean } {
  if (!overlaps(world, x + dx, y + dy, z + dz)) {
    return { x: x + dx, y: y + dy, z: z + dz, hit: false };
  }
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (overlaps(world, x + dx * mid, y + dy * mid, z + dz * mid)) hi = mid;
    else lo = mid;
  }
  return { x: x + dx * lo, y: y + dy * lo, z: z + dz * lo, hit: true };
}

function stepOnce(pose: DiggerPose, input: DiggerInput, dt: number, world: VoxelWorld): DiggerPose {
  const forwardX = Math.sin(pose.yaw);
  const forwardZ = Math.cos(pose.yaw);
  const rightX = Math.cos(pose.yaw);
  const rightZ = -Math.sin(pose.yaw);
  let wishX = forwardX * input.forward + rightX * input.strafe;
  let wishZ = forwardZ * input.forward + rightZ * input.strafe;
  const mag = Math.hypot(wishX, wishZ);
  if (mag > 1) {
    wishX /= mag;
    wishZ /= mag;
  }

  const grounded = onGround(world, pose.x, pose.y, pose.z);
  let { x, y, z } = pose;
  let vy = pose.vy;

  const dx = wishX * WALK_SPEED * dt;
  let moved = slide(world, x, y, z, dx, 0, 0);
  if (moved.hit && grounded) {
    const stepped = slide(world, x, y + 1, z, dx, 0, 0);
    if (!stepped.hit) moved = { ...stepped, y: y + 1 };
  }
  const hitWallX = moved.hit;
  x = moved.x;

  const dz = wishZ * WALK_SPEED * dt;
  moved = slide(world, x, y, z, 0, 0, dz);
  if (moved.hit && onGround(world, x, y, z)) {
    const stepped = slide(world, x, y + 1, z, 0, 0, dz);
    if (!stepped.hit) moved = { ...stepped, y: y + 1 };
  }
  const hitWallZ = moved.hit;
  z = moved.z;
  y = moved.y;

  const pressedWall = hitWallX || hitWallZ;
  const climbing =
    canClimb(world, x, y, z) && (input.climb || (input.forward > 0.1 && pressedWall && inNarrowShaft(world, x, y, z)));
  if (climbing) {
    vy = CLIMB_SPEED;
  } else {
    if (input.jump && onGround(world, x, y, z)) vy = JUMP_SPEED;
    vy = Math.max(-18, vy - GRAVITY * dt);
  }
  const vertical = slide(world, x, y, z, 0, vy * dt, 0);
  const landed = vertical.hit && vy < 0;
  const bumped = vertical.hit && vy > 0;
  y = vertical.y;
  if (landed || bumped) vy = 0;

  // An overhang can pin the head while climbing. Step sideways into open air
  // so the body can keep rising instead of hanging under the lip.
  const headBlocked = collisionSolid(world, Math.floor(x), Math.floor(y + DIGGER_HEIGHT + 0.02), Math.floor(z));
  if (bumped && climbing && headBlocked) {
    const nudged = nudgePastOverhang(world, x, y, z);
    x = nudged.x;
    y = nudged.y;
    z = nudged.z;
    if (nudged.y > vertical.y + 1e-4) vy = CLIMB_SPEED;
  }

  return { ...pose, x, y, z, vx: wishX, vz: wishZ, vy };
}

function nudgePastOverhang(
  world: VoxelWorld,
  x: number,
  y: number,
  z: number,
): { x: number; y: number; z: number } {
  const offsets: Array<[number, number]> = [];
  for (const dist of [0.18, 0.34, 0.52, 0.7, 0.88, 1.05]) {
    offsets.push([dist, 0], [-dist, 0], [0, dist], [0, -dist], [dist, dist], [dist, -dist], [-dist, dist], [-dist, -dist]);
  }
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Array<[number, number]>) {
    offsets.push([ix + dx + 0.5 - x, iz + dz + 0.5 - z]);
  }
  let best = { x, y, z };
  for (const [dx, dz] of offsets) {
    const nx = x + dx;
    const nz = z + dz;
    if (overlaps(world, nx, y, nz)) continue;
    const rise = slide(world, nx, y, nz, 0, 0.28, 0);
    if (rise.y > best.y + 0.01) best = { x: nx, y: rise.y, z: nz };
  }
  return best;
}

/** When a climb clears the rim of a shaft, step onto neighboring solid ground. */
export function mantleFromShaft(
  pose: DiggerPose,
  world: VoxelWorld,
  surfaceY: number,
): DiggerPose {
  if (pose.y < surfaceY - 0.2) return pose;
  if (onGround(world, pose.x, pose.y, pose.z)) return pose;
  const offsets: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  for (const [dx, dz] of offsets) {
    const x = Math.floor(pose.x) + dx + 0.5;
    const z = Math.floor(pose.z) + dz + 0.5;
    if (!overlaps(world, x, surfaceY, z) && onGround(world, x, surfaceY, z)) {
      return { ...pose, x, y: surfaceY, z, vy: 0 };
    }
  }
  return pose;
}

export function stepDigger(pose: DiggerPose, input: DiggerInput, dt: number, world: VoxelWorld): DiggerPose {
  const capped = Math.min(0.05, Math.max(0, dt));
  const steps = Math.max(1, Math.ceil(capped / SUBSTEP));
  const h = capped / steps;
  let current = pose;
  for (let i = 0; i < steps; i++) current = stepOnce(current, input, h, world);
  if (input.climb || input.forward > 0.1) {
    current = mantleFromShaft(current, world, SURFACE_Y);
  }
  return current;
}

export function lookVector(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const flat = Math.cos(pitch);
  return { x: Math.sin(yaw) * flat, y: Math.sin(pitch), z: Math.cos(yaw) * flat };
}

export interface RayHitCell {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  dist: number;
}

/** First solid voxel the ray enters, or null past `reach`. */
export function raycastSolid(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  reach: number,
  solidAt: (x: number, y: number, z: number) => boolean,
): RayHitCell | null {
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8 || reach <= 0) return null;
  dx /= len;
  dy /= len;
  dz /= len;

  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);
  let tMaxX = stepX === 0 ? Infinity : (stepX > 0 ? x + 1 - ox : ox - x) * tDeltaX;
  let tMaxY = stepY === 0 ? Infinity : (stepY > 0 ? y + 1 - oy : oy - y) * tDeltaY;
  let tMaxZ = stepZ === 0 ? Infinity : (stepZ > 0 ? z + 1 - oz : oz - z) * tDeltaZ;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let dist = 0;
  for (let i = 0; i < 48; i++) {
    if (solidAt(x, y, z)) return { x, y, z, nx, ny, nz, dist };
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      if (tMaxX > reach) return null;
      x += stepX;
      dist = tMaxX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY <= tMaxZ) {
      if (tMaxY > reach) return null;
      y += stepY;
      dist = tMaxY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      if (tMaxZ > reach) return null;
      z += stepZ;
      dist = tMaxZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }
  }
  return null;
}

export interface AimRay {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}

/**
 * The soil cell under the crosshair. With no ray, the aim starts at the eyes
 * along the look direction. A camera ray is used when the third-person camera
 * is offset, so the highlighted cell is the one in the middle of the screen.
 * Bedrock is reported and not broken. Cells farther than `DIGGER_REACH` from
 * the eyes are ignored.
 */
export function aimDig(pose: DiggerPose, world: VoxelWorld, ray?: AimRay): DigAim {
  const look = lookVector(pose.yaw, pose.pitch);
  const originX = ray?.x ?? pose.x;
  const originY = ray?.y ?? pose.y + DIGGER_EYE;
  const originZ = ray?.z ?? pose.z;
  const dirX = ray?.dx ?? look.x;
  const dirY = ray?.dy ?? look.y;
  const dirZ = ray?.dz ?? look.z;
  const fromEye = Math.hypot(originX - pose.x, originY - (pose.y + DIGGER_EYE), originZ - pose.z);
  const hit = raycastSolid(
    originX,
    originY,
    originZ,
    dirX,
    dirY,
    dirZ,
    DIGGER_REACH + fromEye + 0.5,
    (x, y, z) => digSolid(world, x, y, z),
  );
  const none: DigAim = { ok: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, dist: 0, reason: 'none' };
  const tunnel = undergroundTunnelAim(pose, world);
  if (tunnel) return tunnel;
  if (!hit) return none;
  const distEye = Math.hypot(hit.x + 0.5 - pose.x, hit.y + 0.5 - (pose.y + DIGGER_EYE), hit.z + 0.5 - pose.z);
  if (distEye > DIGGER_REACH) return none;
  if (hit.y === 0) return { ...hit, ok: false, reason: 'bedrock' };
  return { ...hit, ok: true, reason: null };
}

/**
 * At the bottom of a shaft the eye sits near the top of the cell, so a level
 * look hits the wall at head height. Prefer the solid cell at foot level so
 * one dig opens a passage the digger can walk into.
 */
function undergroundTunnelAim(pose: DiggerPose, world: VoxelWorld): DigAim | null {
  if (pose.y >= SURFACE_Y - 0.05) return null;
  if (Math.abs(pose.pitch) > 0.55) return null;
  const standY = Math.max(1, Math.floor(pose.y + 0.08));
  const flat = Math.hypot(Math.sin(pose.yaw), Math.cos(pose.yaw));
  if (flat < 1e-4) return null;
  const fx = Math.sin(pose.yaw);
  const fz = Math.cos(pose.yaw);
  const hereX = Math.floor(pose.x);
  const hereZ = Math.floor(pose.z);
  for (let dist = 0.45; dist <= DIGGER_REACH; dist += 0.28) {
    const tx = Math.floor(pose.x + fx * dist);
    const tz = Math.floor(pose.z + fz * dist);
    if (tx === hereX && tz === hereZ) continue;
    if (!digSolid(world, tx, standY, tz)) continue;
    const distEye = Math.hypot(tx + 0.5 - pose.x, standY + 0.5 - (pose.y + DIGGER_EYE), tz + 0.5 - pose.z);
    if (distEye > DIGGER_REACH) return null;
    if (standY === 0) {
      return { ok: false, x: tx, y: 0, z: tz, nx: 0, ny: 1, nz: 0, dist: distEye, reason: 'bedrock' };
    }
    const nx = tx === hereX ? 0 : tx < hereX ? 1 : -1;
    const nz = tz === hereZ ? 0 : tz < hereZ ? 1 : -1;
    return { ok: true, x: tx, y: standY, z: tz, nx, ny: 0, nz, dist: distEye, reason: null };
  }
  return null;
}

export function facePoint(aim: DigAim): { x: number; y: number; z: number } {
  return {
    x: aim.x + 0.5 + aim.nx * 0.5,
    y: aim.y + 0.5 + aim.ny * 0.5,
    z: aim.z + 0.5 + aim.nz * 0.5,
  };
}

function occupiesQueen(x: number, y: number, z: number, queen: { x: number; y: number; z: number }): boolean {
  return Math.floor(x) === queen.x && Math.floor(z) === queen.z && y < queen.y + 1.15;
}

function nearbySurfaceStand(
  world: VoxelWorld,
  surfaceY: number,
  fromX: number,
  fromZ: number,
): DiggerPose | null {
  for (let radius = 1; radius <= 6; radius++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
        const x = Math.floor(fromX) + dx + 0.5;
        const z = Math.floor(fromZ) + dz + 0.5;
        if (!overlaps(world, x, surfaceY, z) && onGround(world, x, surfaceY, z)) {
          return { x, y: surfaceY, z, vx: 0, vy: 0, vz: 0, yaw: 0.2, pitch: -0.32 };
        }
      }
    }
  }
  return null;
}

/** Feet on the soil at the middle of the map, dropped into a shaft if one is already there. */
export function spawnDigger(
  world: VoxelWorld,
  surfaceY: number,
  queen: { x: number; y: number; z: number } | null = null,
): DiggerPose {
  const x = world.w / 2 + 0.5;
  const z = world.d / 2 + 0.5;
  let y = surfaceY;
  for (let i = 0; i < world.h; i++) {
    if (onGround(world, x, y, z)) break;
    y -= 1;
    if (y < 1) {
      y = 1;
      break;
    }
  }
  const dropped = { x, y, z, vx: 0, vy: 0, vz: 0, yaw: 0.2, pitch: -0.32 };
  if (queen && occupiesQueen(dropped.x, dropped.y, dropped.z, queen)) {
    return nearbySurfaceStand(world, surfaceY, x, z) ?? { ...dropped, y: surfaceY };
  }
  return dropped;
}

function standAt(world: VoxelWorld, x: number, z: number, surfaceY: number): DiggerPose | null {
  let y = surfaceY;
  for (let i = 0; i < world.h + 2; i++) {
    if (!overlaps(world, x, y, z) && onGround(world, x, y, z)) {
      return { x, y, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: -0.2 };
    }
    y -= 1;
    if (y < 1) break;
  }
  return null;
}

/**
 * Lift the digger back to open ground. A clear shaft rises in place; otherwise
 * the nearest surface column that can hold the body is used.
 */
export function returnToSurface(pose: DiggerPose, world: VoxelWorld, surfaceY: number): DiggerPose {
  const here = standAt(world, pose.x, pose.z, surfaceY);
  if (here && here.y >= surfaceY - 0.05) {
    return { ...here, yaw: pose.yaw, pitch: pose.pitch };
  }
  for (let radius = 0; radius <= 6; radius++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
        const x = Math.floor(pose.x) + dx + 0.5;
        const z = Math.floor(pose.z) + dz + 0.5;
        const stand = standAt(world, x, z, surfaceY);
        if (stand && stand.y >= surfaceY - 0.05) {
          return { ...stand, yaw: pose.yaw, pitch: pose.pitch };
        }
      }
    }
  }
  return here ? { ...here, yaw: pose.yaw, pitch: pose.pitch } : { ...pose, y: surfaceY, vy: 0 };
}
