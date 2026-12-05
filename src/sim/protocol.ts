import type { QueenReject } from './simulation';

export type InMsg =
  | { type: 'init'; seed: number; dug: number[]; queen: [number, number, number] | null }
  | { type: 'dig'; x: number; y: number; z: number; radius: number }
  | { type: 'placeQueen'; x: number; y: number; z: number }
  | { type: 'setSpeed'; speed: number }
  | { type: 'reset'; seed: number };

export interface SnapshotMsg {
  type: 'snapshot';
  tick: number;
  simSeconds: number;
  foodCollected: number;
  ants: Float32Array;
  pheroIndex: Uint32Array;
  pheroValue: Float32Array;
}

export type OutMsg =
  | {
      type: 'ready';
      solid: Uint8Array;
      queen: [number, number, number] | null;
      foodCollected: number;
      seed: number;
    }
  | { type: 'digResult'; cells: number[] }
  | {
      type: 'queenResult';
      ok: boolean;
      reason?: QueenReject;
      x: number;
      y: number;
      z: number;
    }
  | SnapshotMsg;
