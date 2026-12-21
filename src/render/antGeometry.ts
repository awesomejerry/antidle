import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Body, legs, antennae, mandibles, and queen gaster. Used by the gait shader. */
export const AntPart = {
  Body: 0,
  LegL1: 1,
  LegR1: 2,
  LegL2: 3,
  LegR2: 4,
  LegL3: 5,
  LegR3: 6,
  AntennaL: 7,
  AntennaR: 8,
  MandibleL: 9,
  MandibleR: 10,
  Gaster: 11,
} as const;

export interface AntRig {
  geometry: BufferGeometry;
  /** Local-space point just in front of the mandibles, where food is held. */
  mouth: Vector3;
  length: number;
  height: number;
}

interface Palette {
  gaster: Color;
  gasterBand: Color;
  thorax: Color;
  petiole: Color;
  head: Color;
  limb: Color;
  mandible: Color;
  eye: Color;
}

const WORKER_PALETTE: Palette = {
  gaster: new Color(0x4a2214),
  gasterBand: new Color(0x2c120c),
  thorax: new Color(0x5c2c1a),
  petiole: new Color(0x3a1a10),
  head: new Color(0x522818),
  limb: new Color(0x2e1810),
  mandible: new Color(0x1a0e0a),
  eye: new Color(0x0a0706),
};

const QUEEN_PALETTE: Palette = {
  gaster: new Color(0x5a2614),
  gasterBand: new Color(0x32120a),
  thorax: new Color(0x6e321c),
  petiole: new Color(0x441c10),
  head: new Color(0x5e2a18),
  limb: new Color(0x341a10),
  mandible: new Color(0x1c100c),
  eye: new Color(0x0a0706),
};

const _from = new Vector3();
const _to = new Vector3();
const _dir = new Vector3();
const _mid = new Vector3();
const _yAxis = new Vector3(0, 1, 0);
const _quat = new Quaternion();

