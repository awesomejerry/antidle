/** 4-connected cells from one floor cell to another, inclusive. */
export function paintLine(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y: number,
): Array<[number, number, number]> {
  const cells: Array<[number, number, number]> = [];
  let x = x0;
  let z = z0;
  cells.push([x, y, z]);
  while (x !== x1 || z !== z1) {
    if (x !== x1 && (z === z1 || Math.abs(x1 - x) >= Math.abs(z1 - z))) x += x < x1 ? 1 : -1;
    else z += z < z1 ? 1 : -1;
    cells.push([x, y, z]);
  }
  return cells;
}
