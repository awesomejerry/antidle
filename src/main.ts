import './style.css';
import {
  ANT_STRIDE,
  Reason,
  SAVE_VERSION,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
} from './sim/constants';
import {
  DIG_BLOCK_RADIUS,
  aimDig,
  facePoint,
  returnToSurface,
  spawnDigger,
  stepDigger,
  type DiggerPose,
  type VoxelWorld,
} from './sim/digger';
import { paintLine } from './sim/paintPath';
import { chooseQueenCell } from './sim/queenTarget';
import type { OutMsg } from './sim/protocol';
import type { StringKey } from './i18n';
import { translate, type Lang } from './i18n';
import { clearSave, dugFromSolid, loadLang, loadSave, writeLang, writeSave } from './save';
import { WorldView, type HoverCell, type QueenPreview } from './render/worldView';

const app = document.querySelector('#app');
if (!app) throw new Error('missing app root');

const canvas = document.createElement('canvas');
canvas.id = 'view';
canvas.tabIndex = 0;
const vignette = document.createElement('div');
vignette.id = 'vignette';
const hud = document.createElement('div');
hud.id = 'hud';
const loading = document.createElement('div');
loading.id = 'loading';
app.append(canvas, vignette, hud, loading);

hud.innerHTML = `
  <header class="panel top">
    <div class="title-row">
      <h1>AntIdle</h1>
      <button type="button" id="lang"></button>
    </div>
    <p class="tagline" id="tagline"></p>
    <div class="stats">
      <div class="stat food"><span id="food-label"></span><strong id="food">0</strong></div>
      <div class="stat"><span id="ants-label"></span><strong id="ants">0</strong></div>
      <div class="stat"><span id="time-label"></span><strong id="time">0:00</strong></div>
    </div>
    <p class="status" id="status"></p>
    <div class="paint-meter hidden" id="paint-meter">
      <span id="paint-label"></span>
      <div class="paint-row"><strong id="paint-supply">120</strong><div class="paint-bar"><i id="paint-fill"></i></div></div>
    </div>
  </header>
  <section class="panel hidden" id="card">
    <p class="kicker" id="card-kicker"></p>
    <h2 id="card-task"></h2>
    <p class="why" id="card-why"></p>
    <span class="smell" id="card-smell"></span>
    <p class="task" id="card-detach"></p>
  </section>
  <aside id="guide">
    <p class="kicker" id="guide-title"></p>
    <p id="guide-1"></p>
    <p id="guide-2"></p>
    <p id="guide-3"></p>
    <p id="guide-4"></p>
  </aside>
  <div class="bottom">
    <div class="panel tools">
      <button type="button" id="tool-dig"></button>
      <button type="button" id="tool-queen"></button>
      <button type="button" id="tool-paint"></button>
      <button type="button" id="view-mode"></button>
      <button type="button" id="speed-1">1×</button>
      <button type="button" id="speed-4">4×</button>
      <button type="button" id="clip"></button>
      <button type="button" id="axis"></button>
      <label class="clip-slider"><span id="clip-label"></span><input id="clip-range" type="range" min="0.05" max="0.95" step="0.01" /></label>
      <button type="button" id="reset"></button>
    </div>
    <p class="hint" id="hint"></p>
  </div>
  <div id="crosshair"></div>
  <div id="fps">— fps</div>
  <div id="hover-note"></div>
  <div id="toast"></div>
`;

const el = {
  lang: must<HTMLButtonElement>('#lang'),
  tagline: must<HTMLElement>('#tagline'),
  foodLabel: must<HTMLElement>('#food-label'),
  food: must<HTMLElement>('#food'),
  antsLabel: must<HTMLElement>('#ants-label'),
  ants: must<HTMLElement>('#ants'),
  timeLabel: must<HTMLElement>('#time-label'),
  time: must<HTMLElement>('#time'),
  status: must<HTMLElement>('#status'),
  card: must<HTMLElement>('#card'),
  cardKicker: must<HTMLElement>('#card-kicker'),
  cardTask: must<HTMLElement>('#card-task'),
  cardWhy: must<HTMLElement>('#card-why'),
  cardSmell: must<HTMLElement>('#card-smell'),
  cardDetach: must<HTMLElement>('#card-detach'),
  dig: must<HTMLButtonElement>('#tool-dig'),
  queen: must<HTMLButtonElement>('#tool-queen'),
  paint: must<HTMLButtonElement>('#tool-paint'),
  paintMeter: must<HTMLElement>('#paint-meter'),
  paintLabel: must<HTMLElement>('#paint-label'),
  paintSupply: must<HTMLElement>('#paint-supply'),
  paintFill: must<HTMLElement>('#paint-fill'),
  view: must<HTMLButtonElement>('#view-mode'),
  speed1: must<HTMLButtonElement>('#speed-1'),
  speed4: must<HTMLButtonElement>('#speed-4'),
  clip: must<HTMLButtonElement>('#clip'),
  axis: must<HTMLButtonElement>('#axis'),
  clipLabel: must<HTMLElement>('#clip-label'),
  clipRange: must<HTMLInputElement>('#clip-range'),
  reset: must<HTMLButtonElement>('#reset'),
  hint: must<HTMLElement>('#hint'),
  fps: must<HTMLElement>('#fps'),
  hover: must<HTMLElement>('#hover-note'),
  toast: must<HTMLElement>('#toast'),
  guide: must<HTMLElement>('#guide'),
  guideTitle: must<HTMLElement>('#guide-title'),
  guide1: must<HTMLElement>('#guide-1'),
  guide2: must<HTMLElement>('#guide-2'),
  guide3: must<HTMLElement>('#guide-3'),
  guide4: must<HTMLElement>('#guide-4'),
};

