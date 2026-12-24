// tree-fixture: ts-util
export interface Point {
  x: number;
  y: number;
}

export type Pair = [number, number];

export const ORIGIN: Point = { x: 0, y: 0 };

export function helper(n: number): number {
  return n * 2;
}

export const twice = (n: number): number => helper(n) + helper(n);

export class Box {
  readonly at: Point;
  constructor(at: Point = ORIGIN) {
    this.at = at;
  }
  area(other: Point): number {
    return Math.abs(other.x - this.at.x) * Math.abs(other.y - this.at.y);
  }
}

export enum Mode { Fast, Slow }

export default function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function localScope() {
  const inner = 1;
  function nested() {
    return inner;
  }
  return nested;
}
