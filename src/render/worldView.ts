import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  AlwaysStencilFunc,
  AmbientLight,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DecrementWrapStencilOp,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  FrontSide,
  Group,
  IncrementWrapStencilOp,
  RingGeometry,
  Fog,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  LinearSRGBColorSpace,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NotEqualStencilFunc,
  PlaneGeometry,
  ReplaceStencilOp,
  MOUSE,
  Object3D,
  PerspectiveCamera,
  Plane,
  PointLight,
  Raycaster,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createAntGeometry } from './antGeometry';
import { buildIsosurface } from './marchingCubes';
import { sectionVoidCells } from './sectionVoids';
import { DIGGER_EYE, lookVector } from '../sim/digger';
import { chooseQueenCell } from '../sim/queenTarget';
import type { QueenReject } from '../sim/simulation';
import {
  ANT_STRIDE,
  DIG_RADIUS,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
  foodCell,
} from '../sim/constants';

const CHUNK = 8;
const PHERO_MAX = 7000;
const ANT_MAX = 64;
const VOID_MAX = 2048;

export interface RayHit {
  point: Vector3;
  normal: Vector3;
}

export interface HoverCell {
  x: number;
  y: number;
  z: number;
}

export interface QueenPreview {
  x: number;
  y: number;
  z: number;
  ok: boolean;
  reason: QueenReject | null;
}

interface Ghost {
  id: number;
  fromX: number;
  fromY: number;
  fromZ: number;
  fromYaw: number;
  toX: number;
  toY: number;
  toZ: number;
  toYaw: number;
  carrying: boolean;
  reason: number;
  alive: boolean;
}

