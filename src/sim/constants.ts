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
export const PHERO_DIFFUSION = 0.012;
/** Multiplicative loss per tick after diffusion. ~15s half-life at 10 Hz. */
export const PHERO_EVAP = 0.0045;
/** Weight multiplier is `1 + pheromone * PHERO_FOLLOW`. */
export const PHERO_FOLLOW = 0.28;
export const FOOD_SENSE = 5.5;
/** Laden ants drop food when the nest distance field is at most this. */
export const HOME_DELIVER_DIST = 2;

export const SAVE_KEY = 'antidle_v1';
export const SAVE_VERSION = 1;
export const LANG_KEY = 'antidle_v1_lang';

/** id, x, y, z, yaw, carrying, reason, unused */
export const ANT_STRIDE = 8;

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
