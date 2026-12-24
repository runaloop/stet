import { expect } from "bun:test";
import { forModule } from "../../test/helpers/modules.ts";
import { fixture, sample } from "./stub/tool.ts";
import { lineStarts, readTree, textOf, walk, type Node } from "./sexpr.ts";

const { describe, test } = forModule("nav");

/** The tree the real CLI printed for a sample, read against the sample's bytes. */
const treeOf = (name: string) => readTree(fixture(`${name}.tree`), lineStarts(sample(name)));

/** The first node of a kind whose `name` field spells `name`. */
function named(root: Node, bytes: Uint8Array, kind: string, name: string): Node | undefined {
  let hit: Node | undefined;
  walk(root, (n) => {
    const field = n.children.find((c) => c.field === "name");
    if (n.kind === kind && field && textOf(bytes, field) === name && !hit) hit = n;
  });
  return hit;
}

describe("the reader of what the CLI prints", () => {
  test("a tree whole: kinds, fields, and places as lines, byte columns and byte offsets", () => {
    const bytes = sample("ts-util");
    const tree = treeOf("ts-util");
    expect(tree.errors).toBe(0);
    expect(tree.root?.kind).toBe("program");
    // every exported declaration comes in its export statement; the one that is not stands on its own
    expect(tree.root?.children.map((c) => c.kind)).toEqual(["comment", ...Array<string>(8).fill("export_statement"), "function_declaration"]);
    const helper = named(tree.root!, bytes, "function_declaration", "helper");
    // lines 11 to 13 of the file, which are 10 to 12 here
    // after `export `, which belongs to the statement around it
    expect(helper && [helper.sl, helper.sc, helper.el, helper.ec]).toEqual([10, 7, 12, 1]);
    expect(helper?.parent?.kind).toBe("export_statement");
    expect(textOf(bytes, helper!)).toBe("function helper(n: number): number {\n  return n * 2;\n}");
    const name = helper?.children.find((c) => c.field === "name");
    expect(name && [name.kind, name.field, name.sl, name.sc, name.parent]).toEqual(["identifier", "name", 10, 16, helper]);
  });

  test("a file that does not parse whole is a tree still: what the parser gave up on is counted, the summary line after the tree is not read", () => {
    const bytes = sample("ts-broken");
    const text = fixture("ts-broken.tree");
    expect(text.trimEnd().split("\n").at(-1)).toContain("\tParse:");
    const tree = readTree(text, lineStarts(bytes));
    expect(tree.errors).toBe(3);
    expect(tree.root?.kind).toBe("program");
    expect(tree.root?.children.map((c) => c.kind)).toEqual(["comment", "ERROR"]);
    // the class after the broken lines sits in the error node, whole
    const after = named(tree.root!, bytes, "class", "After");
    expect(after && [after.sl, after.sc, after.el]).toEqual([5, 7, 9]);
    expect(textOf(bytes, after!)).toContain("size(): number");
  });

  test("a token the parser missed is a node of two words, at the place it is missing", () => {
    // what the CLI printed for `int main() {\\n  return 1\\n}` with the C grammar
    const text = '(translation_unit [0, 0] - [3, 0]\n  (function_definition [0, 0] - [2, 1]\n    type: (primitive_type [0, 0] - [0, 3])\n    body: (compound_statement [0, 11] - [2, 1]\n      (return_statement [1, 2] - [1, 10]\n        (number_literal [1, 9] - [1, 10])))))\nm.c\tParse:    0.51 ms\t   51 bytes/ms\t(MISSING ";" [1, 10] - [1, 10])\n';
    const tree = readTree(text, [0, 11, 21]);
    // the missing semicolon is not printed in the tree, only named in the summary: the tree has no error of its own
    expect(tree.errors).toBe(0);
    expect(tree.root?.children[0]?.children.map((c) => c.field)).toEqual(["type", "body"]);
    // a missing bracket is in quotes, or it would close the node; a quote in quotes is escaped. No sample here made
    // the CLI print these: the forms are the CLI's, as its reader takes them
    const q = '"';
    const printed = ["(module [0, 0] - [1, 0]", `  (MISSING ${q})${q} [0, 6] - [0, 6])`, `  (MISSING ${q}\\${q}${q} [0, 8] - [0, 8])`, `  (UNEXPECTED ${q}\\n${q} [0, 9] - [0, 9]))`, ""].join("\n");
    const missing = readTree(printed, [0, 12]);
    expect(missing.errors).toBe(3);
    expect(missing.root?.children.map((c) => [c.kind, c.sl, c.sc, c.start, c.end])).toEqual([
      [`MISSING ${q})${q}`, 0, 6, 6, 6],
      [`MISSING ${q}\\${q}${q}`, 0, 8, 8, 8],
      [`UNEXPECTED ${q}\\n${q}`, 0, 9, 9, 9],
    ]);
  });

  test("every node is walked once, and its parents lead up to the root", () => {
    const tree = treeOf("py-shapes");
    let count = 0;
    walk(tree.root!, (n) => {
      count++;
      let top: Node = n;
      while (top.parent) {
        expect(top.parent.children.includes(top)).toBe(true);
        top = top.parent;
      }
      expect(top === tree.root).toBe(true);
    });
    expect(count).toBeGreaterThan(20);
    expect(textOf(sample("py-shapes"), tree.root!)).toBe(fixture("py-shapes.py"));
  });
});