const world = new WorldView(canvas);
const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });

let lang: Lang = loadLang();
let mode: 'dig' | 'queen' | 'paint' = 'dig';
let viewMode: 'digger' | 'orbit' = 'digger';
let firstPerson = false;
let pose: DiggerPose | null = null;
const held = new Set<string>();
let digHeld = false;
let jumpQueued = false;
let speed: 1 | 4 = 1;
let clip = false;
let axis: 'x' | 'y' | 'z' = 'y';
let queen: HoverCell | null = null;
let solid: Uint8Array | null = null;
let seed = 1;
let ready = false;
let following = false;
let resetArmed = false;
let saveTimer = 0;
let toastTimer = 0;
let lastDigAt = 0;
let lastBedrock = '';
let dugOnce = false;
let pointerWasLocked = false;
let playClimb = false;
let paintHeld = false;
let paintStrokeId = 0;
let paintedOnce = false;
let paintSupply = 120;
let paintMax = 120;
let farFoodCollected = 0;
let lastPaint: { x: number; y: number; z: number } | null = null;
let paintEmptyTold = false;
let frames = 0;
let fpsMark = performance.now();
let lastStep = performance.now();

el.clipRange.value = String((SURFACE_Y - 0.45) / WORLD_H);

function must<T extends Element>(selector: string): T {
  const node = hud.querySelector(selector);
  if (!node) throw new Error(`missing ${selector}`);
  return node as T;
}

function t(key: StringKey): string {
  return translate(lang, key);
}

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const remain = whole % 60;
  return `${minutes}:${remain.toString().padStart(2, '0')}`;
}

function rejectKey(reason: string | undefined): StringKey {
  switch (reason) {
    case 'bedrock':
      return 'reject_bedrock';
    case 'surface':
      return 'reject_surface';
    case 'solid':
      return 'reject_solid';
    case 'nofloor':
      return 'reject_nofloor';
    case 'occupied':
      return 'reject_occupied';
    default:
      return 'reject_bounds';
  }
}

function voxelWorld(): VoxelWorld | null {
  if (!solid) return null;
  return { w: WORLD_W, h: WORLD_H, d: WORLD_D, solid };
}

function sendDig(x: number, y: number, z: number): void {
  const now = performance.now();
  if (now - lastDigAt < 120) return;
  lastDigAt = now;
  worker.postMessage({ type: 'dig', x, y, z, radius: DIG_BLOCK_RADIUS });
}

function clampPitch(value: number): number {
  return Math.min(1.15, Math.max(-1.5, value));
}

function showQueenHover(preview: QueenPreview | null): void {
  if (mode !== 'queen' || following || !preview) {
    el.hover.classList.remove('show', 'ok', 'bad');
    return;
  }
  el.hover.textContent = preview.ok ? t('queenOk') : t(rejectKey(preview.reason ?? undefined));
  el.hover.classList.toggle('ok', preview.ok);
  el.hover.classList.toggle('bad', !preview.ok);
  el.hover.classList.add('show');
}

function toast(text: string): void {
  el.toast.textContent = text;
  el.toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.toast.classList.remove('show'), 2200);
}

