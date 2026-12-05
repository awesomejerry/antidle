import { BoxGeometry, BufferGeometry, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function part(geometry: BufferGeometry): BufferGeometry {
  return geometry;
}

/** Low-poly worker facing +Z, feet near y = 0. */
export function createAntGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];

  const abdomen = new SphereGeometry(0.15, 8, 6);
  abdomen.scale(0.86, 0.7, 1.2);
  abdomen.translate(0, 0.16, -0.2);
  parts.push(abdomen);

  const thorax = new SphereGeometry(0.1, 8, 6);
  thorax.scale(0.9, 0.78, 1.05);
  thorax.translate(0, 0.155, 0.02);
  parts.push(thorax);

  const head = new SphereGeometry(0.09, 8, 6);
  head.scale(0.95, 0.86, 1);
  head.translate(0, 0.15, 0.2);
  parts.push(head);

  const places: Array<[number, number]> = [
    [-1, -0.08],
    [1, -0.08],
    [-1, 0.02],
    [1, 0.02],
    [-1, 0.12],
    [1, 0.12],
  ];
  for (const [side, z] of places) {
    const leg = new BoxGeometry(0.2, 0.03, 0.035);
    leg.translate(side * 0.16, 0.07, z);
    leg.rotateZ(side * 0.45);
    parts.push(leg);
  }

  for (const side of [-1, 1]) {
    const antenna = new BoxGeometry(0.02, 0.02, 0.16);
    antenna.translate(side * 0.05, 0.2, 0.32);
    antenna.rotateY(side * 0.4);
    antenna.rotateX(0.5);
    parts.push(antenna);
  }

  const merged = mergeGeometries(parts.map(part), false);
  for (const geometry of parts) geometry.dispose();
  if (!merged) throw new Error('Failed to build ant geometry');
  merged.computeBoundingSphere();
  return merged;
}
