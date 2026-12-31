/** Worker mesh at scale 1. Feet are the origin, head faces +Z, back faces +Y. */
export const WORKER_LENGTH = 0.476;
export const WORKER_WIDTH = 0.275;
export const WORKER_HEIGHT = 0.173;
export const WORKER_BACK = 0.255;
export const WORKER_FRONT = 0.221;
/** Capsule radius covering the legs. */
export const WORKER_RADIUS = WORKER_WIDTH / 2;
/** Light touching is allowed. A more negative gap is interpenetration. */
export const BODY_GAP_MIN = -0.03;

/** Queen mesh at scale 1. Same origin convention as the worker. */
export const QUEEN_WIDTH = 0.513;
export const QUEEN_HEIGHT = 0.441;
export const QUEEN_BACK = 0.491;
export const QUEEN_FRONT = 0.379;
export const QUEEN_FOOT = -0.062;

export interface BodyPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  pitch: number;
}

export interface Capsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
}

function rotate(pose: BodyPose, lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
  // Match the renderer: pitch around X, then yaw around Y, then roll around local Z.
  const cr = Math.cos(pose.roll);
  const sr = Math.sin(pose.roll);
  const x1 = lx * cr - ly * sr;
  const y1 = lx * sr + ly * cr;
  const z1 = lz;
  const cp = Math.cos(pose.pitch);
  const sp = Math.sin(pose.pitch);
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;
  const cy = Math.cos(pose.yaw);
  const sy = Math.sin(pose.yaw);
  return {
    x: x1 * cy + z2 * sy,
    y: y2,
    z: -x1 * sy + z2 * cy,
  };
}

export function workerCapsule(pose: BodyPose): Capsule {
  const back = rotate(pose, 0, WORKER_HEIGHT * 0.45, -WORKER_BACK + WORKER_RADIUS);
  const front = rotate(pose, 0, WORKER_HEIGHT * 0.45, WORKER_FRONT - WORKER_RADIUS);
  return {
    ax: pose.x + back.x,
    ay: pose.y + back.y,
    az: pose.z + back.z,
    bx: pose.x + front.x,
    by: pose.y + front.y,
    bz: pose.z + front.z,
    radius: WORKER_RADIUS,
  };
}

function corners(
  pose: BodyPose,
  halfW: number,
  y0: number,
  y1: number,
  back: number,
  front: number,
): Array<{ x: number; y: number; z: number }> {
  const out = [];
  for (const lx of [-halfW, halfW]) {
    for (const ly of [y0, y1]) {
      for (const lz of [-back, front]) {
        const p = rotate(pose, lx, ly, lz);
        out.push({ x: pose.x + p.x, y: pose.y + p.y, z: pose.z + p.z });
      }
    }
  }
  return out;
}

function workerCorners(pose: BodyPose): Array<{ x: number; y: number; z: number }> {
  return corners(pose, WORKER_WIDTH / 2, 0, WORKER_HEIGHT, WORKER_BACK, WORKER_FRONT);
}

function queenCorners(pose: BodyPose): Array<{ x: number; y: number; z: number }> {
  return corners(pose, QUEEN_WIDTH / 2, QUEEN_FOOT, QUEEN_FOOT + QUEEN_HEIGHT, QUEEN_BACK, QUEEN_FRONT);
}

function axes(pose: BodyPose): Array<{ x: number; y: number; z: number }> {
  return [rotate(pose, 1, 0, 0), rotate(pose, 0, 1, 0), rotate(pose, 0, 0, 1)];
}

function project(points: Array<{ x: number; y: number; z: number }>, axis: { x: number; y: number; z: number }): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    const d = point.x * axis.x + point.y * axis.y + point.z * axis.z;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return { min, max };
}

/** Positive when the oriented boxes are apart. Negative when they overlap. */
export function bodyGap(a: BodyPose, b: BodyPose): number {
  const reach = WORKER_LENGTH + WORKER_WIDTH;
  if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > reach) return 1;
  return boxGap(workerCorners(a), workerCorners(b), axes(a), axes(b));
}

/** Gap between a worker body and the queen mesh. */
export function queenGap(worker: BodyPose, queen: BodyPose): number {
  const reach = WORKER_LENGTH + QUEEN_BACK + QUEEN_FRONT;
  if (Math.hypot(worker.x - queen.x, worker.y - queen.y, worker.z - queen.z) > reach) return 1;
  return boxGap(workerCorners(worker), queenCorners(queen), axes(worker), axes(queen));
}

function boxGap(
  ca: Array<{ x: number; y: number; z: number }>,
  cb: Array<{ x: number; y: number; z: number }>,
  aa: Array<{ x: number; y: number; z: number }>,
  bb: Array<{ x: number; y: number; z: number }>,
): number {
  const tests = [...aa, ...bb];
  for (const left of aa) {
    for (const right of bb) {
      const cross = {
        x: left.y * right.z - left.z * right.y,
        y: left.z * right.x - left.x * right.z,
        z: left.x * right.y - left.y * right.x,
      };
      const len = Math.hypot(cross.x, cross.y, cross.z);
      if (len > 1e-5) tests.push({ x: cross.x / len, y: cross.y / len, z: cross.z / len });
    }
  }
  let gap = -Infinity;
  for (const axis of tests) {
    const pa = project(ca, axis);
    const pb = project(cb, axis);
    const separation = Math.max(pa.min - pb.max, pb.min - pa.max);
    if (separation > gap) gap = separation;
  }
  return gap;
}

export function capsuleSamples(pose: BodyPose): Array<{ x: number; y: number; z: number }> {
  const capsule = workerCapsule(pose);
  const points = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    points.push({
      x: capsule.ax + (capsule.bx - capsule.ax) * t,
      y: capsule.ay + (capsule.by - capsule.ay) * t,
      z: capsule.az + (capsule.bz - capsule.az) * t,
    });
  }
  return points;
}
