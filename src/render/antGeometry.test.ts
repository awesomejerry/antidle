import { describe, expect, it } from 'vitest';
import { AntPart, createFoodMorselGeometry, createQueenRig, createWorkerRig } from './antGeometry';

function partsOf(geometry: { getAttribute: (name: string) => { count: number; getX: (i: number) => number } | undefined }): Set<number> {
  const attr = geometry.getAttribute('aPart');
  const parts = new Set<number>();
  if (!attr) return parts;
  for (let i = 0; i < attr.count; i++) parts.add(Math.round(attr.getX(i)));
  return parts;
}

describe('ant geometry', () => {
  it('builds a worker with segmented body, six legs, antennae, and mandibles', () => {
    const worker = createWorkerRig();
    expect(worker.geometry.getAttribute('position').count).toBeGreaterThan(400);
    expect(worker.geometry.getAttribute('color')).toBeTruthy();
    expect(worker.geometry.getAttribute('aPivot')).toBeTruthy();
    const parts = partsOf(worker.geometry);
    for (const part of [
      AntPart.Body,
      AntPart.LegL1,
      AntPart.LegR1,
      AntPart.LegL2,
      AntPart.LegR2,
      AntPart.LegL3,
      AntPart.LegR3,
      AntPart.AntennaL,
      AntPart.AntennaR,
      AntPart.MandibleL,
      AntPart.MandibleR,
    ]) {
      expect(parts.has(part)).toBe(true);
    }
    expect(worker.length).toBeGreaterThan(0.35);
    expect(worker.length).toBeLessThan(0.7);
    expect(worker.height).toBeGreaterThan(0.1);
    expect(worker.mouth.z).toBeGreaterThan(0.12);
    worker.geometry.dispose();
  });

  it('builds a queen that is clearly larger and has a breathing gaster part', () => {
    const worker = createWorkerRig();
    const queen = createQueenRig();
    expect(queen.length).toBeGreaterThan(worker.length * 1.45);
    expect(partsOf(queen.geometry).has(AntPart.Gaster)).toBe(true);
    expect(queen.geometry.getAttribute('position').count).toBeGreaterThan(worker.geometry.getAttribute('position').count);
    worker.geometry.dispose();
    queen.geometry.dispose();
  });

  it('builds a small food morsel', () => {
    const food = createFoodMorselGeometry();
    food.computeBoundingSphere();
    expect(food.boundingSphere?.radius ?? 1).toBeLessThan(0.06);
    food.dispose();
  });
});
