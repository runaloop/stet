import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: false });

export interface DiagramFence {
  start: number;
  end: number;
  source: string;
  closed: boolean;
}

export function diagramFences(text: string): DiagramFence[] {
  if (!/`{3}|~{3}/.test(text)) return [];
  const lines = [...text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)];
  const fences: DiagramFence[] = [];
  for (const token of markdown.parse(text, {})) {
    if (token.type !== "fence" || !token.map) continue;
    const language = markdown.utils.unescapeAll(token.info).trim().split(/\s+/, 1)[0];
    if (language?.toLowerCase() !== "mermaid") continue;
    const [first, after] = token.map;
    const opening = lines[first]!;
    const last = lines[after - 1]!;
    const contentLines = token.content.match(/\n|[^\n]$/g)?.length ?? 0;
    fences.push({
      start: opening.index + opening[0].indexOf(token.markup),
      end: last.index + last[0].trimEnd().length,
      source: token.content,
      closed: contentLines < after - first - 1,
    });
  }
  return fences;
}
