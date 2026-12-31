/** Fixed simulation step. Wall-clock speed only changes how many of these run. */
export const SIM_HZ = 10;
export const SIM_DT = 1 / SIM_HZ;

export const WORLD_W = 32;
export const WORLD_H = 18;
export const WORLD_D = 32;
/** y >= surfaceY is open air. y === 0 is bedrock. */
export const SURFACE_Y = 11;

export const WORKER_COUNT = 50;
export const ANT_CELLS_PER_SEC = 2.35;
export const DIG_RADIUS = 1.55;

/** Added to a cell each time a laden ant steps onto it. */
export const PHERO_DEPOSIT = 34;
export const PHERO_CAP = 90;
/** Fraction of a cell's pheromone shared with walkable neighbors per tick. */
export const PHERO_DIFFUSION = 0.0035;
/** Multiplicative loss per tick after diffusion. Faster than before so a trail stays a band. */
export const PHERO_EVAP = 0.008;
/** Weight multiplier is `1 + pheromone * PHERO_FOLLOW`. */
export const PHERO_FOLLOW = 0.28;
export const FOOD_SENSE = 5.5;
/** Unladen wanderers turn back past this nest distance unless scent leads them on. */
export const FORAGE_LEASH = 16;
/** Laden ants drop food when the nest distance field is at most this. */
export const HOME_DELIVER_DIST = 2;

/**
 * Paint tank. 120 / 4 = 30 cells. A 4-connected stroke from the nest to the
 * far food is about 28 cells, so one trail empties the tank and a second
 * trail has to wait. Refill is 6/s plus 0.05 per emerged worker: a full
 * colony fills the tank in about 14s. That is long enough that you cannot
 * keep two trails wet, and short enough to refresh a stroke the colony has
 * started to follow. Amount 72 is about twice an ant deposit (34) so a
 * one-shot stroke stays attractive long enough for workers to walk it, then
 * fades on the same evaporation clock if nobody reinforces it.
 */
export const PAINT_SUPPLY_MAX = 120;
export const PAINT_COST = 4;
export const PAINT_AMOUNT = 72;
export const PAINT_REFILL_BASE = 6;
export const PAINT_REFILL_PER_WORKER = 0.05;

export const SAVE_KEY = 'antidle_v1';
export const SAVE_VERSION = 3;
/** One-cell tunnels use floor, wall, and ceiling slots. The cap is the slot count. */
export const TUNNEL_CAP = 5;
/** Surface cells are open, so a slightly higher cap still lets the entrance flow. */
export const SURFACE_CAP = 6;
export const LANG_KEY = 'antidle_v1_lang';

/** id, x, y, z, yaw, carrying, reason, emerged, slot, roll, pitch */
export const ANT_STRIDE = 11;

export const Reason = {
  Wander: 0,
  Follow: 1,
  Sense: 2,
  Carry: 3,
} as const;

export type ReasonCode = (typeof Reason)[keyof typeof Reason];

export function foodCell(
  w: number,
  d: number,
  surfaceY: number,
): { x: number; y: number; z: number } {
  const x = Math.min(w - 2, Math.max(1, Math.round(w * 0.72)));
  const z = Math.min(d - 2, Math.max(1, Math.round(d * 0.62)));
  return { x, y: surfaceY, z };
}

/** Far marker, opposite the near food, so a random walk rarely reaches it first. */
export function farFoodCell(
  w: number,
  d: number,
  surfaceY: number,
): { x: number; y: number; z: number } {
  const near = foodCell(w, d, surfaceY);
  const x = near.x > w / 2 ? 2 : Math.max(1, w - 3);
  const z = near.z > d / 2 ? 2 : Math.max(1, d - 3);
  return { x, y: surfaceY, z };
}
