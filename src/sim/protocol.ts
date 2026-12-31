import type { QueenReject } from './simulation';

export type InMsg =
  | {
      type: 'init';
      seed: number;
      dug: number[];
      queen: [number, number, number] | null;
      foodCollected?: number;
      farFoodCollected?: number;
      tick?: number;
      paintSupply?: number;
      pheroIndex?: number[];
      pheroValue?: number[];
      pheroPainted?: number[];
    }
  | { type: 'dig'; x: number; y: number; z: number; radius: number }
  | { type: 'placeQueen'; x: number; y: number; z: number }
  | { type: 'paint'; cells: Array<[number, number, number]>; stroke: number }
  | { type: 'setSpeed'; speed: number }
  | { type: 'reset'; seed: number };

export interface SnapshotMsg {
  type: 'snapshot';
  tick: number;
  simSeconds: number;
  foodCollected: number;
  farFoodCollected: number;
  paintSupply: number;
  paintMax: number;
  ants: Float32Array;
  pheroIndex: Uint32Array;
  pheroValue: Float32Array;
  pheroPainted: Float32Array;
}

export type OutMsg =
  | {
      type: 'ready';
      solid: Uint8Array;
      queen: [number, number, number] | null;
      foodCollected: number;
      seed: number;
    }
  | { type: 'digResult'; cells: number[]; widened?: boolean }
  | {
      type: 'queenResult';
      ok: boolean;
      reason?: QueenReject;
      x: number;
      y: number;
      z: number;
    }
  | SnapshotMsg;
