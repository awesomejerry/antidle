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
  DataTexture,
  DecrementWrapStencilOp,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  FrontSide,
  Group,
  IncrementWrapStencilOp,
  RingGeometry,
  ClampToEdgeWrapping,
  Fog,
  HemisphereLight,
  LinearFilter,
  RGBAFormat,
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
  SpotLight,
  Raycaster,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createFoodMorselGeometry, createQueenRig, createWorkerRig } from './antGeometry';
import { createQueenMaterial, createWorkerMaterial, type AntMaterial } from './antMaterial';
import { buildIsosurface } from './marchingCubes';
import { sectionVoidCells } from './sectionVoids';
import {
  cameraAimRay,
  cameraSphereBlocked,
  resolveDiggerCamera,
  type DiggerCameraResult,
} from './diggerCamera';
import type { AimRay } from '../sim/digger';
import { chooseQueenCell } from '../sim/queenTarget';
import type { QueenReject } from '../sim/simulation';
import {
  ANT_STRIDE,
  DIG_RADIUS,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
  farFoodCell,
  foodCell,
} from '../sim/constants';

const CHUNK = 8;
const PHERO_MAX = 14000;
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
  phase: number;
  emerged: boolean;
  roll: number;
  fromRoll: number;
  toRoll: number;
  pitch: number;
  fromPitch: number;
  toPitch: number;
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
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(240, 195, 106, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, size - 8, size - 8);
  ctx.strokeStyle = 'rgba(255, 231, 168, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(8, 8, size - 16, size - 16);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = LinearSRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Compress saturated nest scent so a busy entrance reads as trails, not a blob. */
function scentDisplay(value: number): number {
  const n = Math.max(0, value) / 20;
  return n / (1 + 1.15 * n);
}

function makeScentTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,0.42)');
  gradient.addColorStop(0.22, 'rgba(255,255,255,0.28)');
  gradient.addColorStop(0.48, 'rgba(255,255,255,0.14)');
  gradient.addColorStop(0.74, 'rgba(255,255,255,0.05)');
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
  private readonly antMat: AntMaterial;
  private readonly pheroMat: MeshBasicMaterial;
  private readonly pheroBandMat: MeshBasicMaterial;
  private readonly pheroBand: Mesh;
  private readonly pheroTexData: Uint8Array<ArrayBuffer>;
  private readonly pheroBlurData: Uint8Array<ArrayBuffer>;
  private readonly pheroTex: DataTexture;
  private readonly queenMat: AntMaterial;
  private readonly foodMat: MeshStandardMaterial;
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
  private shellMesh: Mesh | null = null;
  private readonly antMesh: InstancedMesh;
  private readonly foodMesh: InstancedMesh;
  private readonly pheroMesh: InstancedMesh;
  private readonly queen: Mesh;
  private readonly workerMouth: Vector3;
  private readonly mouthWorld = new Vector3();
  private readonly gaitPhase: InstancedBufferAttribute;
  private readonly gaitMove: InstancedBufferAttribute;
  private readonly queenLight: PointLight;
  private readonly headlamp: PointLight;
  private readonly headSpot: SpotLight;
  private readonly caveFill: PointLight;
  private ambient!: AmbientLight;
  private hemi!: HemisphereLight;
  private readonly brush: Mesh;
  private readonly queenBox: Mesh;
  private readonly queenEdge: LineSegments;
  private readonly queenMark: Mesh;
  private readonly voidMesh: InstancedMesh;
  private readonly digger: Group;
  private readonly diggerMats: MeshStandardMaterial[] = [];
  private readonly diggerShadow: Mesh;
  private readonly aimEdge: LineSegments;
  private pilot = false;
  private pilotFirst = false;
  private pilotMoving = false;
  private pilotClimbing = false;
  private pilotPose: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
  private lastCamera: DiggerCameraResult | null = null;
  private cameraReady = false;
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
  private queenPresent = false;
  private readonly debris: InstancedMesh;
  private readonly debrisLife = new Float32Array(48);
  private readonly debrisVel = new Float32Array(48 * 3);
  private debrisCursor = 0;
  private debrisClock = 0;
  private pheroIndex: Uint32Array<ArrayBufferLike> = new Uint32Array();
  private pheroValue: Float32Array<ArrayBufferLike> = new Float32Array();
  private pheroPainted: Float32Array<ArrayBufferLike> = new Float32Array();
  private pheroDirty = false;
  private readonly food = foodCell(WORLD_W, WORLD_D, SURFACE_Y);
  private readonly farFood = farFoodCell(WORLD_W, WORLD_D, SURFACE_Y);
  private readonly paintPreview: Mesh;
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
    this.antMat = createWorkerMaterial();
    this.antMat.clippingPlanes = this.clipPlanes;
    this.queenMat = createQueenMaterial();
    this.queenMat.clippingPlanes = this.clipPlanes;
    this.foodMat = new MeshStandardMaterial({
      color: 0xc4372e,
      roughness: 0.4,
      metalness: 0.04,
      emissive: 0x4a120e,
      emissiveIntensity: 0.28,
      clippingPlanes: this.clipPlanes,
    });
    this.pheroMat = new MeshBasicMaterial({
      map: makeScentTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
      side: DoubleSide,
      clippingPlanes: this.clipPlanes,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });
    this.pheroTexData = new Uint8Array(new ArrayBuffer(WORLD_W * WORLD_D * 4));
    this.pheroBlurData = new Uint8Array(new ArrayBuffer(WORLD_W * WORLD_D * 4));
    this.pheroTex = new DataTexture(this.pheroBlurData, WORLD_W, WORLD_D, RGBAFormat, UnsignedByteType);
    this.pheroTex.magFilter = LinearFilter;
    this.pheroTex.minFilter = LinearFilter;
    this.pheroTex.wrapS = ClampToEdgeWrapping;
    this.pheroTex.wrapT = ClampToEdgeWrapping;
    this.pheroTex.needsUpdate = true;
    this.pheroBandMat = new MeshBasicMaterial({
      map: this.pheroTex,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      clippingPlanes: this.clipPlanes,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
      toneMapped: false,
    });
    this.pheroBand = new Mesh(new PlaneGeometry(WORLD_W, WORLD_D), this.pheroBandMat);
    this.pheroBand.rotation.x = -Math.PI / 2;
    this.pheroBand.position.set(WORLD_W / 2, SURFACE_Y + 0.05, WORLD_D / 2);
    // PlaneGeometry UV y runs opposite world z after the X rotation.
    this.pheroTex.flipY = true;
    this.pheroBand.renderOrder = 3;
    this.pheroBand.frustumCulled = false;
    this.scene.add(this.pheroBand);

    this.addLights();
    this.addGround();
    this.addFood(this.food, 0xc4372e, 0xffe08a);
    this.addFood(this.farFood, 0x6a4ad4, 0xc9b6ff);
    this.paintPreview = new Mesh(
      new RingGeometry(0.55, 0.95, 32),
      new MeshBasicMaterial({
        color: 0xffe08a,
        side: DoubleSide,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        depthTest: false,
        clippingPlanes: this.clipPlanes,
      }),
    );
    this.paintPreview.rotation.x = -Math.PI / 2;
    this.paintPreview.visible = false;
    this.paintPreview.renderOrder = 5;
    this.scene.add(this.paintPreview);

    const worker = createWorkerRig();
    this.workerMouth = worker.mouth;
    this.gaitPhase = new InstancedBufferAttribute(new Float32Array(ANT_MAX), 1);
    this.gaitMove = new InstancedBufferAttribute(new Float32Array(ANT_MAX), 1);
    worker.geometry.setAttribute('instanceGait', this.gaitPhase);
    worker.geometry.setAttribute('instanceMove', this.gaitMove);
    this.antMesh = new InstancedMesh(worker.geometry, this.antMat, ANT_MAX);
    this.antMesh.count = 0;
    this.antMesh.castShadow = true;
    this.antMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(ANT_MAX * 3), 3);
    this.antMesh.frustumCulled = false;
    this.scene.add(this.antMesh);

    this.foodMesh = new InstancedMesh(createFoodMorselGeometry(), this.foodMat, ANT_MAX);
    this.foodMesh.count = 0;
    this.foodMesh.frustumCulled = false;
    this.scene.add(this.foodMesh);

    const splat = new CircleGeometry(0.72, 18);
    this.pheroMesh = new InstancedMesh(splat, this.pheroMat, PHERO_MAX);
    this.pheroMesh.count = 0;
    this.pheroMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(PHERO_MAX * 3), 3);
    this.pheroMesh.frustumCulled = false;
    this.pheroMesh.renderOrder = 2;
    this.scene.add(this.pheroMesh);

    const queenRig = createQueenRig();
    this.queen = new Mesh(queenRig.geometry, this.queenMat);
    this.queen.castShadow = true;
    this.queen.visible = false;
    this.scene.add(this.queen);
    this.queenLight = new PointLight(0xffc56a, 0, 7, 2);
    this.scene.add(this.queenLight);
    this.headlamp = new PointLight(0xffe2b0, 0, 11, 1.8);
    this.scene.add(this.headlamp);
    this.headSpot = new SpotLight(0xfff0cc, 0, 14, 0.62, 0.55, 1.7);
    this.headSpot.target.position.set(0, 0, 1);
    this.scene.add(this.headSpot);
    this.scene.add(this.headSpot.target);
    this.caveFill = new PointLight(0xc9844a, 0, 6, 1.8);
    this.scene.add(this.caveFill);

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
        opacity: 0.85,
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

    this.debris = new InstancedMesh(
      new BoxGeometry(0.08, 0.06, 0.07),
      new MeshBasicMaterial({ color: 0x6b4428, clippingPlanes: this.clipPlanes }),
      48,
    );
    this.debris.count = 0;
    this.debris.frustumCulled = false;
    this.scene.add(this.debris);

    this.digger = this.makeDigger();
    this.digger.visible = false;
    this.scene.add(this.digger);
    this.diggerShadow = new Mesh(
      new CircleGeometry(0.28, 18),
      new MeshBasicMaterial({
        color: 0x1a120c,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    this.diggerShadow.rotation.x = -Math.PI / 2;
    this.diggerShadow.visible = false;
    this.scene.add(this.diggerShadow);
    const aimGeo = new BoxGeometry(1.04, 1.04, 1.04);
    this.aimEdge = new LineSegments(
      new EdgesGeometry(aimGeo),
      new LineBasicMaterial({
        color: 0xffe7a0,
        depthTest: false,
        transparent: true,
        opacity: 0.98,
      }),
    );
    this.aimEdge.visible = false;
    this.aimEdge.renderOrder = 8;
    this.scene.add(this.aimEdge);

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
    this.antMesh.renderOrder = 6;
    this.foodMesh.renderOrder = 6;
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
    this.rebuildInnerShell();
    this.syncSectionVoids();
  }

  applyDig(cells: number[]): void {
    for (const index of cells) {
      if (index >= 0 && index < this.solid.length) this.solid[index] = 0;
    }
    this.rebuildCells(cells);
    this.rebuildInnerShell();
    this.syncSectionVoids();
    this.burstDebris(cells);
  }

  setQueen(cell: HoverCell | null): void {
    if (!cell) {
      this.queenPresent = false;
      this.queen.visible = false;
      this.queenLight.intensity = 0;
      return;
    }
    this.queenPresent = true;
    this.hideQueenPreview();
    const y = this.hasFloor(cell.x, cell.y, cell.z) ? cell.y + 0.04 : cell.y + 0.2;
    this.queenBaseY = y;
    this.queen.position.set(cell.x + 0.5, y, cell.z + 0.5);
    this.queen.visible = true;
    this.queenLight.position.set(cell.x + 0.5, y + 0.6, cell.z + 0.5);
    this.queenLight.intensity = 1.55;
  }

  setSnapshot(
    ants: Float32Array,
    pheroIndex: Uint32Array<ArrayBufferLike>,
    pheroValue: Float32Array<ArrayBufferLike>,
    now: number,
    pheroPainted: Float32Array<ArrayBufferLike> = new Float32Array(),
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
          phase: id * 1.618,
          emerged: ants[i + 7] > 0.5,
          roll: ants[i + 9] ?? 0,
          fromRoll: ants[i + 9] ?? 0,
          toRoll: ants[i + 9] ?? 0,
          pitch: ants[i + 10] ?? 0,
          fromPitch: ants[i + 10] ?? 0,
          toPitch: ants[i + 10] ?? 0,
        };
        this.ghosts.set(id, ghost);
      } else {
        const pose = this.pose(ghost, 1);
        const jump = Math.hypot(pose.x - x, pose.y - y, pose.z - z);
        ghost.fromX = jump > 2.5 ? x : pose.x;
        ghost.fromY = jump > 2.5 ? y : pose.y;
        ghost.fromZ = jump > 2.5 ? z : pose.z;
        ghost.fromYaw = jump > 2.5 ? yaw : pose.yaw;
        ghost.fromRoll = jump > 2.5 ? (ants[i + 9] ?? 0) : pose.roll;
        ghost.fromPitch = jump > 2.5 ? (ants[i + 10] ?? 0) : pose.pitch;
        ghost.toX = x;
        ghost.toY = y;
        ghost.toZ = z;
        ghost.toYaw = yaw;
        ghost.toRoll = ants[i + 9] ?? 0;
        ghost.roll = ghost.toRoll;
        ghost.toPitch = ants[i + 10] ?? 0;
        ghost.pitch = ghost.toPitch;
        ghost.carrying = ants[i + 5] > 0.5;
        ghost.reason = ants[i + 6];
        ghost.emerged = ants[i + 7] > 0.5;
        ghost.alive = true;
      }
    }
    for (const [id, ghost] of this.ghosts) {
      if (!ghost.alive) this.ghosts.delete(id);
    }
    this.pheroIndex = pheroIndex;
    this.pheroValue = pheroValue;
    this.pheroPainted = pheroPainted;
    this.pheroDirty = true;
  }

  setSmell(on: boolean): void {
    if (this.smell === on) return;
    this.smell = on;
    this.pheroMat.opacity = on ? 0.7 : 0.42;
    this.pheroBandMat.opacity = on ? 1 : 0.92;
    this.pheroDirty = true;
    this.soilMat.color.set(on ? 0xc8c0b8 : 0xffffff);
    this.antMat.emissive.set(on ? 0x6a3018 : 0x1c0c08);
    this.antMat.emissiveIntensity = on ? 0.42 : 0.12;
    this.antMat.antUniforms.uRim.value = on ? 0.72 : 0.36;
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
    climbing = false,
  ): void {
    this.pilotPose = pose;
    this.pilot = pilot;
    this.pilotFirst = firstPerson;
    this.pilotMoving = moving;
    this.pilotClimbing = climbing;
    if (pilot) this.controls.enabled = false;
  }

  leaveDigger(pose: { x: number; y: number; z: number } | null): void {
    this.pilot = false;
    this.pilotFirst = false;
    this.cameraReady = false;
    this.hideAim();
    this.hideQueenPreview();
    this.digger.visible = pose !== null;
    this.diggerShadow.visible = pose !== null;
    this.setDiggerFade(0);
    this.setCaveLight(null);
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
    _nx: number,
    _ny: number,
    _nz: number,
    blocked: boolean,
  ): void {
    if (!cell) {
      this.hideAim();
      return;
    }
    const edge = blocked ? 0xffb0a4 : 0xffe7a0;
    this.aimEdge.visible = true;
    this.aimEdge.position.set(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
    (this.aimEdge.material as LineBasicMaterial).color.set(edge);
  }

  cameraPose(): { x: number; y: number; z: number } {
    return { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };
  }

  /** Place the orbit camera for a playtest still. Harmless in normal play. */
  frameView(tx: number, ty: number, tz: number, cx: number, cy: number, cz: number): void {
    this.followId = null;
    this.controls.enabled = true;
    this.controls.target.set(tx, ty, tz);
    this.camera.position.set(cx, cy, cz);
    this.look.copy(this.controls.target);
    this.controls.update();
  }

  antNear(x: number, z: number): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    for (const ghost of this.ghosts.values()) {
      if (!ghost.emerged) continue;
      const d = Math.hypot(ghost.toX - x, ghost.toZ - z);
      if (d < bestD) {
        bestD = d;
        best = ghost.id;
      }
    }
    return best;
  }

  undergroundAntId(): number | null {
    let best: number | null = null;
    let bestY = Infinity;
    for (const ghost of this.ghosts.values()) {
      if (!ghost.emerged || ghost.toY >= SURFACE_Y - 1.2) continue;
      if (ghost.toY < bestY) {
        bestY = ghost.toY;
        best = ghost.id;
      }
    }
    return best;
  }

  firstAntId(): number | null {
    const first = this.ghosts.keys().next();
    return first.done ? null : first.value;
  }

  carryingAntId(): number | null {
    for (const ghost of this.ghosts.values()) {
      if (ghost.carrying && ghost.toY >= SURFACE_Y - 0.05) return ghost.id;
    }
    for (const ghost of this.ghosts.values()) {
      if (ghost.carrying) return ghost.id;
    }
    return null;
  }

  surfaceAntId(): number | null {
    let best: number | null = null;
    let bestScore = -Infinity;
    for (const ghost of this.ghosts.values()) {
      if (ghost.toY < SURFACE_Y - 0.05) continue;
      const dist = Math.hypot(ghost.toX - this.queen.position.x, ghost.toZ - this.queen.position.z);
      const score = ghost.toY * 4 + dist + (ghost.carrying ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = ghost.id;
      }
    }
    return best;
  }

  /** Camera ray through the middle of the digger view, after the camera is placed. */
  diggerAimRay(): AimRay | null {
    if (!this.pilot || !this.pilotPose) return null;
    this.updateDiggerCamera(this.pilotPose, this.pilotFirst);
    if (!this.lastCamera) return null;
    return cameraAimRay(this.lastCamera);
  }

  private hideAim(): void {
    this.aimEdge.visible = false;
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
      color: 0xe2a24a,
      roughness: 0.46,
      metalness: 0.06,
      emissive: 0x7a4310,
      emissiveIntensity: 0.28,
      transparent: true,
    });
    const shell = new MeshStandardMaterial({
      color: 0x3a2418,
      roughness: 0.62,
      metalness: 0.04,
      emissive: 0x1a0c08,
      emissiveIntensity: 0.2,
      transparent: true,
    });
    const dark = new MeshStandardMaterial({
      color: 0x241c16,
      roughness: 0.74,
      transparent: true,
    });
    const visor = new MeshStandardMaterial({
      color: 0x1a3e58,
      roughness: 0.18,
      metalness: 0.35,
      emissive: 0x2aa0d0,
      emissiveIntensity: 1.1,
      transparent: true,
    });
    this.diggerMats.push(suit, shell, dark, visor);
    const group = new Group();
    const abdomen = new Mesh(new SphereGeometry(0.16, 10, 8), shell);
    abdomen.scale.set(0.95, 0.78, 1.25);
    abdomen.position.set(0, 0.28, -0.2);
    const thorax = new Mesh(new SphereGeometry(0.13, 10, 8), suit);
    thorax.scale.set(1, 0.82, 1.05);
    thorax.position.set(0, 0.3, 0.02);
    const head = new Mesh(new SphereGeometry(0.12, 10, 8), suit);
    head.position.set(0, 0.4, 0.2);
    const glass = new Mesh(new BoxGeometry(0.16, 0.07, 0.05), visor);
    glass.position.set(0, 0.42, 0.3);
    const helm = new Mesh(new SphereGeometry(0.13, 10, 8), suit);
    helm.scale.set(1.05, 0.55, 1.05);
    helm.position.set(0, 0.5, 0.18);
    const pack = new Mesh(new BoxGeometry(0.16, 0.18, 0.1), dark);
    pack.position.set(0, 0.36, -0.08);
    const lamp = new Mesh(
      new SphereGeometry(0.035, 8, 6),
      new MeshStandardMaterial({
        color: 0xfff1c4,
        emissive: 0xffd27a,
        emissiveIntensity: 1.4,
        transparent: true,
      }),
    );
    lamp.position.set(0, 0.52, 0.28);
    this.diggerMats.push(lamp.material as MeshStandardMaterial);
    group.add(abdomen, thorax, head, glass, helm, pack, lamp);
    group.scale.setScalar(1.42);
    const legs: Array<[number, number]> = [
      [-1, -0.1],
      [1, -0.1],
      [-1, 0.02],
      [1, 0.02],
      [-1, 0.14],
      [1, 0.14],
    ];
    for (const [side, z] of legs) {
      const leg = new Mesh(new BoxGeometry(0.2, 0.035, 0.04), dark);
      leg.position.set(side * 0.16, 0.1, z);
      leg.rotation.z = side * 0.5;
      group.add(leg);
    }
    for (const side of [-1, 1]) {
      const antenna = new Mesh(new BoxGeometry(0.02, 0.02, 0.18), dark);
      antenna.position.set(side * 0.05, 0.5, 0.32);
      antenna.rotation.y = side * 0.45;
      antenna.rotation.x = 0.55;
      group.add(antenna);
    }
    return group;
  }

  private voxelWorld() {
    return { w: WORLD_W, h: WORLD_H, d: WORLD_D, solid: this.solid };
  }

  private updateDiggerCamera(
    pose: { x: number; y: number; z: number; yaw: number; pitch: number },
    firstPerson: boolean,
  ): void {
    const resolved = resolveDiggerCamera(pose, firstPerson, this.voxelWorld(), this.pilotClimbing);
    this.lastCamera = resolved;
    this.camera.near = resolved.near;
    this.camera.fov = resolved.fov;
    this.camera.updateProjectionMatrix();
    const target = new Vector3(resolved.x, resolved.y, resolved.z);
    const jump = this.camera.position.distanceTo(target);
    if (!this.cameraReady || firstPerson || jump > 0.85) {
      this.camera.position.copy(target);
      this.cameraReady = true;
    } else {
      const mid = this.camera.position.clone().lerp(target, 0.42);
      if (cameraSphereBlocked(this.voxelWorld(), mid.x, mid.y, mid.z, 0.1)) {
        this.camera.position.copy(target);
      } else {
        this.camera.position.copy(mid);
      }
    }
    if (cameraSphereBlocked(this.voxelWorld(), this.camera.position.x, this.camera.position.y, this.camera.position.z, 0.08)) {
      this.camera.position.copy(target);
    }
    const camCellSolid = this.isSolid(
      Math.floor(this.camera.position.x),
      Math.floor(this.camera.position.y),
      Math.floor(this.camera.position.z),
    );
    if (
      camCellSolid ||
      cameraSphereBlocked(this.voxelWorld(), this.camera.position.x, this.camera.position.y, this.camera.position.z, 0.08)
    ) {
      const cx = Math.floor(pose.x) + 0.5;
      const cz = Math.floor(pose.z) + 0.5;
      let cy = pose.y + 0.72;
      while (cy > pose.y + 0.4 && this.isSolid(Math.floor(cx), Math.floor(cy), Math.floor(cz))) cy -= 0.15;
      this.camera.position.set(cx, cy, cz);
    }
    this.camera.lookAt(resolved.lookX, resolved.lookY, resolved.lookZ);
    this.setDiggerFade(firstPerson ? 1 : resolved.fade);
    this.setCaveLight(pose);
  }

  private setDiggerFade(fade: number): void {
    const opacity = 1 - Math.min(1, Math.max(0, fade));
    for (const material of this.diggerMats) {
      material.opacity = opacity;
      material.depthWrite = opacity > 0.85;
    }
    this.digger.visible = opacity > 0.04 && !(this.pilot && this.pilotFirst);
    const shadow = this.diggerShadow.material as MeshBasicMaterial;
    shadow.opacity = 0.38 * opacity;
  }

  private setCaveLight(
    pose: { x: number; y: number; z: number; yaw: number; pitch: number } | null,
  ): void {
    if (!pose || (!this.pilot && this.followId === null)) {
      this.headlamp.intensity = 0;
      this.headSpot.intensity = 0;
      this.caveFill.intensity = 0;
      this.ambient.intensity = 0.48;
      this.hemi.intensity = 0.72;
      if (this.scene.fog instanceof Fog) {
        this.scene.fog.color.set(0xb7d6ee);
        this.scene.fog.near = 55;
        this.scene.fog.far = 120;
      }
      this.scene.background = new Color(0xb7d6ee);
      this.renderer.toneMappingExposure = 1.05;
      return;
    }
    const underground = Math.min(1, Math.max(0, (SURFACE_Y - 0.15 - pose.y) / 1.4));
    const lookingDown = pose.pitch < -0.85;
    this.ambient.intensity = lookingDown ? 0.2 : 0.34 - underground * 0.08;
    this.hemi.intensity = lookingDown ? 0.22 : 0.42 - underground * 0.12;
    this.headlamp.intensity = lookingDown ? 0.22 + underground * 0.15 : 1.15 + underground * 2.0;
    this.headSpot.intensity = lookingDown ? 3.4 + underground * 6.2 : 0.8 + underground * 2.4;
    this.headSpot.angle = lookingDown ? 0.46 : 0.62;
    this.headSpot.penumbra = lookingDown ? 0.34 : 0.55;
    this.headSpot.decay = lookingDown ? 0.95 : 1.7;
    this.headSpot.distance = lookingDown ? 12 : 14;
    this.caveFill.intensity = lookingDown ? 1.55 + underground * 1.2 : 0.22 + underground * 0.45;
    this.caveFill.distance = lookingDown ? 6.2 : 6;
    this.renderer.toneMappingExposure = lookingDown ? 1.16 : 1.02 - underground * 0.06;
    const lookX = Math.sin(pose.yaw) * Math.cos(pose.pitch);
    const lookY = Math.sin(pose.pitch);
    const lookZ = Math.cos(pose.yaw) * Math.cos(pose.pitch);
    this.headlamp.position.set(pose.x + lookX * 0.18, pose.y + 0.52, pose.z + lookZ * 0.18);
    this.headSpot.position.set(pose.x + lookX * 0.06, pose.y + (lookingDown ? 0.48 : 0.54), pose.z + lookZ * 0.06);
    this.headSpot.target.position.set(
      pose.x + lookX * (lookingDown ? 0.15 : 4),
      lookingDown ? pose.y - 3.4 : pose.y + 0.54 + lookY * 4,
      pose.z + lookZ * (lookingDown ? 0.15 : 4),
    );
    this.headSpot.target.updateMatrixWorld();
    this.caveFill.position.set(pose.x, lookingDown ? pose.y - 2.4 : pose.y + 0.35, pose.z);
    if (this.scene.fog instanceof Fog) {
      this.scene.fog.color.set(underground > 0.4 ? 0x2a1c14 : 0xb7d6ee);
      this.scene.fog.near = underground > 0.4 ? 11 : 55;
      this.scene.fog.far = underground > 0.4 ? 32 : 120;
      this.scene.background = new Color(underground > 0.4 ? 0x2a1c14 : 0xb7d6ee);
    }
  }

  follow(id: number | null): void {
    this.followId = id;
    this.camera.near = id === null ? 0.08 : 0.04;
    this.camera.fov = id === null ? 42 : 50;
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
    let bestD = 32 * 32;
    for (const ghost of this.ghosts.values()) {
      const pose = this.pose(ghost, alpha);
      this.projected.set(pose.x, pose.y + 0.08, pose.z).project(this.camera);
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
    const seconds = now * 0.001;
    this.antMat.antUniforms.uTime.value = seconds;
    this.queenMat.antUniforms.uTime.value = seconds;
    this.writeAnts(now, alpha);
    if (this.queen.visible || this.queenPresent) {
      const close =
        this.pilot &&
        this.pilotFirst &&
        this.camera.position.distanceTo(this.queen.position) < 1.15;
      this.queen.visible = this.queenPresent && !close;
      if (this.queen.visible) {
        this.queen.rotation.y = Math.sin(now * 0.00035) * 0.22;
        this.queen.rotation.z = Math.sin(now * 0.0016) * 0.03;
        this.queen.position.y = this.queenBaseY + Math.sin(now * 0.0024) * 0.01;
      }
    }
    this.stepDebris(now);
    if (this.pilotPose) {
      const bob = this.pilot && this.pilotMoving ? Math.sin(now * 0.014) * 0.025 : 0;
      this.digger.position.set(this.pilotPose.x, this.pilotPose.y + bob, this.pilotPose.z);
      this.digger.rotation.y = this.pilotPose.yaw;
      this.diggerShadow.position.set(this.pilotPose.x, this.pilotPose.y + 0.02, this.pilotPose.z);
      this.diggerShadow.visible = this.digger.visible;
    }
    if (this.pilot && this.pilotPose) this.updateDiggerCamera(this.pilotPose, this.pilotFirst);
    else if (this.followId !== null) {
      this.digger.visible = false;
      this.diggerShadow.visible = false;
      const ghost = this.ghosts.get(this.followId);
      if (ghost && ghost.toY < SURFACE_Y - 0.2) {
        this.setCaveLight({ x: ghost.toX, y: ghost.toY, z: ghost.toZ, yaw: ghost.toYaw, pitch: 0 });
      } else {
        this.setCaveLight(null);
      }
      this.updateFollow(alpha);
    } else {
      this.digger.visible = false;
      this.diggerShadow.visible = false;
      this.setCaveLight(null);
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
    this.ambient = new AmbientLight(0xfff6ea, 0.48);
    this.hemi = new HemisphereLight(0xd5ebff, 0x6a4e34, 0.72);
    this.scene.add(this.ambient);
    this.scene.add(this.hemi);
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

  private addFood(
    cell: { x: number; y: number; z: number },
    berryColor: number,
    ringColor: number,
  ): void {
    const groupOrigin = new Vector3(cell.x + 0.5, SURFACE_Y, cell.z + 0.5);
    const berryMat = new MeshStandardMaterial({
      color: berryColor,
      roughness: 0.42,
      emissive: berryColor,
      emissiveIntensity: 0.28,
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
        color: ringColor,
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
    this.scene.add(berry, berry2, leaf, pole, ring);
    if (berryColor === 0xc4372e) {
      const light = new PointLight(0xffb060, 1.35, 10, 2);
      light.position.copy(groupOrigin).add(new Vector3(0, 0.8, 0));
      this.scene.add(light);
    }
  }

  private touchClipping(): void {
    const debrisMat = this.debris.material;
    const materials: Material[] = [this.soilMat, this.antMat, this.queenMat, this.foodMat, this.pheroMat, this.pheroBandMat];
    if (!Array.isArray(debrisMat)) debrisMat.needsUpdate = true;
    const previewMat = this.paintPreview.material;
    if (!Array.isArray(previewMat)) previewMat.needsUpdate = true;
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

  /** Dark faces on the inside of dug cells, so a one-cell cavity stays closed. */
  private rebuildInnerShell(): void {
    const positions: number[] = [];
    const pushQuad = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
    ): void => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    };
    for (let z = 0; z < WORLD_D; z++) {
      for (let y = 1; y < SURFACE_Y; y++) {
        for (let x = 0; x < WORLD_W; x++) {
          if (this.isSolid(x, y, z)) continue;
          // Overlap neighboring faces so the cavity corners stay closed.
          const x0 = x - 0.02;
          const x1 = x + 1.02;
          const y0 = y - 0.02;
          const y1 = y + 1.02;
          const z0 = z - 0.02;
          const z1 = z + 1.02;
          if (this.isSolid(x - 1, y, z) || x === 0) pushQuad(x, y0, z0, x, y1, z0, x, y1, z1, x, y0, z1);
          if (this.isSolid(x + 1, y, z) || x === WORLD_W - 1) pushQuad(x + 1, y0, z1, x + 1, y1, z1, x + 1, y1, z0, x + 1, y0, z0);
          if (this.isSolid(x, y - 1, z)) pushQuad(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0);
          if (this.isSolid(x, y + 1, z)) pushQuad(x0, y + 1, z0, x1, y + 1, z0, x1, y + 1, z1, x0, y + 1, z1);
          if (this.isSolid(x, y, z - 1) || z === 0) pushQuad(x1, y0, z, x1, y1, z, x0, y1, z, x0, y0, z);
          if (this.isSolid(x, y, z + 1) || z === WORLD_D - 1) pushQuad(x0, y0, z + 1, x0, y1, z + 1, x1, y1, z + 1, x1, y0, z + 1);
        }
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
    geometry.computeVertexNormals();
    if (!this.shellMesh) {
      this.shellMesh = new Mesh(
        geometry,
        new MeshStandardMaterial({
          color: 0x3a2418,
          roughness: 1,
          metalness: 0,
          side: DoubleSide,
          clippingPlanes: this.clipPlanes,
        }),
      );
      this.shellMesh.renderOrder = 1;
      this.scene.add(this.shellMesh);
    } else {
      this.shellMesh.geometry.dispose();
      this.shellMesh.geometry = geometry;
    }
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

  private pose(ghost: Ghost, alpha: number): { x: number; y: number; z: number; yaw: number; roll: number; pitch: number } {
    return {
      x: lerp(ghost.fromX, ghost.toX, alpha),
      y: lerp(ghost.fromY, ghost.toY, alpha),
      z: lerp(ghost.fromZ, ghost.toZ, alpha),
      yaw: lerpAngle(ghost.fromYaw, ghost.toYaw, alpha),
      roll: lerp(ghost.fromRoll, ghost.toRoll, alpha),
      pitch: lerp(ghost.fromPitch, ghost.toPitch, alpha),
    };
  }

  private viewScale(x: number, y: number, z: number): number {
    if (y < SURFACE_Y) return 1;
    if (this.followId !== null) return 1.32;
    const dist = Math.hypot(this.camera.position.x - x, this.camera.position.y - y, this.camera.position.z - z);
    if (this.pilot) {
      if (dist < 5.5) return 1;
      return Math.min(1.38, 1 + (dist - 5.5) * 0.035);
    }
    return Math.min(2.05, Math.max(1.28, 1.12 + dist * 0.018));
  }

  private writeAnts(_now: number, alpha: number): void {
    let n = 0;
    let foodN = 0;
    const gaitPhase = this.gaitPhase.array as Float32Array;
    const gaitMove = this.gaitMove.array as Float32Array;
    for (const ghost of this.ghosts.values()) {
      if (n >= ANT_MAX) break;
      if (!ghost.emerged) continue;
      const pose = this.pose(ghost, alpha);
      const followed = ghost.id === this.followId;
      const camDist = Math.hypot(
        this.camera.position.x - pose.x,
        this.camera.position.y - pose.y,
        this.camera.position.z - pose.z,
      );
      // Near the lens, workers hide so the nest view stays readable.
      if (!followed && camDist < (this.followId !== null ? 1.7 : 0.95)) continue;
      const travel = Math.hypot(ghost.toX - ghost.fromX, ghost.toY - ghost.fromY, ghost.toZ - ghost.fromZ);
      const moving = Math.min(1, travel / 0.07);
      const scale = this.viewScale(pose.x, pose.y, pose.z) * (followed ? 1.06 : 1) * (ghost.carrying ? 1.03 : 1);
      this.dummy.position.set(pose.x, pose.y, pose.z);
      this.dummy.rotation.set(pose.pitch, pose.yaw, 0);
      this.dummy.rotateZ(pose.roll);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.antMesh.setMatrixAt(n, this.dummy.matrix);
      gaitPhase[n] = ghost.phase;
      gaitMove[n] = moving;
      this.tint.set(followed ? 0xffe2c4 : 0xffffff);
      this.antMesh.setColorAt(n, this.tint);
      if (ghost.carrying && foodN < ANT_MAX) {
        this.mouthWorld.copy(this.workerMouth).multiplyScalar(scale);
        this.mouthWorld.applyAxisAngle(this.dummy.up, pose.yaw);
        this.dummy.position.set(pose.x + this.mouthWorld.x, pose.y + this.mouthWorld.y, pose.z + this.mouthWorld.z);
        this.dummy.rotation.set(pose.pitch, pose.yaw, 0);
        this.dummy.rotateZ(pose.roll);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        this.foodMesh.setMatrixAt(foodN, this.dummy.matrix);
        foodN++;
      }
      n++;
    }
    this.antMesh.count = n;
    this.foodMesh.count = foodN;
    this.antMesh.instanceMatrix.needsUpdate = true;
    this.foodMesh.instanceMatrix.needsUpdate = true;
    this.gaitPhase.needsUpdate = true;
    this.gaitMove.needsUpdate = true;
    if (this.antMesh.instanceColor) this.antMesh.instanceColor.needsUpdate = true;
  }

  setPaintPreview(cell: { x: number; y: number; z: number } | null): void {
    if (!cell) {
      this.paintPreview.visible = false;
      return;
    }
    this.paintPreview.position.set(cell.x + 0.5, cell.y + 0.16, cell.z + 0.5);
    this.paintPreview.visible = true;
  }

  /** Walkable floor under the cursor, including a shaft mouth and tunnel floors. */
  paintCell(clientX: number, clientY: number): { x: number; y: number; z: number } | null {
    const hit = this.raycast(clientX, clientY);
    if (!hit) return null;
    const x = Math.floor(hit.point.x);
    const z = Math.floor(hit.point.z);
    if (x < 0 || z < 0 || x >= WORLD_W || z >= WORLD_D) return null;
    const prefer = Math.min(SURFACE_Y, Math.max(1, Math.floor(hit.point.y + 0.08)));
    const candidates = [prefer, prefer + 1, prefer - 1, SURFACE_Y];
    for (const y of candidates) {
      if (y < 1 || y > SURFACE_Y) continue;
      if (this.isSolid(x, y, z)) continue;
      if (y < SURFACE_Y && !this.hasFloor(x, y, z)) continue;
      if (this.clipPlanes.length > 0) {
        const point = new Vector3(x + 0.5, y + 0.2, z + 0.5);
        if (this.plane.distanceToPoint(point) < -0.02) continue;
      }
      return { x, y, z };
    }
    return null;
  }

  /** Soften the 32×32 scent grid so a one-cell trail reads as a band, not cell scallops. */
  private blurPheromoneTexture(): void {
    const src = this.pheroTexData;
    const dst = this.pheroBlurData;
    for (let z = 0; z < WORLD_D; z++) {
      for (let x = 0; x < WORLD_W; x++) {
        let ant = 0;
        let painted = 0;
        let weight = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= WORLD_W || nz >= WORLD_D) continue;
            const w = dx === 0 && dz === 0 ? 8 : dx === 0 || dz === 0 ? 1 : 0;
            const o = (nx + nz * WORLD_W) * 4;
            ant += src[o] * w;
            painted += src[o + 1] * w;
            weight += w;
          }
        }
        const o = (x + z * WORLD_W) * 4;
        const antN = ant / weight / 255;
        const paintN = painted / weight / 255;
        const total = antN + paintN;
        const mixPaint = total <= 0.001 ? 0 : paintN / total;
        const hueMix = mixPaint < 0.18 ? 0 : mixPaint > 0.62 ? 1 : (mixPaint - 0.18) / 0.44;
        const glow = Math.min(0.68, total * (this.smell ? 1.15 : 0.92));
        const floor = this.smell ? 0.08 : 0.12;
        const alpha = total < floor ? 0 : Math.min(1, (total - floor) / 0.22) * (this.smell ? 0.8 : 0.7);
        dst[o] = Math.round((0.28 + (1.0 - 0.28) * hueMix) * glow * 255);
        dst[o + 1] = Math.round((0.95 + (0.52 - 0.95) * hueMix) * glow * 255);
        dst[o + 2] = Math.round((0.32 + (0.08 - 0.32) * hueMix) * glow * 255);
        dst[o + 3] = Math.round(alpha * 255);
      }
    }
  }

  private writePheromone(): void {
    const threshold = this.smell ? 0.45 : 1.0;
    const boost = this.smell ? 1.12 : 1;
    let n = 0;
    const count = Math.min(this.pheroIndex.length, this.pheroValue.length);
    this.pheroTexData.fill(0);
    const field = new Map<number, { value: number; painted: number }>();
    for (let i = 0; i < count; i++) {
      const value = this.pheroValue[i];
      if (value < threshold) continue;
      const painted = i < this.pheroPainted.length ? this.pheroPainted[i] : 0;
      // Low concentrations stay invisible so a trail reads as a band, not a field.
      if (value < 7 && painted < 7) continue;
      field.set(this.pheroIndex[i], { value, painted });
      const index = this.pheroIndex[i];
      const x = index % WORLD_W;
      const y = Math.floor(index / WORLD_W) % WORLD_H;
      const z = Math.floor(index / (WORLD_W * WORLD_H));
      if (y !== SURFACE_Y) continue;
      // The shaft mouth has no floor. Painting scent there reads as a square patch.
      if (!this.hasFloor(x, y, z)) continue;
      const ant = Math.max(0, value - painted);
      const o = (x + z * WORLD_W) * 4;
      this.pheroTexData[o] = Math.min(255, Math.round(scentDisplay(ant) * 255));
      this.pheroTexData[o + 1] = Math.min(255, Math.round(scentDisplay(painted) * 255));
      this.pheroTexData[o + 3] = 255;
    }
    this.blurPheromoneTexture();
    this.pheroTex.needsUpdate = true;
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
    const shade = (value: number, painted: number): { r: number; g: number; b: number; width: number } => {
      const fade = scentDisplay(value);
      const mix = Math.min(1, painted / Math.max(0.001, value));
      const paintHue = mix > 0.35;
      const r = Math.min(0.7, (paintHue ? 0.62 : 0.16) * fade * boost);
      const g = Math.min(0.62, (paintHue ? 0.28 : 0.58) * fade * boost);
      const b = Math.min(0.16, (paintHue ? 0.05 : 0.12) * fade);
      const width = (1.35 + 0.45 * fade) * boost;
      return { r, g, b, width };
    };
    const drawFloor = (
      x: number,
      y: number,
      z: number,
      px: number,
      pz: number,
      value: number,
      painted: number,
      scale: number,
    ): boolean => {
      const tone = shade(value, painted);
      const onFloor = this.hasFloor(x, y, z) || y === SURFACE_Y;
      if (onFloor) {
        if (!push(px, y + (this.smell ? 0.18 : 0.32), pz, -Math.PI / 2, 0, tone.width * scale, tone.width * scale, tone.r, tone.g, tone.b)) {
          return false;
        }
      }
      if (y < SURFACE_Y) {
        const height = 0.62 + 0.55 * Math.min(1, value / 56);
        if (!push(px, y + 0.5, pz, 0, 0, tone.width * 0.72 * scale, height, tone.r, tone.g, tone.b)) return false;
        if (!push(px, y + 0.5, pz, 0, Math.PI / 2, tone.width * 0.72 * scale, height, tone.r, tone.g, tone.b)) {
          return false;
        }
      }
      return true;
    };
    for (const [index, cell] of field) {
      const x = index % WORLD_W;
      const y = Math.floor(index / WORLD_W) % WORLD_H;
      const z = Math.floor(index / (WORLD_W * WORLD_H));
      // Surface scent is the filtered band. Underground still uses soft round marks.
      if (y === SURFACE_Y) continue;
      if (!drawFloor(x, y, z, x + 0.5, z + 0.5, cell.value, cell.painted, 1)) break;
      const east = field.get(index + 1);
      if (east && x + 1 < WORLD_W && y < SURFACE_Y) {
        const value = (cell.value + east.value) * 0.5;
        const painted = (cell.painted + east.painted) * 0.5;
        if (!drawFloor(x, y, z, x + 1, z + 0.5, value, painted, 0.92)) break;
      }
      const south = field.get(index + WORLD_W * WORLD_H);
      if (south && z + 1 < WORLD_D && y < SURFACE_Y) {
        const value = (cell.value + south.value) * 0.5;
        const painted = (cell.painted + south.painted) * 0.5;
        if (!drawFloor(x, y, z, x + 0.5, z + 1, value, painted, 0.92)) break;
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
    const body = new Vector3(pose.x, pose.y + 0.14, pose.z);
    // Close enough that the worker reads, high enough that the trail around it stays in frame.
    const back = underground ? 1.25 : 2.15;
    const up = underground ? 0.52 : 1.32;
    const desired = body.clone().addScaledVector(forward, -back).add(new Vector3(0, up, 0));
    const resolved = this.pullCameraClear(body, desired, underground ? 0.8 : 1.45, !underground);
    const tooClose = resolved.distanceTo(body) < (underground ? 0.85 : 1.7);
    if (
      tooClose ||
      resolved.distanceTo(body) > 3.4 ||
      this.cameraBlocked(resolved) ||
      cameraSphereBlocked(this.voxelWorld(), resolved.x, resolved.y, resolved.z, 0.12)
    ) {
      const lifted = body
        .clone()
        .addScaledVector(forward, underground ? -0.7 : -1.35)
        .add(new Vector3(0, underground ? 0.85 : 1.85, 0));
      resolved.copy(this.pullCameraClear(body, lifted, underground ? 0.7 : 1.5, !underground));
    }
    if (this.cameraBlocked(resolved) || resolved.distanceTo(body) < (underground ? 0.7 : 1.55)) {
      resolved.copy(body).addScaledVector(forward, underground ? -0.55 : -1.2).add(new Vector3(0, underground ? 0.28 : 1.7, 0));
    }
    if (underground) {
      // A one-cell tunnel roof is less than a cell above the worker. Lifting the
      // lens through that roof is what showed the surface.
      const ceiling = Math.floor(pose.y) + 0.86;
      if (resolved.y > ceiling) resolved.y = ceiling;
      if (resolved.y < Math.floor(pose.y) + 0.12) resolved.y = Math.floor(pose.y) + 0.12;
      if (this.cameraBlocked(resolved) || cameraSphereBlocked(this.voxelWorld(), resolved.x, resolved.y, resolved.z, 0.08)) {
        const backX = pose.x - Math.sin(pose.yaw) * 0.35;
        const backZ = pose.z - Math.cos(pose.yaw) * 0.35;
        resolved.set(backX, Math.floor(pose.y) + 0.42, backZ);
        if (this.cameraBlocked(resolved)) resolved.set(pose.x, Math.floor(pose.y) + 0.42, pose.z);
      }
    }
    if (!underground && resolved.y < SURFACE_Y + 0.7) resolved.y = SURFACE_Y + 0.7;
    // Lock onto the worker every frame so the lens cannot lag onto empty ground.
    this.camera.position.copy(resolved);
    this.look.copy(body).addScaledVector(forward, 0.28);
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

  private burstDebris(cells: number[]): void {
    for (const index of cells) {
      const x = (index % WORLD_W) + 0.5;
      const y = Math.floor(index / WORLD_W) % WORLD_H + 0.5;
      const z = Math.floor(index / (WORLD_W * WORLD_H)) + 0.5;
      const floorY = this.hasFloor(Math.floor(x), Math.floor(y), Math.floor(z))
        ? Math.floor(y) + 0.04
        : y - 0.2;
      for (let k = 0; k < 4; k++) {
        const i = this.debrisCursor % 48;
        this.debrisCursor += 1;
        this.debrisLife[i] = 0.45;
        this.debrisVel[i * 3] = 0;
        this.debrisVel[i * 3 + 1] = 0;
        this.debrisVel[i * 3 + 2] = 0;
        this.dummy.position.set(x + (k - 1.5) * 0.08, floorY, z + ((k % 2) - 0.5) * 0.08);
        this.dummy.rotation.set(0.2 * k, 0.4 * i, 0.1);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.debris.setMatrixAt(i, this.dummy.matrix);
      }
    }
    this.debris.count = 48;
    this.debris.instanceMatrix.needsUpdate = true;
  }

  private stepDebris(now: number): void {
    const dt = this.debrisClock === 0 ? 0.016 : Math.min(0.05, (now - this.debrisClock) / 1000);
    this.debrisClock = now;
    let live = 0;
    for (let i = 0; i < 48; i++) {
      if (this.debrisLife[i] <= 0) {
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.debris.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      this.debrisLife[i] -= dt;
      this.debris.getMatrixAt(i, this.dummy.matrix);
      this.dummy.position.setFromMatrixPosition(this.dummy.matrix);
      this.dummy.scale.setScalar(Math.max(0.05, this.debrisLife[i] * 1.6));
      this.dummy.updateMatrix();
      this.debris.setMatrixAt(i, this.dummy.matrix);
      live += 1;
    }
    this.debris.visible = live > 0;
    this.debris.instanceMatrix.needsUpdate = true;
  }
}
