import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  AlwaysStencilFunc,
  AmbientLight,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DecrementWrapStencilOp,
  DirectionalLight,
  DoubleSide,
  FrontSide,
  Group,
  IncrementWrapStencilOp,
  RingGeometry,
  Fog,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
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

export interface RayHit {
  point: Vector3;
  normal: Vector3;
}

export interface HoverCell {
  x: number;
  y: number;
  z: number;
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

export class WorldView {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly soilMat: MeshStandardMaterial;
  private readonly antMat: MeshStandardMaterial;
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
  private readonly soilMeshes: Mesh[] = [];
  private readonly antMesh: InstancedMesh;
  private readonly pheroMesh: InstancedMesh;
  private readonly queen: Mesh;
  private readonly queenLight: PointLight;
  private readonly brush: Mesh;
  private readonly queenBox: Mesh;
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
      color: 0x4a3428,
      roughness: 0.55,
      metalness: 0.04,
      emissive: 0x1a100c,
      emissiveIntensity: 0.35,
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
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
      clippingPlanes: this.clipPlanes,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.addLights();
    this.addGround();
    this.addFood();

    const antGeo = createAntGeometry();
    this.antMesh = new InstancedMesh(antGeo, this.antMat, ANT_MAX);
    this.antMesh.count = 0;
    this.antMesh.castShadow = true;
    this.antMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(ANT_MAX * 3), 3);
    this.antMesh.frustumCulled = false;
    this.scene.add(this.antMesh);