function paint(
  geometry: BufferGeometry,
  part: number,
  pivot: Vector3,
  color: Color,
  shade?: (x: number, y: number, z: number, out: Color) => void,
): BufferGeometry {
  geometry.deleteAttribute('uv');
  const position = geometry.getAttribute('position');
  const count = position.count;
  const parts = new Float32Array(count);
  const pivots = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const tint = new Color();
  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    parts[i] = part;
    pivots[i * 3] = pivot.x;
    pivots[i * 3 + 1] = pivot.y;
    pivots[i * 3 + 2] = pivot.z;
    tint.copy(color);
    if (shade) shade(x, y, z, tint);
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  geometry.setAttribute('aPart', new BufferAttribute(parts, 1));
  geometry.setAttribute('aPivot', new BufferAttribute(pivots, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  return geometry;
}

function ellipsoid(
  rx: number,
  ry: number,
  rz: number,
  widthSegs: number,
  heightSegs: number,
): BufferGeometry {
  const geometry = new SphereGeometry(1, widthSegs, heightSegs);
  geometry.scale(rx, ry, rz);
  return geometry;
}

/** Capsule spanning `from` → `to`, including the rounded caps. */
function bone(from: Vector3, to: Vector3, radius: number, radial = 7): BufferGeometry {
  _from.copy(from);
  _to.copy(to);
  _dir.copy(_to).sub(_from);
  const dist = Math.max(0.004, _dir.length());
  const cyl = Math.max(0.002, dist - radius * 2);
  const geometry = new CapsuleGeometry(radius, cyl, 3, radial);
  _dir.multiplyScalar(1 / dist);
  _quat.setFromUnitVectors(_yAxis, _dir);
  geometry.applyQuaternion(_quat);
  _mid.copy(_from).add(_to).multiplyScalar(0.5);
  geometry.translate(_mid.x, _mid.y, _mid.z);
  return geometry;
}

/**
 * Revolve a radius/z profile around the ant's long axis.
 * Profile is ordered from the rear (low z) to the front (high z).
 */
function revolveZ(
  profile: ReadonlyArray<readonly [number, number]>,
  segs: number,
  yScale: number,
  yLift: number,
): BufferGeometry {
  const rings = profile.length;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < rings; i++) {
    const [radius, z] = profile[i];
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const y = Math.sin(a) * radius * yScale + yLift;
      positions.push(x, y, z);
    }
  }
  const stride = segs + 1;
  for (let i = 0; i < rings - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = i * stride + s;
      const b = a + stride;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function gasterShade(palette: Palette, rear: number, front: number) {
  return (_x: number, y: number, z: number, out: Color): void => {
    const t = (z - rear) / Math.max(1e-4, front - rear);
    const band = 0.5 + 0.5 * Math.sin(t * Math.PI * 7.2);
    out.copy(palette.gaster).lerp(palette.gasterBand, band * 0.55);
    if (y < 0) out.multiplyScalar(0.82);
    else out.offsetHSL(0.01, 0.04, 0.04 + t * 0.03);
  };
}

function addLeg(
  parts: BufferGeometry[],
  palette: Palette,
  part: number,
  hip: Vector3,
  knee: Vector3,
  foot: Vector3,
  femurR: number,
  tibiaR: number,
): void {
  const femur = bone(hip, knee, femurR, 6);
  parts.push(paint(femur, part, hip, palette.limb));
  const tibia = bone(knee, foot, tibiaR, 6);
  parts.push(paint(tibia, part, hip, palette.limb));
  const tarsusEnd = foot.clone().add(new Vector3(Math.sign(foot.x) * 0.012, -0.004, 0.01));
  const tarsus = bone(foot, tarsusEnd, tibiaR * 0.72, 5);
  parts.push(paint(tarsus, part, hip, palette.limb));
}

function addAntenna(
  parts: BufferGeometry[],
  palette: Palette,
  part: number,
  root: Vector3,
  elbow: Vector3,
  tip: Vector3,
  radius: number,
): void {
  parts.push(paint(bone(root, elbow, radius, 6), part, root, palette.limb));
  parts.push(paint(bone(elbow, tip, radius * 0.78, 6), part, root, palette.limb));
}

function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const geometry of parts) geometry.dispose();
  if (!merged) throw new Error('Failed to build ant geometry');
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

function buildAnt(kind: 'worker' | 'queen'): AntRig {
  const queen = kind === 'queen';
  const palette = queen ? QUEEN_PALETTE : WORKER_PALETTE;
  const s = queen ? 1.72 : 1;
  const gasterScale = queen ? 1.38 : 1;
  const parts: BufferGeometry[] = [];

  const gasterRear = -0.255 * s * (queen ? 1.12 : 1);
  const gasterFront = -0.078 * s;
  const gasterY = 0.092 * s;
  const gasterProfile: Array<readonly [number, number]> = queen
    ? [
        [0.006 * s, gasterRear],
        [0.034 * s * gasterScale, gasterRear + 0.03 * s],
        [0.072 * s * gasterScale, gasterRear + 0.07 * s],
        [0.098 * s * gasterScale, gasterRear + 0.12 * s],
        [0.108 * s * gasterScale, gasterRear + 0.17 * s],
        [0.102 * s * gasterScale, gasterRear + 0.22 * s],
        [0.082 * s * gasterScale, gasterRear + 0.27 * s],
        [0.052 * s, gasterFront - 0.02 * s],
        [0.028 * s, gasterFront],
      ]
    : [
        [0.004 * s, gasterRear],
        [0.022 * s, gasterRear + 0.022 * s],
        [0.046 * s, gasterRear + 0.05 * s],
        [0.062 * s, gasterRear + 0.082 * s],
        [0.068 * s, gasterRear + 0.112 * s],
        [0.06 * s, gasterRear + 0.14 * s],
        [0.044 * s, gasterFront - 0.016 * s],
        [0.026 * s, gasterFront],
      ];
  const gaster = revolveZ(gasterProfile, queen ? 16 : 14, queen ? 0.86 : 0.8, gasterY);
  const gasterPivot = new Vector3(0, gasterY, (gasterRear + gasterFront) * 0.5);
  parts.push(
    paint(gaster, queen ? AntPart.Gaster : AntPart.Body, gasterPivot, palette.gaster, gasterShade(palette, gasterRear, gasterFront)),
  );

  const petioleZ = -0.052 * s;
  const petiole = ellipsoid(0.016 * s, 0.015 * s, 0.02 * s, 8, 6);
  petiole.translate(0, 0.086 * s, petioleZ);
  parts.push(paint(petiole, AntPart.Body, new Vector3(0, 0.086 * s, petioleZ), palette.petiole));
  if (queen) {
    const post = ellipsoid(0.02 * s, 0.018 * s, 0.018 * s, 8, 6);
    post.translate(0, 0.09 * s, petioleZ - 0.028 * s);
    parts.push(paint(post, AntPart.Body, new Vector3(0, 0.09 * s, petioleZ), palette.petiole));
  }

  const thoraxZ = 0.018 * s;
  const thorax = ellipsoid(queen ? 0.058 * s : 0.046 * s, queen ? 0.05 * s : 0.04 * s, queen ? 0.078 * s : 0.068 * s, 12, 9);
  thorax.translate(0, 0.108 * s, thoraxZ);
  parts.push(
    paint(thorax, AntPart.Body, new Vector3(0, 0.108 * s, thoraxZ), palette.thorax, (_x, y, _z, out) => {
      if (y > 0.12 * s) out.offsetHSL(0.01, 0.05, 0.05);
      else out.multiplyScalar(0.9);
    }),
  );
  const pronotum = ellipsoid(queen ? 0.042 * s : 0.034 * s, 0.028 * s, 0.03 * s, 10, 7);
  pronotum.translate(0, 0.124 * s, 0.062 * s);
  parts.push(paint(pronotum, AntPart.Body, new Vector3(0, 0.12 * s, 0.05 * s), palette.thorax));

  const headZ = 0.128 * s;
  const head = ellipsoid(queen ? 0.05 * s : 0.042 * s, queen ? 0.036 * s : 0.032 * s, queen ? 0.046 * s : 0.04 * s, 12, 9);
  head.rotateX(-0.28);
  head.translate(0, 0.112 * s, headZ);
  parts.push(paint(head, AntPart.Body, new Vector3(0, 0.112 * s, headZ), palette.head));

  for (const side of [-1, 1]) {
    const eye = ellipsoid(0.01 * s, 0.012 * s, 0.014 * s, 7, 5);
    eye.translate(side * 0.03 * s, 0.118 * s, headZ + 0.012 * s);
    parts.push(paint(eye, AntPart.Body, new Vector3(0, 0.112 * s, headZ), palette.eye));
  }

  const mandibleRootL = new Vector3(-0.014 * s, 0.096 * s, headZ + 0.03 * s);
  const mandibleRootR = new Vector3(0.014 * s, 0.096 * s, headZ + 0.03 * s);
  const mandibleTipL = new Vector3(-0.01 * s, 0.09 * s, headZ + 0.062 * s);
  const mandibleTipR = new Vector3(0.01 * s, 0.09 * s, headZ + 0.062 * s);
  parts.push(paint(bone(mandibleRootL, mandibleTipL, 0.007 * s, 5), AntPart.MandibleL, mandibleRootL, palette.mandible));
  parts.push(paint(bone(mandibleRootR, mandibleTipR, 0.007 * s, 5), AntPart.MandibleR, mandibleRootR, palette.mandible));

  const antRootL = new Vector3(-0.016 * s, 0.132 * s, headZ + 0.018 * s);
  const antRootR = new Vector3(0.016 * s, 0.132 * s, headZ + 0.018 * s);
  addAntenna(
    parts,
    palette,
    AntPart.AntennaL,
    antRootL,
    new Vector3(-0.028 * s, 0.168 * s, headZ + 0.05 * s),
    new Vector3(-0.05 * s, 0.158 * s, headZ + 0.092 * s),
    0.0055 * s,
  );
  addAntenna(
    parts,
    palette,
    AntPart.AntennaR,
    antRootR,
    new Vector3(0.028 * s, 0.168 * s, headZ + 0.05 * s),
    new Vector3(0.05 * s, 0.158 * s, headZ + 0.092 * s),
    0.0055 * s,
  );

  const hips: Array<{ part: number; hip: Vector3; knee: Vector3; foot: Vector3 }> = [
    {
      part: AntPart.LegL1,
      hip: new Vector3(-0.03 * s, 0.09 * s, 0.05 * s),
      knee: new Vector3(-0.078 * s, 0.128 * s, 0.078 * s),
      foot: new Vector3(-0.108 * s, 0.006 * s, 0.108 * s),
    },
    {
      part: AntPart.LegR1,
      hip: new Vector3(0.03 * s, 0.09 * s, 0.05 * s),
      knee: new Vector3(0.078 * s, 0.128 * s, 0.078 * s),
      foot: new Vector3(0.108 * s, 0.006 * s, 0.108 * s),
    },
    {
      part: AntPart.LegL2,
      hip: new Vector3(-0.034 * s, 0.088 * s, 0.012 * s),
      knee: new Vector3(-0.092 * s, 0.124 * s, 0.01 * s),
      foot: new Vector3(-0.124 * s, 0.006 * s, -0.004 * s),
    },
    {
      part: AntPart.LegR2,
      hip: new Vector3(0.034 * s, 0.088 * s, 0.012 * s),
      knee: new Vector3(0.092 * s, 0.124 * s, 0.01 * s),
      foot: new Vector3(0.124 * s, 0.006 * s, -0.004 * s),
    },
    {
      part: AntPart.LegL3,
      hip: new Vector3(-0.03 * s, 0.09 * s, -0.028 * s),
      knee: new Vector3(-0.086 * s, 0.13 * s, -0.062 * s),
      foot: new Vector3(-0.118 * s, 0.006 * s, -0.108 * s),
    },
    {
      part: AntPart.LegR3,
      hip: new Vector3(0.03 * s, 0.09 * s, -0.028 * s),
      knee: new Vector3(0.086 * s, 0.13 * s, -0.062 * s),
      foot: new Vector3(0.118 * s, 0.006 * s, -0.108 * s),
    },
  ];
  for (const leg of hips) {
    addLeg(parts, palette, leg.part, leg.hip, leg.knee, leg.foot, 0.009 * s, 0.0065 * s);
  }

  const geometry = mergeParts(parts);
  const mouth = new Vector3(0, 0.092 * s, headZ + 0.07 * s);
  const box = geometry.boundingBox;
  const length = box ? box.max.z - box.min.z : 0.5 * s;
  const height = box ? box.max.y - box.min.y : 0.18 * s;
  return { geometry, mouth, length, height };
}

/** Worker facing +Z, feet near y = 0. */
export function createAntGeometry(): BufferGeometry {
  return createWorkerRig().geometry;
}

export function createWorkerRig(): AntRig {
  return buildAnt('worker');
}

export function createQueenRig(): AntRig {
  return buildAnt('queen');
}

/** Small organic berry held in the mandibles. */
export function createFoodMorselGeometry(): BufferGeometry {
  const berry = ellipsoid(0.028, 0.024, 0.03, 9, 7);
  const lump = ellipsoid(0.016, 0.014, 0.015, 7, 5);
  lump.translate(0.012, 0.006, 0.008);
  const merged = mergeGeometries([berry, lump], false);
  berry.dispose();
  lump.dispose();
  if (!merged) throw new Error('Failed to build food morsel');
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}
