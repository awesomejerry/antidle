import './style.css';
import {
  ANT_STRIDE,
  Reason,
  DIG_RADIUS,
  SAVE_VERSION,
  SURFACE_Y,
  WORLD_D,
  WORLD_H,
  WORLD_W,
} from './sim/constants';
import type { OutMsg } from './sim/protocol';
import type { StringKey } from './i18n';
import { translate, type Lang } from './i18n';
import { clearSave, dugFromSolid, loadLang, loadSave, writeLang, writeSave } from './save';
import { WorldView, type HoverCell, type QueenPreview } from './render/worldView';

const app = document.querySelector('#app');
if (!app) throw new Error('missing app root');

const canvas = document.createElement('canvas');
canvas.id = 'view';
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
  </header>
  <section class="panel hidden" id="card">
    <p class="kicker" id="card-kicker"></p>
    <h2 id="card-task"></h2>
    <p class="why" id="card-why"></p>
    <span class="smell" id="card-smell"></span>
    <p class="task" id="card-detach"></p>
  </section>
  <div class="bottom">
    <div class="panel tools">
      <button type="button" id="tool-dig"></button>
      <button type="button" id="tool-queen"></button>
      <button type="button" id="speed-1">1×</button>
      <button type="button" id="speed-4">4×</button>
      <button type="button" id="clip"></button>
      <button type="button" id="axis"></button>
      <label class="clip-slider"><span id="clip-label"></span><input id="clip-range" type="range" min="0.05" max="0.95" step="0.01" /></label>
      <button type="button" id="reset"></button>
    </div>
    <p class="hint" id="hint"></p>
  </div>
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
};

const world = new WorldView(canvas);
const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });

let lang: Lang = loadLang();
let mode: 'dig' | 'queen' = 'dig';
let speed: 1 | 4 = 1;
let clip = false;
let axis: 'x' | 'y' | 'z' = 'y';
let queen: HoverCell | null = null;
let solid: Uint8Array | null = null;
let seed = 1;
let ready = false;
let following = false;
let digging = false;
let resetArmed = false;
let saveTimer = 0;
let toastTimer = 0;
let lastDigAt = 0;
let lastDigX = 0;
let lastDigY = 0;
let lastDigZ = 0;
let frames = 0;
let fpsMark = performance.now();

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

function sendDig(x: number, y: number, z: number): void {
  const now = performance.now();
  const dx = x - lastDigX;
  const dy = y - lastDigY;
  const dz = z - lastDigZ;
  if (now - lastDigAt < 40 && dx * dx + dy * dy + dz * dz < 0.16) return;
  lastDigAt = now;
  lastDigX = x;
  lastDigY = y;
  lastDigZ = z;
  worker.postMessage({ type: 'dig', x, y, z, radius: DIG_RADIUS });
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
  el.clip.textContent = t('section');
  el.axis.textContent = axis.toUpperCase();
  el.clipLabel.textContent = t('section');
  el.reset.textContent = resetArmed ? t('resetConfirm') : t('reset');
  el.cardKicker.textContent = t('cardKicker');
  el.cardSmell.textContent = t('smell');
  el.cardDetach.textContent = t('detach');
  el.dig.classList.toggle('active', mode === 'dig');
  el.queen.classList.toggle('active', mode === 'queen');
  el.speed1.classList.toggle('active', speed === 1);
  el.speed4.classList.toggle('active', speed === 4);
  el.clip.classList.toggle('active', clip);
  el.hint.textContent = following ? t('hintFollow') : queen ? t('hintLive') : t('hintIdle');
  document.body.classList.toggle('mode-dig', mode === 'dig' && !following);
  document.body.classList.toggle('mode-queen', mode === 'queen' && !following);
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

function scheduleSave(): void {
  if (!ready || !solid) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (!solid) return;
    writeSave({
      version: SAVE_VERSION,
      seed,
      w: WORLD_W,
      h: WORLD_H,
      d: WORLD_D,
      surfaceY: SURFACE_Y,
      dug: dugFromSolid(solid),
      queen: queen ? [queen.x, queen.y, queen.z] : null,
    });
  }, 400);
}