function renderChrome(): void {
  document.documentElement.lang = lang;
  loading.textContent = t('loading');
  el.lang.textContent = t('langOther');
  el.tagline.textContent = t('tagline');
  el.foodLabel.textContent = t('food');
  el.antsLabel.textContent = t('ants');
  el.timeLabel.textContent = t('time');
  el.status.textContent = queen ? t('statusLive') : t('statusIdle');
  el.dig.textContent = t('dig');
  el.queen.textContent = t('queen');
  el.paint.textContent = t('paint');
  el.paintLabel.textContent = t('paintSupply');
  el.paintSupply.textContent = String(Math.floor(paintSupply));
  el.paintFill.style.width = `${Math.max(0, Math.min(100, (paintSupply / Math.max(1, paintMax)) * 100))}%`;
  el.paintMeter.classList.toggle('hidden', queen === null);
  el.view.textContent = viewMode === 'digger' ? t('overview') : t('digger');
  el.clip.textContent = t('section');
  el.axis.textContent = axis.toUpperCase();
  el.clipLabel.textContent = t('section');
  el.reset.textContent = resetArmed ? t('resetConfirm') : t('reset');
  el.cardKicker.textContent = t('cardKicker');
  el.cardSmell.textContent = t('smell');
  el.cardDetach.textContent = t('detach');
  el.dig.classList.toggle('active', mode === 'dig');
  el.queen.classList.toggle('active', mode === 'queen');
  el.paint.classList.toggle('active', mode === 'paint');
  el.speed1.classList.toggle('active', speed === 1);
  el.speed4.classList.toggle('active', speed === 4);
  el.clip.classList.toggle('active', clip);
  el.hint.textContent = t(
    following
      ? 'hintFollow'
      : mode === 'paint'
        ? 'hintPaint'
        : viewMode === 'orbit'
          ? 'hintOrbit'
          : mode === 'queen'
            ? 'hintQueen'
            : 'hintDigger',
  );
  el.guideTitle.textContent = t('guideTitle');
  el.guide1.textContent = t('guide1');
  el.guide2.textContent = t('guide2');
  el.guide3.textContent = t('guide3');
  el.guide4.textContent = t('guide4');
  el.guide1.classList.toggle('done', dugOnce);
  el.guide2.classList.toggle('done', queen !== null);
  el.guide3.classList.toggle('done', (viewMode === 'orbit' || sawOverview) && queen !== null);
  el.guide4.classList.toggle('done', paintedOnce);
  const colonyRunning = queen !== null;
  el.guide4.classList.toggle('hidden', !colonyRunning);
  el.guide.classList.toggle('hidden', colonyRunning && paintedOnce);
  document.body.classList.toggle('mode-digger', viewMode === 'digger' && !following);
  document.body.classList.toggle('mode-orbit', viewMode === 'orbit' && !following && mode !== 'paint');
  document.body.classList.toggle('mode-queen', mode === 'queen' && viewMode === 'digger' && !following);
  document.body.classList.toggle('mode-paint', mode === 'paint' && viewMode === 'orbit' && !following);
  document.body.classList.toggle('following', following);
  el.card.classList.toggle('hidden', !following);
  world.setClip(clip, axis, Number(el.clipRange.value));
}

function taskKey(reason: number): StringKey {
  if (reason === Reason.Follow) return 'taskFollow';
  if (reason === Reason.Sense) return 'taskSense';
  if (reason === Reason.Carry) return 'taskCarry';
  return 'taskWander';
}

function whyKey(reason: number): StringKey {
  if (reason === Reason.Follow) return 'whyFollow';
  if (reason === Reason.Sense) return 'whySense';
  if (reason === Reason.Carry) return 'whyCarry';
  return 'whyWander';
}

function updateCard(): void {
  const selected = world.selectedAnt();
  if (!selected) {
    if (following) {
      following = false;
      world.follow(null);
      world.setSmell(false);
      renderChrome();
    }
    return;
  }
  el.cardKicker.textContent = `${t('cardKicker')} #${selected.id + 1}`;
  el.cardTask.textContent = t(taskKey(selected.reason));
  el.cardWhy.textContent = t(whyKey(selected.reason));
}

let lastAnts: Float32Array | null = null;
let savedTick = 0;
let savedPheroIndex: number[] = [];
let savedPheroValue: number[] = [];
let savedPheroPainted: number[] = [];
let sawOverview = false;
let widenNoticeShown = false;

function writeSaveNow(): void {
  if (!ready || !solid) return;
  window.clearTimeout(saveTimer);
  saveTimer = 0;
  writeSave({
    version: SAVE_VERSION,
    seed,
    w: WORLD_W,
    h: WORLD_H,
    d: WORLD_D,
    surfaceY: SURFACE_Y,
    dug: dugFromSolid(solid),
    queen: queen ? [queen.x, queen.y, queen.z] : null,
    foodCollected: Number(el.food.textContent ?? '0'),
    farFoodCollected,
    tick: savedTick,
    paintSupply,
    dugOnce,
    paintedOnce,
    sawOverview,
    pheroIndex: savedPheroIndex,
    pheroValue: savedPheroValue,
    pheroPainted: savedPheroPainted,
  });
}