    const disc = new CircleGeometry(0.72, 8);
    disc.rotateX(-Math.PI / 2);
    this.pheroMesh = new InstancedMesh(disc, this.pheroMat, PHERO_MAX);
    this.pheroMesh.count = 0;
    this.pheroMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(PHERO_MAX * 3), 3);
    this.pheroMesh.frustumCulled = false;
    this.pheroMesh.renderOrder = 2;
    this.scene.add(this.pheroMesh);

    this.queen = new Mesh(antGeo, this.queenMat);
    this.queen.scale.setScalar(1.7);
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

    this.queenBox = new Mesh(
      new BoxGeometry(0.92, 0.92, 0.92),
      new MeshBasicMaterial({
        color: 0x9be27a,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        clippingPlanes: this.clipPlanes,
      }),
    );
    this.queenBox.visible = false;
    this.scene.add(this.queenBox);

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
        color: 0x8d5e3c,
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
    this.antMesh.renderOrder = 4;
    this.pheroMesh.renderOrder = 5;
    this.queen.renderOrder = 4;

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
  }

  applyDig(cells: number[]): void {
    for (const index of cells) {
      if (index >= 0 && index < this.solid.length) this.solid[index] = 0;
    }
    this.rebuildCells(cells);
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
    this.soilMat.color.set(on ? 0x8a8178 : 0xffffff);
    this.antMat.emissive.set(on ? 0x3a2a22 : 0x1a100c);
    this.antMat.emissiveIntensity = on ? 0.55 : 0.35;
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
      const normal = axis === 'x' ? new Vector3(-1, 0, 0) : axis === 'y' ? new Vector3(0, -1, 0) : new Vector3(0, 0, -1);
      const point = new Vector3(axis === 'x' ? cut : 0, axis === 'y' ? cut : 0, axis === 'z' ? cut : 0);
      this.plane.setFromNormalAndCoplanarPoint(normal, point);
      this.orientCap();
    }
    this.clipOn = enabled;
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

  follow(id: number | null): void {
    this.followId = id;
    this.controls.enabled = id === null;
    if (id === null) {
      this.controls.target.copy(this.look);
      this.controls.update();
    }
  }

  setHover(mode: 'dig' | 'queen', hit: RayHit | null): HoverCell | null {
    if (mode === 'dig') {
      this.queenBox.visible = false;
      this.brush.visible = hit !== null;
      if (hit) this.brush.position.copy(hit.point);
      return null;
    }
    this.brush.visible = false;
    if (!hit) {
      this.queenBox.visible = false;
      return null;
    }
    const cell = this.cellFromHit(hit);
    if (!cell || !this.queenCellOk(cell)) {
      this.queenBox.visible = false;
      return null;
    }
    this.queenBox.position.set(cell.x + 0.5, cell.y + 0.45, cell.z + 0.5);
    this.queenBox.visible = true;
    return cell;
  }

  hideHover(): void {
    this.brush.visible = false;
    this.queenBox.visible = false;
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
    if (this.followId !== null) this.updateFollow(alpha);
    else this.controls.update();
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
    const materials: Material[] = [this.soilMat, this.antMat, this.queenMat, this.pheroMat];
    for (const material of materials) material.needsUpdate = true;
    const brushMat = this.brush.material;
    const boxMat = this.queenBox.material;
    if (!Array.isArray(brushMat)) brushMat.needsUpdate = true;
    if (!Array.isArray(boxMat)) boxMat.needsUpdate = true;
  }

  private hasFloor(x: number, y: number, z: number): boolean {
    if (y <= 0) return false;
    const below = x + WORLD_W * (y - 1 + WORLD_H * z);
    return this.solid[below] === 1;
  }

  private cellFromHit(hit: RayHit): HoverCell | null {
    const tryOffset = (sign: number): HoverCell | null => {
      const p = hit.point.clone().addScaledVector(hit.normal, 0.4 * sign);
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      const z = Math.floor(p.z);
      if (x < 0 || y < 0 || z < 0 || x >= WORLD_W || y >= WORLD_H || z >= WORLD_D) return null;
      return { x, y, z };
    };
    const first = tryOffset(1);
    if (first && !this.isSolid(first.x, first.y, first.z)) return first;
    return tryOffset(-1);
  }

  private isSolid(x: number, y: number, z: number): boolean {
    if (x < 0 || y < 0 || z < 0 || x >= WORLD_W || y >= WORLD_H || z >= WORLD_D) return false;
    return this.solid[x + WORLD_W * (y + WORLD_H * z)] === 1;
  }

  private queenCellOk(cell: HoverCell): boolean {
    return (
      cell.y > 0 &&
      cell.y < SURFACE_Y &&
      !this.isSolid(cell.x, cell.y, cell.z) &&
      this.isSolid(cell.x, cell.y - 1, cell.z)
    );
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
      const bob = Math.sin(now * 0.014 + ghost.id) * 0.012;
      const side = ((ghost.id % 5) - 2) * 0.02;
      this.dummy.position.set(
        pose.x + Math.cos(pose.yaw) * side,
        pose.y + bob,
        pose.z - Math.sin(pose.yaw) * side,
      );
      this.dummy.rotation.set(0, pose.yaw, Math.sin(now * 0.016 + ghost.id) * 0.18);
      this.dummy.scale.setScalar(ghost.carrying ? 1.45 : 1.3);
      this.dummy.updateMatrix();
      this.antMesh.setMatrixAt(n, this.dummy.matrix);
      this.tint.set(ghost.carrying ? 0xc6e27a : 0xffffff);
      this.antMesh.setColorAt(n, this.tint);
      n++;
    }
    this.antMesh.count = n;
    this.antMesh.instanceMatrix.needsUpdate = true;
    if (this.antMesh.instanceColor) this.antMesh.instanceColor.needsUpdate = true;
  }

  private writePheromone(): void {
    const threshold = this.smell ? 2 : 4;
    const boost = this.smell ? 0.85 : 1;
    const cam = this.camera.position;
    let n = 0;
    const count = Math.min(this.pheroIndex.length, this.pheroValue.length);
    for (let i = 0; i < count && n < PHERO_MAX; i++) {
      const value = this.pheroValue[i];
      if (value < threshold) continue;
      const index = this.pheroIndex[i];
      const x = index % WORLD_W;
      const y = Math.floor(index / WORLD_W) % WORLD_H;
      const z = Math.floor(index / (WORLD_W * WORLD_H));
      const stand = this.hasFloor(x, y, z) ? y + 0.55 : y + 0.7;
      if (this.followId !== null) {
        const dx = x + 0.5 - cam.x;
        const dy = stand - cam.y;
        const dz = z + 0.5 - cam.z;
        if (dx * dx + dy * dy + dz * dz < 2.2) continue;
      }
      const heat = Math.min(1, value / 40);
      const scale = (0.55 + 0.7 * heat) * boost;
      this.dummy.position.set(x + 0.5, stand, z + 0.5);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.pheroMesh.setMatrixAt(n, this.dummy.matrix);
      this.tint.setRGB(0.75, 1, 0.35 + 0.2 * (1 - heat));
      this.pheroMesh.setColorAt(n, this.tint);
      n++;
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
    const underground = pose.y < SURFACE_Y - 0.15;
    const back = underground ? 1.6 : 2.8;
    const up = underground ? 0.95 : 1.7;
    const desired = new Vector3(pose.x, pose.y, pose.z)
      .addScaledVector(forward, -back)
      .add(new Vector3(0, up, 0));
    this.camera.position.lerp(desired, 0.14);
    this.look.set(pose.x, pose.y + 0.12, pose.z).addScaledVector(forward, 0.7);
    this.camera.lookAt(this.look);
  }
}
