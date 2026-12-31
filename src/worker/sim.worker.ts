import { DIG_RADIUS, PAINT_SUPPLY_MAX, SIM_HZ } from '../sim/constants';
import type { InMsg, OutMsg } from '../sim/protocol';
import { Simulation } from '../sim/simulation';

interface WorkerScope {
  onmessage: ((event: MessageEvent<InMsg>) => void) | null;
  postMessage: (message: OutMsg, transfer?: Transferable[]) => void;
}

const scope = globalThis as unknown as WorkerScope;

let sim: Simulation | null = null;
let speed = 1;
let acc = 0;
let last = performance.now();
const queue: InMsg[] = [];

function post(message: OutMsg, transfer?: Transferable[]): void {
  if (transfer) scope.postMessage(message, transfer);
  else scope.postMessage(message);
}

function postSnapshot(): void {
  if (!sim) return;
  const ants = sim.packAnts();
  const phero = sim.packPheromone(0.3);
  const message: OutMsg = {
    type: 'snapshot',
    tick: sim.tickCount,
    simSeconds: sim.simSeconds,
    foodCollected: sim.foodCollected,
    farFoodCollected: sim.farFoodCollected,
    paintSupply: sim.paintSupply,
    paintMax: PAINT_SUPPLY_MAX,
    ants,
    pheroIndex: phero.index,
    pheroValue: phero.value,
    pheroPainted: phero.painted,
  };
  post(message, [ants.buffer, phero.index.buffer, phero.value.buffer, phero.painted.buffer]);
}

function boot(
  seed: number,
  dug: number[],
  queen: [number, number, number] | null,
  foodCollected = 0,
  farFoodCollected = 0,
  tick = 0,
  paintSupply = 120,
  pheroIndex: number[] = [],
  pheroValue: number[] = [],
  pheroPainted: number[] = [],
): void {
  speed = 1;
  acc = 0;
  last = performance.now();
  sim = new Simulation({ seed });
  if (dug.length > 0) sim.excavateMany(dug);
  if (queen) sim.placeQueen(queen[0], queen[1], queen[2]);
  sim.restoreFood(foodCollected, farFoodCollected);
  sim.restoreProgress(tick, paintSupply, pheroIndex, pheroValue, pheroPainted);
  const solid = new Uint8Array(sim.solid);
  post(
    {
      type: 'ready',
      solid,
      queen: sim.queen ? [sim.queen.x, sim.queen.y, sim.queen.z] : null,
      foodCollected: sim.foodCollected,
      seed: sim.seed,
    },
    [solid.buffer],
  );
  postSnapshot();
}

function handle(msg: InMsg): void {
  if (msg.type === 'init') {
    boot(
      msg.seed,
      msg.dug,
      msg.queen,
      msg.foodCollected ?? 0,
      msg.farFoodCollected ?? 0,
      msg.tick ?? 0,
      msg.paintSupply ?? 120,
      msg.pheroIndex ?? [],
      msg.pheroValue ?? [],
      msg.pheroPainted ?? [],
    );
    return;
  }
  if (msg.type === 'reset') {
    boot(msg.seed, [], null);
    return;
  }
  if (!sim) return;
  if (msg.type === 'dig') {
    const radius = Math.min(2.4, Math.max(0.4, msg.radius || DIG_RADIUS));
    const cells = sim.dig(msg.x, msg.y, msg.z, radius);
    if (cells.length > 0) post({ type: 'digResult', cells });
    return;
  }
  if (msg.type === 'placeQueen') {
    const result = sim.placeQueen(msg.x, msg.y, msg.z);
    post({
      type: 'queenResult',
      ok: result.ok,
      reason: result.reason,
      x: msg.x,
      y: msg.y,
      z: msg.z,
    });
    if (result.ok) postSnapshot();
    return;
  }
  if (msg.type === 'paint') {
    sim.paintStroke(msg.cells, msg.stroke);
    postSnapshot();
    return;
  }
  if (msg.type === 'setSpeed') {
    speed = msg.speed === 4 ? 4 : 1;
  }
}

scope.onmessage = (event) => {
  queue.push(event.data);
};

function loop(): void {
  while (queue.length > 0) {
    const next = queue.shift();
    if (next) handle(next);
  }
  if (sim?.queen) {
    const now = performance.now();
    let dt = now - last;
    last = now;
    if (dt > 200) dt = 200;
    acc += dt * speed;
    const tickMs = 1000 / SIM_HZ;
    let steps = 0;
    const maxSteps = Math.max(2, speed * 2);
    while (acc >= tickMs && steps < maxSteps) {
      sim.tick();
      if (sim.autoDug.length > 0) post({ type: 'digResult', cells: sim.autoDug.slice(), widened: sim.colonyWidened });
      acc -= tickMs;
      steps++;
    }
    if (steps === maxSteps && acc > tickMs) acc = 0;
    if (steps > 0) postSnapshot();
  } else {
    last = performance.now();
  }
  setTimeout(loop, 16);
}

loop();