function scheduleSave(): void {
  if (!ready || !solid) return;
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    writeSaveNow();
  }, 400);
}

function detach(): void {
  if (!following) return;
  following = false;
  world.follow(null);
  world.setSmell(false);
  showQueenHover(null);
  renderChrome();
}

function setView(next: 'digger' | 'orbit'): void {
  if (next === viewMode) return;
  viewMode = next;
  digHeld = false;
  if (next === 'orbit') {
    sawOverview = true;
    document.exitPointerLock();
    world.leaveDigger(pose);
  } else {
    detach();
    if (mode === 'paint') mode = 'dig';
    paintHeld = false;
    world.setPaintPreview(null);
    world.hideHover();
    showQueenHover(null);
  }
  renderChrome();
}

function setMode(next: 'dig' | 'queen' | 'paint'): void {
  if (next === 'paint' && !queen) return;
  mode = next;
  paintHeld = false;
  lastPaint = null;
  showQueenHover(null);
  world.setPaintPreview(null);
  if (following) detach();
  if (next === 'paint' && viewMode !== 'orbit') {
    setView('orbit');
    return;
  }
  if (next === 'queen' && viewMode === 'orbit') {
    setView('digger');
    return;
  }
  if (next !== 'paint' && viewMode === 'orbit') world.setPaintPreview(null);
  renderChrome();
}

function paintAt(clientX: number, clientY: number): void {
  if (mode !== 'paint' || !queen || following) return;
  const cell = world.paintCell(clientX, clientY);
  world.setPaintPreview(cell);
  if (!cell || !paintHeld) return;
  if (paintSupply < 4) {
    if (!paintEmptyTold) {
      paintEmptyTold = true;
      toast(t('paintEmpty'));
    }
    return;
  }
  paintEmptyTold = false;
  const cells =
    lastPaint && lastPaint.y === cell.y
      ? paintLine(lastPaint.x, lastPaint.z, cell.x, cell.z, cell.y)
      : [[cell.x, cell.y, cell.z] as [number, number, number]];
  lastPaint = cell;
  worker.postMessage({ type: 'paint', cells, stroke: paintStrokeId });
  if (!paintedOnce) {
    paintedOnce = true;
    renderChrome();
  }
}

function placeFromAim(): void {
  const voxels = voxelWorld();
  if (!pose || !voxels) return;
  if (queen) {
    toast(t('reject_occupied'));
    return;
  }
    const aim = aimDig(pose, voxels, world.diggerAimRay() ?? undefined);
    if (aim.reason === 'none') return;
    const face = facePoint(aim);
    const choice = chooseQueenCell(voxels.solid, face.x, face.y, face.z, aim.nx, aim.ny, aim.nz);
  showQueenHover(world.previewQueen(face.x, face.y, face.z, aim.nx, aim.ny, aim.nz));
  if (!choice.ok || !choice.cell) {
    toast(t(rejectKey(choice.reason ?? undefined)));
    return;
  }
  worker.postMessage({ type: 'placeQueen', x: choice.cell.x, y: choice.cell.y, z: choice.cell.z });
}

function setSpeed(next: 1 | 4): void {
  speed = next;
  worker.postMessage({ type: 'setSpeed', speed });
  renderChrome();
}

function freshSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] || 1;
}

el.lang.addEventListener('click', () => {
  lang = lang === 'zh-TW' ? 'en' : 'zh-TW';
  writeLang(lang);
  renderChrome();
  updateCard();
});
el.dig.addEventListener('click', () => setMode('dig'));
el.queen.addEventListener('click', () => setMode('queen'));
el.paint.addEventListener('click', () => setMode(mode === 'paint' ? 'dig' : 'paint'));
el.view.addEventListener('click', () => setView(viewMode === 'digger' ? 'orbit' : 'digger'));
el.speed1.addEventListener('click', () => setSpeed(1));
el.speed4.addEventListener('click', () => setSpeed(4));
el.clip.addEventListener('click', () => {
  clip = !clip;
  renderChrome();
});
el.axis.addEventListener('click', () => {
  axis = axis === 'x' ? 'y' : axis === 'y' ? 'z' : 'x';
  renderChrome();
});
el.clipRange.addEventListener('input', () => {
  world.setClip(clip, axis, Number(el.clipRange.value));
});
el.reset.addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true;
    renderChrome();
    window.setTimeout(() => {
      resetArmed = false;
      renderChrome();
    }, 1800);
    return;
  }
  resetArmed = false;
  window.clearTimeout(saveTimer);
  clearSave();
  seed = freshSeed();
    queen = null;
    paintedOnce = false;
    paintSupply = 120;
    solid = null;
  pose = null;
  firstPerson = false;
  digHeld = false;
  document.exitPointerLock();
  detach();
  worker.postMessage({ type: 'reset', seed });
  renderChrome();
});

function hudTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('button, input, label, a'));
}

window.addEventListener('keydown', (event) => {
  if (event.code === 'Tab') {
    event.preventDefault();
    if (!event.repeat) setView(viewMode === 'digger' ? 'orbit' : 'digger');
    return;
  }
  if (event.code === 'KeyV' && !event.repeat && viewMode === 'digger') {
    firstPerson = !firstPerson;
    renderChrome();
    return;
  }
  if (event.code === 'Space') {
    event.preventDefault();
    held.add(event.code);
    if (!event.repeat) jumpQueued = true;
    return;
  }
  if ((event.code === 'KeyR' || event.key === 'r' || event.key === 'R') && !event.repeat) {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    if (viewMode !== 'digger') setView('digger');
    const voxels = voxelWorld();
    if (pose && voxels) pose = returnToSurface(pose, voxels, SURFACE_Y);
    return;
  }
  if (
    event.code === 'KeyW' ||
    event.code === 'KeyA' ||
    event.code === 'KeyS' ||
    event.code === 'KeyD' ||
    event.code.startsWith('Arrow')
  ) {
    event.preventDefault();
    held.add(event.code);
    return;
  }
  if (event.key === 'Escape') {
    if (mode === 'paint') setMode('dig');
    else detach();
  } else if (event.key === '1') setMode('dig');
  else if (event.key === '2') setMode('queen');
  else if ((event.key === 'p' || event.key === 'P') && !event.repeat) setMode(mode === 'paint' ? 'dig' : 'paint');
  else if (event.key === 'c' || event.key === 'C') {
    clip = !clip;
    renderChrome();
  } else if (event.key === 'f' || event.key === 'F') setSpeed(speed === 1 ? 4 : 1);
  else if (event.key === 'x' || event.key === 'X') {
    axis = axis === 'x' ? 'y' : axis === 'y' ? 'z' : 'x';
    renderChrome();
  }
});

window.addEventListener('keyup', (event) => {
  held.delete(event.code);
});

window.addEventListener('mousemove', (event) => {
  if (!pose || viewMode !== 'digger' || document.pointerLockElement !== canvas) return;
  pose.yaw += event.movementX * 0.0023;
  pose.pitch = clampPitch(pose.pitch - event.movementY * 0.002);
});

document.addEventListener('pointerlockchange', () => {
  pointerWasLocked = document.pointerLockElement === canvas;
  document.body.classList.toggle('pointer-lock', pointerWasLocked);
  if (!pointerWasLocked) digHeld = false;
});

window.addEventListener('mousedown', (event) => {
  if (viewMode !== 'digger' || event.button !== 0 || hudTarget(event.target)) return;
  if (document.pointerLockElement !== canvas) {
    const lock = canvas.requestPointerLock();
    if (lock && typeof (lock as Promise<void>).catch === 'function') {
      void (lock as Promise<void>).catch(() => undefined);
    }
    return;
  }
  if (mode === 'queen') placeFromAim();
  else digHeld = true;
});

window.addEventListener('mouseup', () => {
  digHeld = false;
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

canvas.addEventListener('pointerdown', (event) => {
  if (viewMode !== 'orbit' || event.button !== 0 || following) return;
  if (mode === 'paint') {
    paintHeld = true;
    lastPaint = null;
    paintStrokeId += 1;
    canvas.setPointerCapture(event.pointerId);
    paintAt(event.clientX, event.clientY);
    return;
  }
  const antId = world.pickAnt(event.clientX, event.clientY);
  if (antId === null || !queen) return;
  following = true;
  digHeld = false;
  world.follow(antId);
  world.setSmell(true);
  world.hideHover();
  world.setAimBlock(null, 0, 0, 0, false);
  renderChrome();
});

canvas.addEventListener('pointermove', (event) => {
  if (mode !== 'paint' || viewMode !== 'orbit' || following) return;
  paintAt(event.clientX, event.clientY);
});

canvas.addEventListener('pointerup', () => {
  paintHeld = false;
  lastPaint = null;
});

window.addEventListener('resize', () => world.resize());
window.addEventListener('pagehide', () => writeSaveNow());
window.addEventListener('beforeunload', () => writeSaveNow());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') writeSaveNow();
});

