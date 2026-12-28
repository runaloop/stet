import { partsOf } from "./defs.ts";
import type { Engine, Grammar } from "./engine.ts";
import { KNOWN, LANGS, type Lang } from "./langs.ts";
import { NavProblem, describe } from "./problems.ts";
import type { GrammarStatus, NavStatusDto, Problem } from "./types.ts";

export type { GrammarStatus, NavStatusDto };

function probe(engine: Engine, lang: Lang, grammar: Grammar) {
  return engine.parse(grammar, lang.id, "probe", `${lang.title} probe`, new TextEncoder().encode(lang.probe));
}

/** A broken grammar must not start another child on every pointer movement. Keep one result per language. */
export function detectNavigation(getEngine: () => Engine) {
  const checks = new Map<string, { key: string; loads: Promise<boolean> }>();
  return async () => {
    const engine = getEngine();
    const tool = engine.tool();
    if (!tool) return false;
    for (const lang of LANGS) {
      const grammar = engine.grammar(lang.id);
      if (!grammar) continue;
      const key = JSON.stringify([tool, grammar]);
      let check = checks.get(lang.id);
      if (check?.key !== key) {
        const loads = engine.describe(tool).then(async ({ loadsGrammar }) => {
          if (!loadsGrammar) return false;
          await probe(engine, lang, grammar);
          return true;
        }).catch(() => false);
        check = { key, loads };
        checks.set(lang.id, check);
      }
      if (await check.loads) return true;
    }
    return false;
  };
}

/** The tree-sitter of the machine, the directories looked in and what was found in them. */
export async function status(engine: Engine): Promise<NavStatusDto> {
  const found = engine.tool();
  let problem: Problem | null = null;
  let tool: NavStatusDto["tool"] = null;
  if (!found) problem = describe(new NavProblem("no_tool", partsOf(engine)));
  else {
    const ability = await engine.describe(found);
    tool = { path: found, ...ability, asked: engine.asked };
    if (!ability.loadsGrammar) problem = describe(new NavProblem("old_tool", partsOf(engine, { version: ability.version, tool: found })));
  }
  const grammars = await Promise.all(
    LANGS.map(async (lang): Promise<GrammarStatus> => {
      const g = engine.grammar(lang.id);
      const base: GrammarStatus = { language: lang.id, title: lang.title, file: g?.file ?? null, loads: null, error: null };
      if (!g || !tool?.loadsGrammar) return base;
      try {
        await probe(engine, lang, g);
        return { ...base, loads: true };
      } catch (e) {
        return { ...base, loads: false, error: e instanceof NavProblem ? describe(new NavProblem(e.code, { ...partsOf(engine), ...e.parts })).message : String(e) };
      }
    }),
  );
  const seen = new Set<string>();
  const known = KNOWN.flatMap((k) => {
    if (seen.has(k.title)) return [];
    seen.add(k.title);
    return [{ extension: k.extension, title: k.title, grammar: k.grammar, installed: !!engine.grammar(k.grammar) }];
  });
  return { tool, problem, ownDirectory: engine.ownDirectory(), directories: engine.dirs(), grammars, known };
}