function detach(): void {
  if (!following) return;
  following = false;
  digging = false;
  world.follow(null);
  world.setSmell(false);
  showQueenHover(null);
  renderChrome();
}

function setMode(next: 'dig' | 'queen'): void {
  mode = next;
  showQueenHover(null);
  detach();
  renderChrome();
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
  solid = null;
  detach();
  worker.postMessage({ type: 'reset', seed });
  renderChrome();
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') detach();
  else if (event.key === '1') setMode('dig');
  else if (event.key === '2') setMode('queen');
  else if (event.key === 'c' || event.key === 'C') {
    clip = !clip;
    renderChrome();
  } else if (event.key === 'f' || event.key === 'F') setSpeed(speed === 1 ? 4 : 1);
  else if (event.key === 'x' || event.key === 'X') {
    axis = axis === 'x' ? 'y' : axis === 'y' ? 'z' : 'x';
    renderChrome();
  }
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

canvas.addEventListener('pointermove', (event) => {
  if (following) {
    world.hideHover();
    showQueenHover(null);
    return;
  }
  const hit = world.raycast(event.clientX, event.clientY);
  showQueenHover(world.setHover(mode, hit));
  if (digging && mode === 'dig' && hit) sendDig(hit.point.x, hit.point.y, hit.point.z);
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const antId = world.pickAnt(event.clientX, event.clientY);
  if (antId !== null && queen) {
    following = true;
    digging = false;
    world.follow(antId);
    world.setSmell(true);
    world.hideHover();
    renderChrome();
    return;
  }
  if (following) return;
  const hit = world.raycast(event.clientX, event.clientY);
  if (!hit) return;
  if (mode === 'queen') {
    const preview = world.setHover('queen', hit);
    showQueenHover(preview);
    if (!preview || !preview.ok) {
      toast(t(rejectKey(preview?.reason ?? undefined)));
      return;
    }
    worker.postMessage({ type: 'placeQueen', x: preview.x, y: preview.y, z: preview.z });
    return;
  }
  digging = true;
  canvas.setPointerCapture(event.pointerId);
  sendDig(hit.point.x, hit.point.y, hit.point.z);
});

canvas.addEventListener('pointerup', () => {
  digging = false;
});
canvas.addEventListener('pointerleave', () => {
  if (!digging) {
    world.hideHover();
    showQueenHover(null);
  }
});

window.addEventListener('resize', () => world.resize());

worker.onmessage = (event: MessageEvent<OutMsg>) => {
  const msg = event.data;
  if (msg.type === 'ready') {
    ready = true;
    seed = msg.seed;
    solid = msg.solid;
    queen = msg.queen ? { x: msg.queen[0], y: msg.queen[1], z: msg.queen[2] } : null;
    world.setSolid(msg.solid);
    world.setQueen(queen);
    loading.classList.add('hidden');
    el.food.textContent = String(msg.foodCollected);
    el.ants.textContent = queen ? '50' : '0';
    renderChrome();
    return;
  }
  if (msg.type === 'digResult') {
    world.applyDig(msg.cells);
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
    world.markHoverOccupied();
    el.ants.textContent = '50';
    if (mode === 'queen') {
      el.hover.textContent = t('reject_occupied');
      el.hover.classList.add('show', 'bad');
      el.hover.classList.remove('ok');
    }
    renderChrome();
    scheduleSave();
    return;
  }
  if (msg.type === 'snapshot') {
    world.setSnapshot(msg.ants, msg.pheroIndex, msg.pheroValue, performance.now());
    el.food.textContent = String(msg.foodCollected);
    el.ants.textContent = String(msg.ants.length / ANT_STRIDE);
    el.time.textContent = clock(msg.simSeconds);
    updateCard();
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
});

renderChrome();

function frame(now: number): void {
  frames += 1;
  if (now - fpsMark >= 500) {
    const fps = (frames * 1000) / (now - fpsMark);
    el.fps.textContent = `${fps.toFixed(0)} fps`;
    frames = 0;
    fpsMark = now;
  }
  world.frame(now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
