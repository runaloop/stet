// tree-fixture: ts-locals
import { helper } from "./util.ts";

/** Locals of every kind: what a line binds, against what it only uses. */
export function outer(n: number, items: number[]): number {
  const twice = helper(n);
  let sum = twice,
    more = 2;
  for (const item of items) sum += item;
  try {
    sum = load(sum);
  } catch (err) {
    log(err);
  }
  const { a, b: c, d = fallback } = obj;
  const [e, f = g] = arr;
  return sum + more + a + c + d + e + f;
}