function chunkOfOrigin(origin: number): number {
  return Math.floor((origin + 1) / CHUNK);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Soft round falloff. Overlapping splats blend into a ribbon instead of tiles. */
/** Dark opening with a bright rim, so a one-cell shaft reads on the cut. */
function makeVoidTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.fillStyle = '#120c09';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#f0c36a';
  ctx.lineWidth = 5;
  ctx.strokeRect(3.5, 3.5, size - 7, size - 7);
  ctx.strokeStyle = '#ffe7a8';
  ctx.lineWidth = 2;
  ctx.strokeRect(6, 6, size - 12, size - 12);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = LinearSRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function makeScentTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.12, 'rgba(255,255,255,0.82)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,0.28)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.06)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = LinearSRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export class WorldView {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly soilMat: MeshStandardMaterial;
  private readonly antMat: MeshStandardMaterial;
  private readonly outlineMat: MeshBasicMaterial;
  private readonly pheroMat: MeshBasicMaterial;
  private readonly queenMat: MeshStandardMaterial;
  private readonly clipPlanes: Plane[] = [];
  private readonly plane = new Plane(new Vector3(0, -1, 0), 0);
  private readonly chunks = new Map<string, Mesh>();
  private readonly stencilGroups = new Map<string, Group>();
  private readonly cap: Mesh;
  private readonly stencilBack: MeshBasicMaterial;
  private readonly stencilFront: MeshBasicMaterial;
  private clipOn = false;
  private clipAxis: 'x' | 'y' | 'z' = 'y';
  private clipCut = 0;
  private readonly soilMeshes: Mesh[] = [];
  private readonly antMesh: InstancedMesh;
  private readonly outlineMesh: InstancedMesh;
  private readonly pheroMesh: InstancedMesh;
  private readonly queen: Mesh;
  private readonly followedMesh: Mesh;
  private readonly queenLight: PointLight;
  private readonly brush: Mesh;
  private readonly queenBox: Mesh;
  private readonly queenEdge: LineSegments;
  private readonly queenMark: Mesh;
  private readonly voidMesh: InstancedMesh;
  private readonly digger: Group;
  private readonly aimBox: Mesh;
  private pilot = false;
  private pilotFirst = false;
  private pilotMoving = false;
  private pilotPose: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
  private readonly dummy = new Object3D();
  private readonly pointer = new Vector2();
  private readonly caster = new Raycaster();
  private readonly projected = new Vector3();
  private readonly look = new Vector3();
  private readonly tint = new Color();
  private solid: Uint8Array<ArrayBufferLike> = new Uint8Array(WORLD_W * WORLD_H * WORLD_D);
  private ghosts = new Map<number, Ghost>();
  private snapTime = 0;
  private snapInterval = 100;
  private smell = false;
  private followId: number | null = null;
  private queenBaseY = 0;
  private pheroIndex: Uint32Array<ArrayBufferLike> = new Uint32Array();
  private pheroValue: Float32Array<ArrayBufferLike> = new Float32Array();
  private pheroDirty = false;
  private readonly food = foodCell(WORLD_W, WORLD_D, SURFACE_Y);
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = false;
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(0xb7d6ee, 1);

    this.scene.background = new Color(0xb7d6ee);
    this.scene.fog = new Fog(0xb7d6ee, 55, 120);

    this.camera = new PerspectiveCamera(42, 1, 0.08, 220);
    this.camera.position.set(WORLD_W / 2 + 26, 28, WORLD_D / 2 + 30);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(WORLD_W / 2, 5.5, WORLD_D / 2);
    this.camera.position.set(WORLD_W / 2 + 26, 28, WORLD_D / 2 + 30);
    this.camera.lookAt(this.controls.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 90;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.look.copy(this.controls.target);
    this.controls.update();
    this.controls.mouseButtons.LEFT = MOUSE.PAN;
    this.controls.mouseButtons.RIGHT = MOUSE.ROTATE;
    this.controls.mouseButtons.MIDDLE = MOUSE.DOLLY;

    this.soilMat = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0,
      side: DoubleSide,
      clippingPlanes: this.clipPlanes,
    });
    this.antMat = new MeshStandardMaterial({
      color: 0xe6c79a,
      roughness: 0.48,
      metalness: 0.02,
      emissive: 0x8a5a30,
      emissiveIntensity: 0.85,
      clippingPlanes: this.clipPlanes,
    });
    this.outlineMat = new MeshBasicMaterial({
      color: 0x1a100c,
      side: BackSide,
      clippingPlanes: this.clipPlanes,
    });
    this.queenMat = new MeshStandardMaterial({
      color: 0xd0893a,
      roughness: 0.42,
      metalness: 0.14,
      emissive: 0x6a3a10,
      emissiveIntensity: 0.4,
      clippingPlanes: this.clipPlanes,
    });
    this.pheroMat = new MeshBasicMaterial({
      map: makeScentTexture(),
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
      side: DoubleSide,
      clippingPlanes: this.clipPlanes,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });

    this.addLights();
    this.addGround();
    this.addFood();

    const antGeo = createAntGeometry();
    this.outlineMesh = new InstancedMesh(antGeo, this.outlineMat, ANT_MAX);
    this.outlineMesh.count = 0;
    this.outlineMesh.frustumCulled = false;
    this.scene.add(this.outlineMesh);
    this.antMesh = new InstancedMesh(antGeo, this.antMat, ANT_MAX);
    this.antMesh.count = 0;
    this.antMesh.castShadow = true;
    this.antMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(ANT_MAX * 3), 3);
    this.antMesh.frustumCulled = false;
    this.scene.add(this.antMesh);

    const splat = new PlaneGeometry(1, 1);
    this.pheroMesh = new InstancedMesh(splat, this.pheroMat, PHERO_MAX);
    this.pheroMesh.count = 0;
    this.pheroMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(PHERO_MAX * 3), 3);
    this.pheroMesh.frustumCulled = false;
    this.pheroMesh.renderOrder = 2;
    this.scene.add(this.pheroMesh);

    this.followedMesh = new Mesh(
      antGeo,
      new MeshBasicMaterial({
        color: 0xffe3a3,
        clippingPlanes: this.clipPlanes,
      }),
    );
    this.followedMesh.visible = false;
    this.followedMesh.renderOrder = 7;
    this.followedMesh.frustumCulled = false;
    this.scene.add(this.followedMesh);

    this.queen = new Mesh(antGeo, this.queenMat);
    this.queen.scale.setScalar(2.6);
    this.queen.castShadow = true;
    this.queen.visible = false;
    this.scene.add(this.queen);
    this.queenLight = new PointLight(0xffc56a, 0, 7, 2);
    this.scene.add(this.queenLight);

    this.brush = new Mesh(
      new SphereGeometry(DIG_RADIUS, 18, 12),
      new MeshBasicMaterial({
        color: 0xf0c36a,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
        clippingPlanes: this.clipPlanes,
      }),
    );
    this.brush.visible = false;
    this.scene.add(this.brush);

    const queenGeo = new BoxGeometry(0.92, 0.92, 0.92);
    this.queenBox = new Mesh(
      queenGeo,
      new MeshBasicMaterial({
        color: 0x8ee07a,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        depthTest: false,
        clippingPlanes: this.clipPlanes,
      }),
    );
    this.queenBox.visible = false;
    this.queenBox.renderOrder = 8;
    this.scene.add(this.queenBox);
    this.queenEdge = new LineSegments(
      new EdgesGeometry(queenGeo),
      new LineBasicMaterial({
        color: 0x8ee07a,
        depthTest: false,
        clippingPlanes: this.clipPlanes,
      }),
    );
    this.queenEdge.visible = false;
    this.queenEdge.renderOrder = 9;
    this.scene.add(this.queenEdge);
    this.queenMark = new Mesh(
      new CircleGeometry(0.34, 20),
      new MeshBasicMaterial({
        color: 0x8ee07a,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        side: DoubleSide,
        clippingPlanes: this.clipPlanes,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    this.queenMark.visible = false;
    this.queenMark.renderOrder = 8;
    this.scene.add(this.queenMark);
    this.voidMesh = new InstancedMesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({
        map: makeVoidTexture(),
        color: 0xffffff,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -6,
      }),
      VOID_MAX,
    );
    this.voidMesh.count = 0;
    this.voidMesh.frustumCulled = false;
    this.voidMesh.renderOrder = 4;
    this.voidMesh.visible = false;
    this.scene.add(this.voidMesh);

    this.digger = this.makeDigger();
    this.digger.visible = false;
    this.scene.add(this.digger);
    this.aimBox = new Mesh(
      new PlaneGeometry(0.86, 0.86),
      new MeshBasicMaterial({
        color: 0xf0c36a,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    this.aimBox.visible = false;
    this.aimBox.renderOrder = 6;
    this.scene.add(this.aimBox);

    const stencilBase = (): MeshBasicMaterial => {
      const material = new MeshBasicMaterial();
      material.depthWrite = false;
      material.depthTest = false;
      material.colorWrite = false;
      material.stencilWrite = true;
      material.stencilFunc = AlwaysStencilFunc;
      material.clippingPlanes = [this.plane];
      return material;
    };
    this.stencilBack = stencilBase();
    this.stencilBack.side = BackSide;
    this.stencilBack.stencilFail = IncrementWrapStencilOp;
    this.stencilBack.stencilZFail = IncrementWrapStencilOp;
    this.stencilBack.stencilZPass = IncrementWrapStencilOp;
    this.stencilFront = stencilBase();
    this.stencilFront.side = FrontSide;
    this.stencilFront.stencilFail = DecrementWrapStencilOp;
    this.stencilFront.stencilZFail = DecrementWrapStencilOp;
    this.stencilFront.stencilZPass = DecrementWrapStencilOp;

    this.cap = new Mesh(
      new PlaneGeometry(96, 96),
      new MeshStandardMaterial({
        color: 0x5c3d2a,
        roughness: 1,
        metalness: 0,
        side: DoubleSide,
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: NotEqualStencilFunc,
        stencilFail: ReplaceStencilOp,
        stencilZFail: ReplaceStencilOp,
        stencilZPass: ReplaceStencilOp,
      }),
    );
    this.cap.renderOrder = 1.1;
    this.cap.visible = false;
    this.cap.onAfterRender = (renderer) => {
      renderer.clearStencil();
    };
    this.scene.add(this.cap);
    this.pheroMesh.renderOrder = 3;
    this.outlineMesh.renderOrder = 5;
    this.antMesh.renderOrder = 6;
    this.queen.renderOrder = 6;

    this.resize();
  }

  resize(): void {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  setSolid(solid: Uint8Array<ArrayBufferLike>): void {
    this.solid = solid;
    this.rebuildAll();
    this.syncSectionVoids();
  }

  applyDig(cells: number[]): void {
    for (const index of cells) {
      if (index >= 0 && index < this.solid.length) this.solid[index] = 0;
    }
    this.rebuildCells(cells);
    this.syncSectionVoids();
  }

  setQueen(cell: HoverCell | null): void {
    if (!cell) {
      this.queen.visible = false;
      this.queenLight.intensity = 0;
      return;
    }
    const y = this.hasFloor(cell.x, cell.y, cell.z) ? cell.y + 0.04 : cell.y + 0.2;
    this.queenBaseY = y;
    this.queen.position.set(cell.x + 0.5, y, cell.z + 0.5);
    this.queen.visible = true;
    this.queenLight.position.set(cell.x + 0.5, y + 0.6, cell.z + 0.5);
    this.queenLight.intensity = 1.1;
  }

  setSnapshot(
    ants: Float32Array,
    pheroIndex: Uint32Array<ArrayBufferLike>,
    pheroValue: Float32Array<ArrayBufferLike>,
    now: number,
  ): void {
    const interval = this.snapTime === 0 ? 100 : Math.min(250, Math.max(16, now - this.snapTime));
    this.snapInterval = interval;
    this.snapTime = now;
    for (const ghost of this.ghosts.values()) ghost.alive = false;
    for (let i = 0; i < ants.length; i += ANT_STRIDE) {
      const id = ants[i];
      const x = ants[i + 1];
      const y = ants[i + 2];
      const z = ants[i + 3];
      const yaw = ants[i + 4];
      let ghost = this.ghosts.get(id);
      if (!ghost) {
        ghost = {
          id,
          fromX: x,
          fromY: y,
          fromZ: z,
          fromYaw: yaw,
          toX: x,
          toY: y,
          toZ: z,
          toYaw: yaw,
          carrying: ants[i + 5] > 0.5,
          reason: ants[i + 6],
          alive: true,
        };
        this.ghosts.set(id, ghost);
      } else {
        const pose = this.pose(ghost, 1);
        const jump = Math.hypot(pose.x - x, pose.y - y, pose.z - z);
        ghost.fromX = jump > 2.5 ? x : pose.x;
        ghost.fromY = jump > 2.5 ? y : pose.y;
        ghost.fromZ = jump > 2.5 ? z : pose.z;
        ghost.fromYaw = jump > 2.5 ? yaw : pose.yaw;
        ghost.toX = x;
        ghost.toY = y;
        ghost.toZ = z;
        ghost.toYaw = yaw;
        ghost.carrying = ants[i + 5] > 0.5;
        ghost.reason = ants[i + 6];
        ghost.alive = true;
      }
    }
    for (const [id, ghost] of this.ghosts) {
      if (!ghost.alive) this.ghosts.delete(id);
    }
    this.pheroIndex = pheroIndex;
    this.pheroValue = pheroValue;
    this.pheroDirty = true;
  }

  setSmell(on: boolean): void {
    if (this.smell === on) return;
    this.smell = on;
    this.soilMat.color.set(on ? 0xc8c0b8 : 0xffffff);
    this.antMat.emissive.set(on ? 0xc47a40 : 0x8a5a30);
    this.antMat.emissiveIntensity = on ? 1 : 0.85;
    this.pheroDirty = true;
  }

  setClip(enabled: boolean, axis: 'x' | 'y' | 'z', amount: number): void {
    const was = this.clipPlanes.length > 0;
    if (!enabled) {
      this.clipPlanes.length = 0;
    } else {
      if (this.clipPlanes.length === 0) this.clipPlanes.push(this.plane);
      const span = axis === 'x' ? WORLD_W : axis === 'y' ? WORLD_H : WORLD_D;
      const cut = span * Math.min(1, Math.max(0, amount));
      this.clipAxis = axis;
      this.clipCut = cut;
      const normal = axis === 'x' ? new Vector3(-1, 0, 0) : axis === 'y' ? new Vector3(0, -1, 0) : new Vector3(0, 0, -1);
      const point = new Vector3(axis === 'x' ? cut : 0, axis === 'y' ? cut : 0, axis === 'z' ? cut : 0);
      this.plane.setFromNormalAndCoplanarPoint(normal, point);
      this.orientCap();
    }
    this.clipOn = enabled;
    this.syncSectionVoids();
    this.cap.visible = enabled;
    for (const [key, group] of this.stencilGroups) {
      const soil = this.chunks.get(key);
      group.visible = enabled && soil !== undefined && soil.visible;
    }
    if (was !== enabled) this.touchClipping();
  }

  private orientCap(): void {
    this.plane.coplanarPoint(this.cap.position);
    const normal = this.plane.normal;
    this.cap.lookAt(this.cap.position.x - normal.x, this.cap.position.y - normal.y, this.cap.position.z - normal.z);
  }

  private syncStencil(key: string, geometry: BufferGeometry | null): void {
    let group = this.stencilGroups.get(key);
    if (!geometry) {
      if (group) group.visible = false;
      return;
    }
    if (!group) {
      const back = new Mesh(geometry, this.stencilBack);
      const front = new Mesh(geometry, this.stencilFront);
      back.renderOrder = 1;
      front.renderOrder = 1;
      group = new Group();
      group.add(back, front);
      this.scene.add(group);
      this.stencilGroups.set(key, group);
    } else {
      const back = group.children[0] as Mesh;
      const front = group.children[1] as Mesh;
      back.geometry = geometry;
      front.geometry = geometry;
    }
    group.visible = this.clipOn;
  }

  /** Digger pose for this frame. `pilot` means the digger camera is in control. */
  syncDigger(
    pose: { x: number; y: number; z: number; yaw: number; pitch: number },
    pilot: boolean,
    firstPerson: boolean,
    moving: boolean,
  ): void {
    this.pilotPose = pose;
    this.pilot = pilot;
    this.pilotFirst = firstPerson;
    this.pilotMoving = moving;
    if (pilot) this.controls.enabled = false;
  }

  leaveDigger(pose: { x: number; y: number; z: number } | null): void {
    this.pilot = false;
    this.pilotFirst = false;
    this.aimBox.visible = false;
    this.hideQueenPreview();
    this.digger.visible = pose !== null;
    this.camera.near = 0.08;
    this.camera.fov = 42;
    this.camera.updateProjectionMatrix();
    this.controls.enabled = true;
    if (pose) {
      this.controls.target.set(pose.x, pose.y + 0.4, pose.z);
      this.camera.position.set(pose.x + 11, pose.y + 9, pose.z + 13);
      this.look.copy(this.controls.target);
      this.controls.update();
    }
  }

  setAimBlock(
    cell: { x: number; y: number; z: number } | null,
    nx: number,
    ny: number,
    nz: number,
    blocked: boolean,
  ): void {
    if (!cell) {
      this.aimBox.visible = false;
      return;
    }
    this.aimBox.visible = true;
    this.aimBox.position.set(cell.x + 0.5 + nx * 0.52, cell.y + 0.5 + ny * 0.52, cell.z + 0.5 + nz * 0.52);
    const out = this.aimBox.position.clone();
    out.x += nx;
    out.y += ny;
    out.z += nz;
    this.aimBox.lookAt(out);
    const material = this.aimBox.material as MeshBasicMaterial;
    material.color.set(blocked ? 0xe15a48 : 0xf0c36a);
  }

  /** Pixel position of a world point on the canvas, after the digger camera is applied. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    if (this.pilot && this.pilotPose) this.updateDiggerCamera(this.pilotPose, this.pilotFirst);
    this.projected.set(x, y, z).project(this.camera);
    if (this.projected.z < -1 || this.projected.z > 1) return null;
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (this.projected.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-this.projected.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  }

  previewQueen(px: number, py: number, pz: number, nx: number, ny: number, nz: number): QueenPreview | null {
    return this.setHover('queen', { point: new Vector3(px, py, pz), normal: new Vector3(nx, ny, nz) });
  }

  private makeDigger(): Group {
    const suit = new MeshStandardMaterial({
      color: 0xf0b254,
      roughness: 0.48,
      metalness: 0.05,
      emissive: 0x8a4e12,
      emissiveIntensity: 0.35,
    });
    const dark = new MeshStandardMaterial({ color: 0x2c241c, roughness: 0.72 });
    const visor = new MeshStandardMaterial({
      color: 0x1a3e58,
      roughness: 0.18,
      metalness: 0.35,
      emissive: 0x2aa0d0,
      emissiveIntensity: 1.1,
    });
    const group = new Group();
    const body = new Mesh(new CylinderGeometry(0.18, 0.2, 0.3, 8), suit);
    body.position.y = 0.34;
    const head = new Mesh(new SphereGeometry(0.13, 10, 8), suit);
    head.position.y = 0.6;
    const glass = new Mesh(new BoxGeometry(0.18, 0.08, 0.04), visor);
    glass.position.set(0, 0.62, 0.11);
    const pack = new Mesh(new BoxGeometry(0.16, 0.16, 0.08), dark);
    pack.position.set(0, 0.38, -0.14);
    group.add(body, head, glass, pack);
    for (const side of [-1, 1]) {
      const leg = new Mesh(new CylinderGeometry(0.04, 0.05, 0.2, 6), dark);
      leg.position.set(side * 0.07, 0.1, 0);
      group.add(leg);
    }
    return group;
  }

  private updateDiggerCamera(
    pose: { x: number; y: number; z: number; yaw: number; pitch: number },
    firstPerson: boolean,
  ): void {
    const dir = lookVector(pose.yaw, pose.pitch);
    const eye = new Vector3(pose.x, pose.y + DIGGER_EYE, pose.z);
    const lookDir = new Vector3(dir.x, dir.y, dir.z);
    this.camera.near = firstPerson ? 0.04 : 0.08;
    this.camera.fov = firstPerson ? 70 : 56;
    this.camera.updateProjectionMatrix();
    if (firstPerson) {
      this.camera.position.copy(eye);
      this.camera.lookAt(eye.clone().add(lookDir));
      return;
    }
    const forward = new Vector3(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
    const steep = lookDir.y < -0.55;
    const focus = new Vector3(
      pose.x + forward.x * (steep ? 0.15 : 1.35),
      Math.max(pose.y - 0.4, pose.y + 0.42 + Math.min(0, lookDir.y) * 2.2),
      pose.z + forward.z * (steep ? 0.15 : 1.35),
    );
    const desired = eye.clone().addScaledVector(forward, -4.2).add(new Vector3(0, steep ? 2.6 : 2.05, 0));
    let resolved = this.pullCameraClear(eye, desired, 1.2, true);
    if (resolved.distanceTo(eye) < 1.8) {
      const overhead = this.shaftOverlook(pose.x, pose.y, pose.z);
      if (overhead) resolved = overhead;
    }
    this.camera.position.copy(resolved);
    this.camera.lookAt(focus);
  }

  /** A clear spot above a narrow shaft, so the third-person view is not inside the soil. */
  private shaftOverlook(x: number, y: number, z: number): Vector3 | null {
    let best: Vector3 | null = null;
    for (let step = 1; step <= 16; step++) {
      const py = y + step * 0.5;
      if (this.cameraBlocked(new Vector3(x, py, z))) continue;
      best = new Vector3(x + 0.85, py + 1.15, z + 0.85);
      if (!this.cameraBlocked(best) && py >= SURFACE_Y) return best;
    }
    return best && !this.cameraBlocked(best) ? best : null;
  }

  follow(id: number | null): void {
    this.followId = id;
    this.camera.near = id === null ? 0.08 : 0.03;
    this.camera.updateProjectionMatrix();
    this.controls.enabled = id === null;
    if (id === null) {
      this.controls.target.copy(this.look);
      this.controls.update();
    }
  }

  setHover(mode: 'dig' | 'queen', hit: RayHit | null): QueenPreview | null {
    if (mode === 'dig') {
      this.hideQueenPreview();
      this.brush.visible = hit !== null;
      if (hit) this.brush.position.copy(hit.point);
      return null;
    }
    this.brush.visible = false;
    if (!hit) {
      this.hideQueenPreview();
      return null;
    }
    const choice = chooseQueenCell(
      this.solid,
      hit.point.x,
      hit.point.y,
      hit.point.z,
      hit.normal.x,
      hit.normal.y,
      hit.normal.z,
    );
    const occupied = this.queen.visible;
    const ok = choice.ok && !occupied;
    const reason: QueenReject | null = occupied ? 'occupied' : choice.reason;
    this.paintQueenPreview(ok, choice.cell, hit);
    if (!choice.cell) return { x: -1, y: -1, z: -1, ok: false, reason: reason ?? 'bounds' };
    return { x: choice.cell.x, y: choice.cell.y, z: choice.cell.z, ok, reason };
  }

  hideHover(): void {
    this.brush.visible = false;
    this.hideQueenPreview();
  }

  /** The queen just moved in, so a green preview must not stay green. */
  markHoverOccupied(): void {
    if (!this.queenBox.visible && !this.queenMark.visible) return;
    const color = 0xe15a48;
    (this.queenBox.material as MeshBasicMaterial).color.set(color);
    (this.queenEdge.material as LineBasicMaterial).color.set(color);
    (this.queenMark.material as MeshBasicMaterial).color.set(color);
    (this.queenBox.material as MeshBasicMaterial).opacity = 0.3;
  }

  raycast(clientX: number, clientY: number): RayHit | null {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.caster.setFromCamera(this.pointer, this.camera);
    const hits = this.caster.intersectObjects(this.soilMeshes, false);
    const hit = hits.find((candidate) => {
      if (this.clipPlanes.length === 0) return true;
      return this.plane.distanceToPoint(candidate.point) >= -0.02;
    });
    if (!hit?.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
    return { point: hit.point.clone(), normal };
  }

  pickAnt(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const now = performance.now();
    const alpha = smooth(this.snapTime === 0 ? 1 : (now - this.snapTime) / this.snapInterval);
    let bestId: number | null = null;
    let bestZ = Infinity;
    let bestD = 26 * 26;
    for (const ghost of this.ghosts.values()) {
      const pose = this.pose(ghost, alpha);
      this.projected.set(pose.x, pose.y + 0.12, pose.z).project(this.camera);
      if (this.projected.z < -1 || this.projected.z > 1) continue;
      const sx = (this.projected.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.projected.y * 0.5 + 0.5) * rect.height;
      const d = (sx - px) * (sx - px) + (sy - py) * (sy - py);
      if (d < bestD && this.projected.z < bestZ) {
        bestD = d;
        bestZ = this.projected.z;
        bestId = ghost.id;
      }
    }
    return bestId;
  }

  selectedAnt(): { id: number; reason: number; carrying: boolean } | null {
    if (this.followId === null) return null;
    const ghost = this.ghosts.get(this.followId);
    if (!ghost) return null;
    return { id: ghost.id, reason: ghost.reason, carrying: ghost.carrying };
  }

  frame(now: number): void {
    if (this.disposed) return;
    if (this.pheroDirty) {
      this.writePheromone();
      this.pheroDirty = false;
    }
    const alpha = smooth(this.snapTime === 0 ? 1 : (now - this.snapTime) / this.snapInterval);
    this.writeAnts(now, alpha);
    if (this.queen.visible) {
      this.queen.rotation.y = now * 0.0004;
      this.queen.position.y = this.queenBaseY + Math.sin(now * 0.003) * 0.012;
    }
    if (this.pilotPose) {
      const bob = this.pilot && this.pilotMoving ? Math.sin(now * 0.014) * 0.025 : 0;
      this.digger.position.set(this.pilotPose.x, this.pilotPose.y + bob + 0.04, this.pilotPose.z);
      this.digger.rotation.y = this.pilotPose.yaw;
      this.digger.visible = !(this.pilot && this.pilotFirst);
    }
    if (this.pilot && this.pilotPose) this.updateDiggerCamera(this.pilotPose, this.pilotFirst);
    else if (this.followId !== null) this.updateFollow(alpha);
    else {
      this.controls.enabled = true;
      this.controls.update();
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.dispose();
  }

  private addLights(): void {
    this.scene.add(new AmbientLight(0xfff6ea, 0.48));
    this.scene.add(new HemisphereLight(0xd5ebff, 0x6a4e34, 0.72));
    const sun = new DirectionalLight(0xfff1d4, 2.35);
    sun.position.set(22, 38, 12);
    this.scene.add(sun);
    const fill = new DirectionalLight(0x9ec4ea, 0.45);
    fill.position.set(-16, 12, -10);
    this.scene.add(fill);
  }

  private addGround(): void {
    const ground = new Mesh(
      new CircleGeometry(52, 48),
      new MeshStandardMaterial({ color: 0x6d8d4e, roughness: 1, metalness: 0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(WORLD_W / 2, -0.04, WORLD_D / 2);
    this.scene.add(ground);
    const blob = new Mesh(
      new CircleGeometry(20, 40),
      new MeshBasicMaterial({ color: 0x1a2414, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.set(WORLD_W / 2, -0.03, WORLD_D / 2);
    this.scene.add(blob);
  }

  private addFood(): void {
    const groupOrigin = new Vector3(this.food.x + 0.5, SURFACE_Y, this.food.z + 0.5);
    const berryMat = new MeshStandardMaterial({
      color: 0xc4372e,
      roughness: 0.42,
      emissive: 0x4a120e,
      emissiveIntensity: 0.45,
      clippingPlanes: this.clipPlanes,
    });
    const berry = new Mesh(new SphereGeometry(0.42, 16, 12), berryMat);
    berry.position.copy(groupOrigin).add(new Vector3(0, 0.36, 0));
    berry.castShadow = true;
    const berry2 = new Mesh(new SphereGeometry(0.3, 14, 10), berryMat);
    berry2.position.copy(groupOrigin).add(new Vector3(0.34, 0.26, 0.16));
    berry2.castShadow = true;
    const leaf = new Mesh(
      new SphereGeometry(0.16, 8, 6),
      new MeshStandardMaterial({ color: 0x3c7a32, roughness: 0.7, clippingPlanes: this.clipPlanes }),
    );
    leaf.scale.set(1.1, 0.35, 0.7);
    leaf.position.copy(groupOrigin).add(new Vector3(0.05, 0.7, 0));
    const ring = new Mesh(
      new RingGeometry(0.7, 0.95, 28),
      new MeshBasicMaterial({
        color: 0xffe08a,
        side: DoubleSide,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        clippingPlanes: this.clipPlanes,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(groupOrigin);
    ring.position.y = SURFACE_Y + 0.06;
    const pole = new Mesh(
      new CylinderGeometry(0.035, 0.04, 1.35, 7),
      new MeshStandardMaterial({
        color: 0xe6c56a,
        emissive: 0x8a6a20,
        emissiveIntensity: 0.55,
        roughness: 0.4,
        clippingPlanes: this.clipPlanes,
      }),
    );
    pole.position.copy(groupOrigin).add(new Vector3(0, 0.95, 0));
    const light = new PointLight(0xffb060, 1.35, 10, 2);
    light.position.copy(groupOrigin).add(new Vector3(0, 0.8, 0));
    this.scene.add(berry, berry2, leaf, pole, ring, light);
  }

  private touchClipping(): void {
    const materials: Material[] = [this.soilMat, this.antMat, this.outlineMat, this.queenMat, this.pheroMat];
    for (const material of materials) material.needsUpdate = true;
    for (const mesh of [this.brush, this.queenBox, this.queenEdge, this.queenMark]) {
      const material = mesh.material;
      if (!Array.isArray(material)) material.needsUpdate = true;
    }
  }

  private hideQueenPreview(): void {
    this.queenBox.visible = false;
    this.queenEdge.visible = false;
    this.queenMark.visible = false;
  }

  private paintQueenPreview(ok: boolean, cell: { x: number; y: number; z: number } | null, hit: RayHit): void {
    const color = ok ? 0x8ee07a : 0xe15a48;
    const boxMat = this.queenBox.material as MeshBasicMaterial;
    const edgeMat = this.queenEdge.material as LineBasicMaterial;
    const markMat = this.queenMark.material as MeshBasicMaterial;
    boxMat.color.set(color);
    edgeMat.color.set(color);
    markMat.color.set(color);
    boxMat.opacity = ok ? 0.5 : 0.48;
    if (cell) {
      this.queenBox.position.set(cell.x + 0.5, cell.y + 0.45, cell.z + 0.5);
      this.queenEdge.position.copy(this.queenBox.position);
      this.queenBox.visible = true;
      this.queenEdge.visible = true;
    } else {
      this.queenBox.visible = false;
      this.queenEdge.visible = false;
    }
    this.queenMark.position.copy(hit.point).addScaledVector(hit.normal, 0.07);
    this.queenMark.lookAt(this.queenMark.position.clone().add(hit.normal));
    this.queenMark.visible = true;
  }

  private syncSectionVoids(): void {
    if (!this.clipOn) {
      this.voidMesh.count = 0;
      this.voidMesh.visible = false;
      return;
    }
    const cells = sectionVoidCells(
      this.solid,
      WORLD_W,
      WORLD_H,
      WORLD_D,
      SURFACE_Y,
      this.clipAxis,
      this.clipCut,
    );
    const count = Math.min(cells.length, VOID_MAX);
    const nudge = 0.04;
    for (let i = 0; i < count; i++) {
      const cell = cells[i];
      let x = cell.x + 0.5;
      let y = cell.y + 0.5;
      let z = cell.z + 0.5;
      // Sit just on the open side of the cut so the mark draws in front of the cap.
      if (this.clipAxis === 'y') {
        y = this.clipCut - this.plane.normal.y * nudge;
        this.dummy.rotation.set(-Math.PI / 2, 0, 0);
      } else if (this.clipAxis === 'x') {
        x = this.clipCut - this.plane.normal.x * nudge;
        this.dummy.rotation.set(0, Math.PI / 2, 0);
      } else {
        z = this.clipCut - this.plane.normal.z * nudge;
        this.dummy.rotation.set(0, 0, 0);
      }
      this.dummy.position.set(x, y, z);
      this.dummy.scale.set(0.9, 0.9, 1);
      this.dummy.updateMatrix();
      this.voidMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.voidMesh.count = count;
    this.voidMesh.visible = count > 0;
    this.voidMesh.instanceMatrix.needsUpdate = true;
  }

  private hasFloor(x: number, y: number, z: number): boolean {
    if (y <= 0) return false;
    const below = x + WORLD_W * (y - 1 + WORLD_H * z);
    return this.solid[below] === 1;
  }

  private isSolid(x: number, y: number, z: number): boolean {
    if (x < 0 || y < 0 || z < 0 || x >= WORLD_W || y >= WORLD_H || z >= WORLD_D) return false;
    return this.solid[x + WORLD_W * (y + WORLD_H * z)] === 1;
  }

  private rebuildAll(): void {
    const maxX = chunkOfOrigin(WORLD_W - 1);
    const maxY = chunkOfOrigin(WORLD_H - 1);
    const maxZ = chunkOfOrigin(WORLD_D - 1);
    for (let cz = 0; cz <= maxZ; cz++) {
      for (let cy = 0; cy <= maxY; cy++) {
        for (let cx = 0; cx <= maxX; cx++) this.rebuildChunk(cx, cy, cz);
      }
    }
  }

  private rebuildCells(cells: number[]): void {
    const dirty = new Set<string>();
    for (const index of cells) {
      const x = index % WORLD_W;
      const y = Math.floor(index / WORLD_W) % WORLD_H;
      const z = Math.floor(index / (WORLD_W * WORLD_H));
      for (const ox of [x - 1, x]) {
        for (const oy of [y - 1, y]) {
          for (const oz of [z - 1, z]) {
            if (ox < -1 || oy < -1 || oz < -1 || ox > WORLD_W - 1 || oy > WORLD_H - 1 || oz > WORLD_D - 1) {
              continue;
            }
            dirty.add(`${chunkOfOrigin(ox)},${chunkOfOrigin(oy)},${chunkOfOrigin(oz)}`);
          }
        }
      }
    }
    for (const key of dirty) {
      const [cx, cy, cz] = key.split(',').map((part) => Number(part));
      this.rebuildChunk(cx, cy, cz);
    }
  }

  private rebuildChunk(cx: number, cy: number, cz: number): void {
    const ox0 = cx * CHUNK - 1;
    const oy0 = cy * CHUNK - 1;
    const oz0 = cz * CHUNK - 1;
    const data = buildIsosurface({
      solid: this.solid,
      w: WORLD_W,
      h: WORLD_H,
      d: WORLD_D,
      surfaceY: SURFACE_Y,
      ox0,
      ox1: Math.min(WORLD_W - 1, ox0 + CHUNK - 1),
      oy0,
      oy1: Math.min(WORLD_H - 1, oy0 + CHUNK - 1),
      oz0,
      oz1: Math.min(WORLD_D - 1, oz0 + CHUNK - 1),
    });
    const key = `${cx},${cy},${cz}`;
    let mesh = this.chunks.get(key);
    if (data.indices.length === 0) {
      if (mesh) mesh.visible = false;
      this.syncStencil(key, null);
      return;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(data.normals, 3));
    geometry.setAttribute('color', new BufferAttribute(data.colors, 3));
    geometry.setIndex(new BufferAttribute(data.indices, 1));
    if (!mesh) {
      mesh = new Mesh(geometry, this.soilMat);
      mesh.renderOrder = 2;
      this.scene.add(mesh);
      this.chunks.set(key, mesh);
      this.soilMeshes.push(mesh);
    } else {
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      mesh.visible = true;
    }
    this.syncStencil(key, geometry);
  }

  private pose(ghost: Ghost, alpha: number): { x: number; y: number; z: number; yaw: number } {
    return {
      x: lerp(ghost.fromX, ghost.toX, alpha),
      y: lerp(ghost.fromY, ghost.toY, alpha),
      z: lerp(ghost.fromZ, ghost.toZ, alpha),
      yaw: lerpAngle(ghost.fromYaw, ghost.toYaw, alpha),
    };
  }

  private writeAnts(now: number, alpha: number): void {
    let n = 0;
    for (const ghost of this.ghosts.values()) {
      if (n >= ANT_MAX) break;
      const pose = this.pose(ghost, alpha);
      const bob = Math.sin(now * 0.014 + ghost.id) * 0.02;
      const side = ((ghost.id % 5) - 2) * 0.03;
      const followed = ghost.id === this.followId;
      // Overview ants are enlarged so they read from far away. In the follow
      // camera every worker drops to a smaller size so neighbors do not fill the lens.
      const close = this.followId !== null;
      const base = close ? (ghost.carrying ? 1.7 : 1.55) : ghost.carrying ? 2.45 : 2.25;
      const scale = base * (followed ? 1.08 : 1);
      this.dummy.position.set(
        pose.x + Math.cos(pose.yaw) * side,
        pose.y + bob,
        pose.z - Math.sin(pose.yaw) * side,
      );
      this.dummy.rotation.set(0, pose.yaw, Math.sin(now * 0.016 + ghost.id) * 0.12);
      this.dummy.scale.setScalar(followed ? scale : scale * 1.1);
      this.dummy.updateMatrix();
      this.outlineMesh.setMatrixAt(n, this.dummy.matrix);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.antMesh.setMatrixAt(n, this.dummy.matrix);
      if (followed) {
        this.followedMesh.visible = true;
        this.followedMesh.position.copy(this.dummy.position);
        this.followedMesh.rotation.copy(this.dummy.rotation);
        this.followedMesh.scale.copy(this.dummy.scale);
      }
      this.tint.set(ghost.carrying ? 0xe4f08a : followed ? 0xfff1d0 : 0xffffff);
      this.antMesh.setColorAt(n, this.tint);
      n++;
    }
    this.outlineMesh.count = n;
    this.antMesh.count = n;
    if (this.followId === null) this.followedMesh.visible = false;
    this.outlineMesh.instanceMatrix.needsUpdate = true;
    this.antMesh.instanceMatrix.needsUpdate = true;
    if (this.antMesh.instanceColor) this.antMesh.instanceColor.needsUpdate = true;
  }

  private writePheromone(): void {
    const threshold = this.smell ? 0.8 : 1.6;
    const boost = this.smell ? 1.15 : 1;
    let n = 0;
    const count = Math.min(this.pheroIndex.length, this.pheroValue.length);
    const push = (
      px: number,
      py: number,
      pz: number,
      rx: number,
      ry: number,
      sx: number,
      sy: number,
      r: number,
      g: number,
      b: number,
    ): boolean => {
      if (n >= PHERO_MAX) return false;
      this.dummy.position.set(px, py, pz);
      this.dummy.rotation.set(rx, ry, 0);
      this.dummy.scale.set(sx, sy, 1);
      this.dummy.updateMatrix();
      this.pheroMesh.setMatrixAt(n, this.dummy.matrix);
      this.tint.setRGB(r, g, b);
      this.pheroMesh.setColorAt(n, this.tint);
      n += 1;
      return true;
    };
    for (let i = 0; i < count && n < PHERO_MAX; i++) {
      const value = this.pheroValue[i];
      if (value < threshold) continue;
      const index = this.pheroIndex[i];
      const x = index % WORLD_W;
      const y = Math.floor(index / WORLD_W) % WORLD_H;
      const z = index / (WORLD_W * WORLD_H);
      const cx = x + 0.5;
      const cz = Math.floor(z) + 0.5;
      const fade = Math.min(1, value / 36) ** 0.5;
      const width = (1.15 + 1.85 * fade) * boost;
      const r = (0.4 + 0.55 * fade) * boost;
      const g = (0.62 + 0.38 * fade) * boost;
      const b = 0.12 * fade;
      const onFloor = this.hasFloor(x, y, Math.floor(z));
      if (onFloor) {
        if (!push(cx, y + 0.34, cz, -Math.PI / 2, 0, width, width, r, g, b)) break;
      }
      if (y < SURFACE_Y) {
        const height = 0.55 + 0.7 * fade;
        const mid = y + 0.5;
        const ur = Math.min(1, r * 1.45);
        const ug = Math.min(1, g * 1.35);
        if (!push(cx, mid, cz, 0, 0, width * 0.8, height, ur, ug, b)) break;
        if (!push(cx, mid, cz, 0, Math.PI / 2, width * 0.8, height, ur, ug, b)) break;
      }
    }
    this.pheroMesh.count = n;
    this.pheroMesh.instanceMatrix.needsUpdate = true;
    if (this.pheroMesh.instanceColor) this.pheroMesh.instanceColor.needsUpdate = true;
  }

  private updateFollow(alpha: number): void {
    const ghost = this.followId === null ? undefined : this.ghosts.get(this.followId);
    if (!ghost) return;
    const pose = this.pose(ghost, alpha);
    const forward = new Vector3(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
    const underground = pose.y < SURFACE_Y - 0.2;
    const body = new Vector3(pose.x, pose.y + 0.28, pose.z);
    const back = underground ? 1.85 : 2.9;
    const up = underground ? 0.58 : 1.55;
    const desired = body.clone().addScaledVector(forward, -back).add(new Vector3(0, up, 0));
    const resolved = this.pullCameraClear(body, desired, underground ? 1.2 : 2.1, !underground);
    const gap = this.camera.position.distanceTo(resolved);
    if (gap > 1.2 || this.cameraBlocked(this.camera.position.clone().lerp(resolved, 0.35))) {
      this.camera.position.copy(resolved);
    } else {
      this.camera.position.lerp(resolved, 0.35);
    }
    const look = body.clone().addScaledVector(forward, underground ? 0.7 : 0.55).add(new Vector3(0, 0.16, 0));
    this.look.lerp(look, 0.28);
    this.camera.lookAt(this.look);
  }

  /** Last air point along anchor → target, kept off solid voxels. */
  private pullCameraClear(anchor: Vector3, desired: Vector3, minDist: number, allowLift: boolean): Vector3 {
    const march = (target: Vector3): Vector3 => {
      const delta = target.clone().sub(anchor);
      const len = delta.length();
      if (len < 1e-3) return anchor.clone();
      const dir = delta.multiplyScalar(1 / len);
      let best = anchor.clone().addScaledVector(dir, Math.min(0.4, len));
      const steps = Math.max(1, Math.ceil(len / 0.12));
      for (let i = 1; i <= steps; i++) {
        const dist = Math.min(len, (i / steps) * len);
        const point = anchor.clone().addScaledVector(dir, dist);
        if (this.cameraBlocked(point)) break;
        best.copy(point);
      }
      return best;
    };
    let best = march(desired);
    if (best.distanceTo(anchor) >= minDist || !allowLift) return best;
    for (let extra = 0.3; extra <= 2.1; extra += 0.3) {
      const lifted = desired.clone().add(new Vector3(0, extra, 0));
      const candidate = march(lifted);
      if (candidate.distanceTo(anchor) > best.distanceTo(anchor)) best = candidate;
      if (best.distanceTo(anchor) >= minDist) break;
    }
    return best;
  }

  private cameraBlocked(point: Vector3): boolean {
    if (point.y < 0.05) return true;
    const margin = 0.22;
    const offsets = [
      [0, 0, 0],
      [margin, 0, 0],
      [-margin, 0, 0],
      [0, margin * 0.5, 0],
      [0, -0.08, 0],
      [0, 0, margin],
      [0, 0, -margin],
    ];
    for (const [dx, dy, dz] of offsets) {
      if (this.isSolid(Math.floor(point.x + dx), Math.floor(point.y + dy), Math.floor(point.z + dz))) {
        return true;
      }
    }
    return false;
  }
}
