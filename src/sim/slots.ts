/** Floor, wall, and ceiling slots inside one voxel. */
export const SLOT_FLOOR = 0;
export const SLOT_WALL = 1;
export const SLOT_CEILING = 2;

export interface SlotPose {
  x: number;
  y: number;
  z: number;
  roll: number;
  pitch: number;
  surface: number;
}

export function tunnelSlotCount(hasCeiling: boolean): number {
  return hasCeiling ? 5 : 4;
}

export function chamberSlotCount(): number {
  return 8;
}

export function surfaceSlotCount(): number {
  return 6;
}

export function shaftSlotCount(): number {
  return 4;
}

/** Shaft walls: ants climb with their belly toward the wall. */
export function shaftPose(x: number, y: number, z: number, slot: number, climbUp: boolean): SlotPose {
  const cx = x + 0.5;
  const cz = z + 0.5;
  const pitch = climbUp ? Math.PI / 2 : -Math.PI / 2;
  if (slot === 0) return { x: x + 0.16, y: y + 0.5, z: cz, roll: 0, pitch, surface: SLOT_WALL };
  if (slot === 1) return { x: x + 0.84, y: y + 0.5, z: cz, roll: Math.PI, pitch, surface: SLOT_WALL };
  if (slot === 2) return { x: cx, y: y + 0.5, z: z + 0.16, roll: Math.PI / 2, pitch, surface: SLOT_WALL };
  return { x: cx, y: y + 0.5, z: z + 0.84, roll: -Math.PI / 2, pitch, surface: SLOT_WALL };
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
  const floorY = hasFloor ? y + 0.05 : y + 0.32;
  const crossX = Math.cos(yaw);
  const crossZ = -Math.sin(yaw);
  if (!tunnel) {
    const col = slot % 4;
    const row = Math.floor(slot / 4);
    const ox = (col - 1.5) * 0.2;
    const oz = (row - 0.5) * 0.28;
    return { x: cx + ox, y: floorY, z: cz + oz, roll: 0, pitch: 0, surface: SLOT_FLOOR };
  }
  if (slot <= 1) {
    const side = slot === 0 ? -1 : 1;
    return {
      x: cx + crossX * side * 0.18,
      y: floorY,
      z: cz + crossZ * side * 0.18,
      roll: 0,
      pitch: 0,
      surface: SLOT_FLOOR,
    };
  }
  if (slot <= 3) {
    const side = slot === 2 ? -1 : 1;
    return {
      x: cx + crossX * side * 0.36,
      y: floorY + 0.34,
      z: cz + crossZ * side * 0.36,
      roll: side * (Math.PI / 2),
      pitch: 0,
      surface: SLOT_WALL,
    };
  }
  return {
    x: cx,
    y: y + 0.84,
    z: cz,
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