worker.onmessage = (event: MessageEvent<OutMsg>) => {
  const msg = event.data;
  if (msg.type === 'ready') {
    ready = true;
    seed = msg.seed;
    solid = msg.solid;
    queen = msg.queen ? { x: msg.queen[0], y: msg.queen[1], z: msg.queen[2] } : null;
    dugOnce = dugOnce || queen !== null;
    if (!dugOnce) {
      for (let i = 0; i < solid.length; i++) {
        const y = Math.floor(i / WORLD_W) % WORLD_H;
        if (y > 0 && y < SURFACE_Y && solid[i] === 0) {
          dugOnce = true;
          break;
        }
      }
    }
    world.setSolid(msg.solid);
    world.setQueen(queen);
    const voxels = voxelWorld();
    if (voxels) pose = spawnDigger(voxels, SURFACE_Y, queen);
    loading.classList.add('hidden');
    el.food.textContent = String(msg.foodCollected);
    el.ants.textContent = queen ? '50' : '0';
    renderChrome();
    return;
  }
  if (msg.type === 'digResult') {
    if (msg.cells.length > 0) dugOnce = true;
    world.applyDig(msg.cells);
    if (msg.widened && !widenNoticeShown) {
      widenNoticeShown = true;
      toast(t('shaftWidened'));
    }
    renderChrome();
    scheduleSave();
    return;
  }
  if (msg.type === 'queenResult') {
    if (!msg.ok) {
      toast(t(rejectKey(msg.reason)));
      return;
    }
    queen = { x: msg.x, y: msg.y, z: msg.z };
    world.setQueen(queen);
    world.hideHover();
    showQueenHover(null);
    el.ants.textContent = '50';
    mode = 'dig';
    paintedOnce = false;
    toast(t('queenPlaced'));
    renderChrome();
    scheduleSave();
    return;
  }
  if (msg.type === 'snapshot') {
    world.setSnapshot(msg.ants, msg.pheroIndex, msg.pheroValue, performance.now(), msg.pheroPainted);
    lastAnts = msg.ants;
    savedTick = msg.tick;
    savedPheroIndex = Array.from(msg.pheroIndex);
    savedPheroValue = Array.from(msg.pheroValue);
    savedPheroPainted = Array.from(msg.pheroPainted);
    paintSupply = msg.paintSupply;
    paintMax = msg.paintMax;
    farFoodCollected = msg.farFoodCollected;
    el.paintSupply.textContent = String(Math.floor(paintSupply));
    el.paintFill.style.width = `${Math.max(0, Math.min(100, (paintSupply / Math.max(1, paintMax)) * 100))}%`;
    el.food.textContent = String(msg.foodCollected);
    el.ants.textContent = String(msg.ants.length / ANT_STRIDE);
    el.time.textContent = clock(msg.simSeconds);
    updateCard();
    scheduleSave();
  }
};

worker.onerror = () => {
  loading.classList.remove('hidden');
  loading.textContent = t('workerError');
};

const saved = loadSave();
seed = saved?.seed ?? freshSeed();
worker.postMessage({
  type: 'init',
  seed,
  dug: saved?.dug ?? [],
  queen: saved?.queen ?? null,
  foodCollected: saved?.foodCollected ?? 0,
  farFoodCollected: saved?.farFoodCollected ?? 0,
  tick: saved?.tick ?? 0,
  paintSupply: saved?.paintSupply ?? 120,
  pheroIndex: saved?.pheroIndex ?? [],
  pheroValue: saved?.pheroValue ?? [],
  pheroPainted: saved?.pheroPainted ?? [],
});
if (saved) {
  dugOnce = saved.dugOnce;
  paintedOnce = saved.paintedOnce;
  sawOverview = saved.sawOverview;
  paintSupply = saved.paintSupply;
}

renderChrome();

function steerDigger(now: number): void {
  const voxels = voxelWorld();
  if (!pose || !voxels) return;
  const dt = Math.min(0.05, Math.max(0, (now - lastStep) / 1000));
  lastStep = now;
  if (viewMode === 'digger' && !following) {
    const look = 1.7 * dt;
    if (held.has('ArrowLeft')) pose.yaw -= look;
    if (held.has('ArrowRight')) pose.yaw += look;
    if (held.has('ArrowUp')) pose.pitch = clampPitch(pose.pitch + look);
    if (held.has('ArrowDown')) pose.pitch = clampPitch(pose.pitch - look);
    const forward = (held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0);
    const strafe = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0);
    pose = stepDigger(
      pose,
      { forward, strafe, jump: jumpQueued, climb: held.has('Space') || playClimb },
      dt,
      voxels,
    );
    jumpQueued = false;
    const climbing = held.has('Space') || playClimb || pose.vy > 0.8;
    world.syncDigger(pose, true, firstPerson, forward !== 0 || strafe !== 0, climbing);
    const aim = aimDig(pose, voxels, world.diggerAimRay() ?? undefined);
    placeCrosshair(aim);
    if (mode === 'queen') {
      world.setAimBlock(null, 0, 0, 0, false);
      if (aim.reason === 'none') {
        world.hideHover();
        showQueenHover(null);
      } else {
        const face = facePoint(aim);
        showQueenHover(world.previewQueen(face.x, face.y, face.z, aim.nx, aim.ny, aim.nz));
      }
    } else {
      world.hideHover();
      if (aim.reason === 'none') world.setAimBlock(null, 0, 0, 0, false);
      else world.setAimBlock({ x: aim.x, y: aim.y, z: aim.z }, aim.nx, aim.ny, aim.nz, !aim.ok);
      if (digHeld && aim.ok) sendDig(aim.x + 0.5, aim.y + 0.5, aim.z + 0.5);
      if (digHeld && aim.reason === 'bedrock') {
        const key = `${aim.x},${aim.y},${aim.z}`;
        if (lastBedrock !== key) {
          lastBedrock = key;
          toast(t('digBedrock'));
        }
      } else {
        lastBedrock = '';
      }
    }
    return;
  }
  world.syncDigger(pose, false, false, false);
  world.setAimBlock(null, 0, 0, 0, false);
  placeCrosshair(null);
}

