import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forModule } from "../../test/helpers/modules.ts";
import { Engine } from "./engine.ts";
import { definitions, languageOf, namesOnLine } from "./langs.ts";
import { lineStarts, readTree, textOf, type Node } from "./sexpr.ts";
import { fixture, sample, sampleText } from "./stub/tool.ts";

const { describe: built } = forModule("nav");

/**
 * `STET_NAV_REAL=1` runs the tree-sitter of this machine: the tests of this module otherwise answer with trees the
 * CLI printed once, and this says whether the grammars installed print the same trees still.
 */
const real = process.env.STET_NAV_REAL === "1";
const describe = real ? built : (_name: string, body: () => void) =>
  built("the real tree-sitter (STET_NAV_REAL=1)", () => {
    test.skip("set STET_NAV_REAL=1 to run the tree-sitter of this machine against the recorded trees", () => void body);
  });

const SOURCES = readdirSync(join(import.meta.dirname, "fixtures")).filter((f) => !f.endsWith(".tree")).sort();

describe("the real tree-sitter against the recorded trees", () => {
  // the engine removes its directory of copies when its process exits, and the test runner ends the process without
  // telling it: here the directory is the test's, and goes with it
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "stet-nav-real-")));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const engine = new Engine({ tmp });
  const tool = engine.tool();
  const capability = tool ? engine.describe(tool) : null;

  test("a tree-sitter that loads a grammar is installed, or the lookups say why they cannot run", async () => {
    const s = await capability;
    if (!tool || !s?.loadsGrammar) {
      // not a failure of stet: what a machine without the tool is told
      const e = new Engine({ grammars: null });
      expect(e.tool()).toBe(tool);
      console.log(`no tree-sitter that loads a grammar here: ${tool ? `version ${s?.version} at ${tool}` : "none on the PATH"}`);
      return;
    }
    expect(s.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  for (const file of SOURCES) {
    const name = file.slice(0, file.lastIndexOf("."));
    const lang = languageOf(file).lang!;
    // a language whose grammar this machine does not have is not tried
    const grammar = engine.grammar(lang.id);
    test.skipIf(!tool || !grammar)(`${lang.title}: ${file} parses as recorded`, async () => {
      expect((await capability)?.loadsGrammar).toBe(true);
      const bytes = sample(name);
      const { tree } = await engine.parse(grammar!, lang.id, `real:${file}`, file, bytes);
      const recorded = readTree(fixture(`${name}.tree`), lineStarts(bytes));
      // what the rules read is what matters: the declarations, the names of every line, the imports
      const text = (n: Node) => textOf(bytes, n);
      const of = (root: Node) => ({
        declarations: definitions(root, lang, text),
        imports: lang.imports(root, text),
        names: Array.from({ length: sampleText(name).split("\n").length }, (_, i) => namesOnLine(root, lang, i + 1, text)),
      });
      expect(tree.errors).toBe(recorded.errors);
      expect(of(tree.root!)).toEqual(of(recorded.root!));
      // the tree itself, node for node
      const shape = (n: Node): unknown => [n.kind, n.field ?? null, n.sl, n.sc, n.el, n.ec, n.children.map(shape)];
      expect(shape(tree.root!)).toEqual(shape(recorded.root!));
    });
  }
});
