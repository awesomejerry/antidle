import { WORKER_LENGTH, WORKER_WIDTH } from './body';

/** Floor, wall, and ceiling slots inside one voxel. */
export const SLOT_FLOOR = 0;
export const SLOT_WALL = 1;
export const SLOT_CEILING = 2;

export interface SlotPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  pitch: number;
  surface: number;
}

const LANE = (WORKER_WIDTH + 0.04) / 2;
const WALL_INSET = 0.012;

export function tunnelSlotCount(hasCeiling: boolean): number {
  return hasCeiling ? 5 : 4;
}

export function chamberSlotCount(): number {
  return 4;
}

export function surfaceSlotCount(): number {
  return 4;
}

export function shaftSlotCount(): number {
  return 4;
}

/** Shaft walls: feet on the wall, belly toward the wall, head along the climb. */
export function shaftPose(x: number, y: number, z: number, slot: number, climbUp: boolean): SlotPose {
  const pitch = climbUp ? -Math.PI / 2 : Math.PI / 2;
  const midY = y + 0.42;
  if (slot === 0) {
    return { x: x + WALL_INSET, y: midY, z: z + 0.5, yaw: 0, roll: -Math.PI / 2, pitch, surface: SLOT_WALL };
  }
  if (slot === 1) {
    return { x: x + 1 - WALL_INSET, y: midY, z: z + 0.5, yaw: 0, roll: Math.PI / 2, pitch, surface: SLOT_WALL };
  }
  if (slot === 2) {
    const roll = climbUp ? Math.PI : 0;
    return { x: x + 0.5, y: midY, z: z + WALL_INSET, yaw: 0, roll, pitch, surface: SLOT_WALL };
  }
  const roll = climbUp ? 0 : Math.PI;
  return { x: x + 0.5, y: midY, z: z + 1 - WALL_INSET, yaw: 0, roll, pitch, surface: SLOT_WALL };
}

/**
 * Slot layout for a cell. Cross-axis follows the walking direction so
 * left and right lanes stay stable while an ant walks a tunnel.
 */
export function slotPose(
  x: number,
  y: number,
  z: number,
  slot: number,
  yaw: number,
  hasFloor: boolean,
  tunnel: boolean,
): SlotPose {
  const cx = x + 0.5;
  const cz = z + 0.5;
  const floorY = hasFloor ? y + 0.012 : y + 0.28;
  const crossX = Math.cos(yaw);
  const crossZ = -Math.sin(yaw);
  if (!tunnel) {
    const col = slot % 2;
    const row = Math.floor(slot / 2);
    // Face +X so the long body fits two abreast and two deep in one cell.
    const ox = (col === 0 ? -1 : 1) * (WORKER_LENGTH / 2 + 0.012);
    const oz = (row === 0 ? -1 : 1) * (WORKER_WIDTH / 2 + 0.02);
    return { x: cx + ox, y: floorY, z: cz + oz, yaw: Math.PI / 2, roll: 0, pitch: 0, surface: SLOT_FLOOR };
  }
  if (slot <= 1) {
    const side = slot === 0 ? -1 : 1;
    return {
      x: cx + crossX * side * LANE,
      y: floorY,
      z: cz + crossZ * side * LANE,
      yaw,
      roll: 0,
      pitch: 0,
      surface: SLOT_FLOOR,
    };
  }
  if (slot <= 3) {
    const side = slot === 2 ? -1 : 1;
    // Feet sit on the wall. Local +Y points into the tunnel after the roll.
    const dirX = crossX * side;
    const dirZ = crossZ * side;
    if (Math.abs(dirX) >= Math.abs(dirZ)) {
      const west = dirX < 0;
      return {
        x: west ? x + WALL_INSET : x + 1 - WALL_INSET,
        y: y + 0.42,
        z: cz,
        yaw,
        roll: west ? -Math.PI / 2 : Math.PI / 2,
        pitch: 0,
        surface: SLOT_WALL,
      };
    }
    const north = dirZ < 0;
    return {
      x: cx,
      y: y + 0.42,
      z: north ? z + WALL_INSET : z + 1 - WALL_INSET,
      yaw,
      roll: north ? Math.PI / 2 : -Math.PI / 2,
      pitch: 0,
      surface: SLOT_WALL,
    };
  }
  return {
    x: cx,
    y: y + 1 - WALL_INSET,
    z: cz,
    yaw,
    roll: Math.PI,
    pitch: 0,
    surface: SLOT_CEILING,
  };
}

export function preferredSlots(count: number, carrying: boolean): number[] {
  const order: number[] = [];
  const first = carrying ? 1 : 0;
  for (let slot = first; slot < count; slot += 2) order.push(slot);
  for (let slot = 1 - first; slot < count; slot += 2) order.push(slot);
  return order;
}