function placeCrosshair(aim: { x: number; y: number; z: number; nx: number; ny: number; nz: number; reason: string | null } | null): void {
  const node = document.getElementById('crosshair');
  if (!node) return;
  if (!aim || aim.reason === 'none' || viewMode !== 'digger') {
    node.style.left = '50%';
    node.style.top = '50%';
    return;
  }
  const face = facePoint({ ...aim, ok: true, dist: 0, reason: null });
  const screen = world.project(face.x, face.y, face.z);
  if (!screen) {
    node.style.left = '50%';
    node.style.top = '50%';
    return;
  }
  node.style.left = `${screen.x}px`;
  node.style.top = `${screen.y}px`;
}

function frame(now: number): void {
  frames += 1;
  if (now - fpsMark >= 500) {
    const fps = (frames * 1000) / (now - fpsMark);
    el.fps.textContent = `${fps.toFixed(0)} fps`;
    frames = 0;
    fpsMark = now;
  }
  steerDigger(now);
  world.frame(now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

/** Headless playtest helpers. Harmless in normal play; the UI does not call these. */
const playtest = {
  ready: () => ready && pose !== null && solid !== null,
  pose: () => pose,
  solidAt: (x: number, y: number, z: number) => {
    if (!solid) return 1;
    if (x < 0 || y < 0 || z < 0 || x >= WORLD_W || y >= WORLD_H || z >= WORLD_D) return 0;
    return solid[x + WORLD_W * (y + WORLD_H * z)];
  },
  setPose: (next: Partial<DiggerPose>) => {
    if (!pose) return;
    pose = { ...pose, ...next };
  },
  setFirstPerson: (on: boolean) => {
    firstPerson = on;
  },
  setView,
  setMode,
  setSpeed,
  paintSupply: () => paintSupply,
  farFood: () => farFoodCollected,
  paintStroke: (cells: Array<[number, number, number]>) => {
    paintStrokeId += 1;
    worker.postMessage({ type: 'paint', cells, stroke: paintStrokeId });
    paintedOnce = true;
    renderChrome();
  },
  paintCellAt: (clientX: number, clientY: number) => world.paintCell(clientX, clientY),
  previewPaint: (clientX: number, clientY: number) => {
    const cell = world.paintCell(clientX, clientY);
    world.setPaintPreview(cell);
    return cell;
  },
  hidePaintPreview: () => world.setPaintPreview(null),
  digCell: (x: number, y: number, z: number) => {
    worker.postMessage({ type: 'dig', x: x + 0.5, y: y + 0.5, z: z + 0.5, radius: DIG_BLOCK_RADIUS });
  },
  placeQueen: () => placeFromAim(),
  placeQueenAt: (x: number, y: number, z: number) => {
    worker.postMessage({ type: 'placeQueen', x, y, z });
  },
  foods: () => ({
    near: { x: Math.min(WORLD_W - 2, Math.max(1, Math.round(WORLD_W * 0.72))), z: Math.min(WORLD_D - 2, Math.max(1, Math.round(WORLD_D * 0.62))) },
    far: { x: 2, z: 2 },
  }),
  holdClimb: (on: boolean) => {
    playClimb = on;
  },
  climbFor: (seconds: number) => {
    const voxels = voxelWorld();
    if (!pose || !voxels) return;
    const steps = Math.max(1, Math.round(seconds * 60));
    for (let i = 0; i < steps; i++) {
      pose = stepDigger(pose, { forward: 0, strafe: 0, jump: false, climb: true }, 1 / 60, voxels);
    }
  },
  returnToSurface: () => {
    const voxels = voxelWorld();
    if (pose && voxels) pose = returnToSurface(pose, voxels, SURFACE_Y);
  },
  food: () => Number(el.food.textContent ?? '0'),
  project: (x: number, y: number, z: number) => world.project(x, y, z),
  ants: () => Number(el.ants.textContent ?? '0'),
  fps: () => el.fps.textContent ?? '',
  queen: () => queen,
  dugOnce: () => dugOnce,
  mode: () => mode,
  camera: () => world.cameraPose(),
  frameView: (tx: number, ty: number, tz: number, cx: number, cy: number, cz: number) => {
    world.frameView(tx, ty, tz, cx, cy, cz);
  },
  followCarrier: () => {
    const antId = world.carryingAntId() ?? world.surfaceAntId() ?? world.firstAntId();
    if (antId === null || !queen) return null;
    following = true;
    world.follow(antId);
    world.setSmell(true);
    world.hideHover();
    renderChrome();
    return antId;
  },
  followUnderground: () => {
    const antId = world.undergroundAntId();
    if (antId === null || !queen) return null;
    following = true;
    world.follow(antId);
    world.setSmell(true);
    world.hideHover();
    renderChrome();
    return antId;
  },
  followNear: (x: number, z: number) => {
    const antId = world.antNear(x, z);
    if (antId === null || !queen) return null;
    following = true;
    world.follow(antId);
    world.setSmell(true);
    world.hideHover();
    renderChrome();
    return antId;
  },
  followAnt: (id?: number) => {
    const antId = id ?? world.surfaceAntId() ?? world.firstAntId();
    if (antId === null || !queen) return null;
    following = true;
    world.follow(antId);
    world.setSmell(true);
    world.hideHover();
    renderChrome();
    return antId;
  },
  detach: () => detach(),
  setClipState: (on: boolean, nextAxis: 'x' | 'y' | 'z', amount: number) => {
    clip = on;
    axis = nextAxis;
    el.clipRange.value = String(amount);
    renderChrome();
  },
  timeText: () => el.time.textContent ?? '',
  paint: () => paintSupply,
  guideHidden: () => el.guide.classList.contains('hidden'),
  guideDone: () => [el.guide1, el.guide2, el.guide3, el.guide4].map((node) => node.classList.contains('done')),
  saveNow: () => writeSaveNow(),
  antList: () => {
    if (!lastAnts) return [] as Array<{ id: number; x: number; y: number; z: number; slot: number; roll: number; pitch: number }>;
    const rows = [];
    for (let i = 0; i < lastAnts.length; i += ANT_STRIDE) {
      rows.push({
        id: lastAnts[i],
        x: lastAnts[i + 1],
        y: lastAnts[i + 2],
        z: lastAnts[i + 3],
        slot: lastAnts[i + 8],
        roll: lastAnts[i + 9],
        pitch: lastAnts[i + 10],
      });
    }
    return rows;
  },
  tunnelMax: () => {
    if (!lastAnts || !solid) return { max: 0, cell: null as null | [number, number, number] };
    const counts = new Map<string, number>();
    let max = 0;
    let cell: [number, number, number] | null = null;
    for (let i = 0; i < lastAnts.length; i += ANT_STRIDE) {
      const x = Math.floor(lastAnts[i + 1]);
      const y = Math.floor(lastAnts[i + 2]);
      const z = Math.floor(lastAnts[i + 3]);
      if (y >= SURFACE_Y) continue;
      let exits = 0;
      const walk = (cx: number, cy: number, cz: number) => {
        if (cx < 0 || cz < 0 || cx >= WORLD_W || cz >= WORLD_D || cy < 0 || cy >= WORLD_H) return false;
        if (cy > SURFACE_Y) return false;
        return solid![cx + WORLD_W * (cy + WORLD_H * cz)] === 0;
      };
      if (walk(x + 1, y, z)) exits++;
      if (walk(x - 1, y, z)) exits++;
      if (walk(x, y, z + 1)) exits++;
      if (walk(x, y, z - 1)) exits++;
      if (exits > 2) continue;
      const roomy = (nx: number, nz: number) => {
        if (!walk(nx, y, nz)) return false;
        let n = 0;
        if (walk(nx + 1, y, nz)) n++;
        if (walk(nx - 1, y, nz)) n++;
        if (walk(nx, y, nz + 1)) n++;
        if (walk(nx, y, nz - 1)) n++;
        return n >= 3;
      };
      if (roomy(x + 1, z) || roomy(x - 1, z) || roomy(x, z + 1) || roomy(x, z - 1)) continue;
      const key = `${x},${y},${z}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      if (next > max) {
        max = next;
        cell = [x, y, z];
      }
    }
    return { max, cell };
  },
};

(window as unknown as { __antidle: typeof playtest }).__antidle = playtest;
