// tree-fixture: ts-app
import distance, { Box, helper, Mode, ORIGIN, type Pair } from "./util.ts";
import { format } from "../lib/format.js";

export function main(n: number, label: string = "x"): string {
  const box = new Box(ORIGIN);
  const twice = helper(n);
  const d = distance(ORIGIN, { x: twice, y: 1 });
  return format(`${label} ${Mode.Fast}: ${d} ${box.area({ x: 1, y: 2 })}`);
}
