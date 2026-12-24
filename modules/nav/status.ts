import { partsOf } from "./defs.ts";
import type { Engine } from "./engine.ts";
import { KNOWN, LANGS } from "./langs.ts";
import { NavProblem, describe } from "./problems.ts";
import type { GrammarStatus, NavStatusDto, Problem } from "./types.ts";

export type { GrammarStatus, NavStatusDto };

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
        await engine.parse(g, lang.id, "probe", `${lang.title} probe`, new TextEncoder().encode(lang.probe));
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
