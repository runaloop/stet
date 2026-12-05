import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, mock, spyOn, test } from "bun:test";
import { diagramFences } from "../../web/lib/message-diagrams.ts";

const fence = (source: string) => ["```mermaid", source, "```"].join("\n");

test("recognizes Markdown Mermaid fences and leaves the surrounding text at its original offsets", () => {
  const backticks = "````MeRmAiD extra\r\nsequenceDiagram\r\n  A->>B: Привет\r\n`````";
  const tildes = "~~~ mermaid\r  flowchart TD\r  A --> B\r~~~";
  const text = `before\r\n  ${backticks}\r\nafter\r\n${tildes}\r\nlast`;
  const [a, b] = diagramFences(text);
  expect(a).toMatchObject({ closed: true, source: "sequenceDiagram\nA->>B: Привет\n" });
  expect(b).toMatchObject({ closed: true, source: "  flowchart TD\n  A --> B\n" });
  expect(text.slice(a!.start, a!.end)).toBe(backticks);
  expect(text.slice(a!.end, b!.start)).toBe("\r\nafter\r\n");
  expect(text.slice(b!.start, b!.end)).toBe(tildes);
});

test("uses the Markdown block boundaries for quotes, lists, incomplete fences and literal examples", () => {
  expect(diagramFences("> ```mermaid\n> graph TD\n> ```")[0]).toMatchObject({ closed: true, source: "graph TD\n" });
  expect(diagramFences("- ~~~ mermaid\n  graph TD\n  ~~~")[0]).toMatchObject({ closed: true, source: "graph TD\n" });
  expect(diagramFences("```mermaid\ngraph TD\n``\n")[0]).toMatchObject({ closed: false, source: "graph TD\n``\n" });
  expect(diagramFences(["````markdown", fence("graph TD"), "````"].join("\n"))).toEqual([]);
  expect(diagramFences(["~~~text", fence("graph TD"), "~~~"].join("\n"))).toEqual([]);
  expect(diagramFences("inline ```mermaid and ``` here\n\n    ```mermaid\n    graph TD\n    ```")).toEqual([]);
});

test("shows inert, zoomable diagrams in Body and keeps source for pending or failed renders", async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:4000/" });
  const { render } = await import("preact");
  const { Body } = await import("../../web/components/Bits.tsx");
  const { default: mermaid } = await import("mermaid");
  const realRender = mermaid.render;
  const initialize = spyOn(mermaid, "initialize");
  const pending = new Map<string, PromiseWithResolvers<Awaited<ReturnType<typeof realRender>>>>();
  const calls = spyOn(mermaid, "render").mockImplementation((id, source, target) => {
    expect(target?.isConnected).toBe(true);
    expect(target instanceof HTMLElement && target.inert).toBe(true);
    if (source.includes("broken")) return realRender(id, source, target);
    const result = Promise.withResolvers<Awaited<ReturnType<typeof realRender>>>();
    pending.set(source.trim(), result);
    return result.promise;
  });
  const bindFunctions = mock(() => {});
  const resolve = (source: string, label: string) => pending.get(source)!.resolve({
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 100"><text>${label}</text></svg>`,
    diagramType: "sequence",
    bindFunctions,
  });
  const tick = () => new Promise((done) => setTimeout(done, 75));
  const host = document.body.appendChild(document.createElement("div"));
  const a = "sequenceDiagram\n  A->>B: first";
  const b = "sequenceDiagram\n  A->>B: other";
  const c = "sequenceDiagram\n  A->>B: stale";
  const invalid = "sequenceDiagram\n  !broken";
  const custom = "---\nconfig:\n  securityLevel: loose\n---\nsequenceDiagram\n  A->>B: Hello";
  const directive = '%%{init: {"securityLevel": "loose"}}%%\nsequenceDiagram\n  A->>B: Hello';
  const body = (source: string) => <Body text={[
    "Before `literal`.",
    "```ts\nsource.ts:3\n```",
    fence(source),
    fence(b),
    fence(invalid),
    fence(custom),
    fence(directive),
    "After",
  ].join("\n")} fileLink={(ref) => <a href={`/file/${ref.path}`}>{ref.text}</a>} />;
  try {
    render(body(c), host);
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain(c);
    expect(host.querySelector("code")?.textContent).toBe("literal");
    expect(host.querySelector("pre a")?.getAttribute("href")).toBe("/file/source.ts");
    await tick();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: "strict", startOnLoad: false, htmlLabels: false }));
    expect(calls.mock.calls.map(([, source]) => source.trim())).toEqual([c, b, invalid]);

    render(body(a), host);
    await tick();
    expect(host.textContent).toContain(a);
    resolve(b, "Другой");
    resolve(a, "Первый");
    resolve(c, "Stale");
    await tick();

    const images = [...host.querySelectorAll("img")];
    expect(images.map((img) => decodeURIComponent(img.getAttribute("src")!))).toEqual([
      expect.stringContaining("Первый"), expect.stringContaining("Другой"),
    ]);
    expect(images[0]!.getAttribute("width")).toBe("640");
    expect(host.querySelector("svg")).toBeNull();
    expect(bindFunctions).not.toHaveBeenCalled();
    expect(host.textContent).toContain(invalid);
    expect(host.textContent).toContain(custom);
    expect(host.textContent).toContain(directive);
    expect(host.textContent).toContain("After");
    expect(new Set(calls.mock.calls.map(([id]) => id)).size).toBe(calls.mock.calls.length);
    expect(document.querySelector(".body-diagram-render")).toBeNull();

    const button = host.querySelector("button")!;
    expect(button.getAttribute("aria-pressed")).toBe("false");
    const shortcut = mock(() => {});
    const activate = mock(() => {});
    host.addEventListener("keydown", shortcut);
    button.addEventListener("click", activate);
    for (const [key, pressed, total] of [["Enter", "true", 1], [" ", "false", 2]] as const) {
      for (const repeat of [false, true]) {
        const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
        button.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      }
      await tick();
      expect(button.getAttribute("aria-pressed")).toBe(pressed);
      expect(activate).toHaveBeenCalledTimes(total);
    }
    expect(shortcut).not.toHaveBeenCalled();
    host.removeEventListener("keydown", shortcut);
    button.removeEventListener("click", activate);
    button.click();
    await tick();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.parentElement?.classList.contains("full-size")).toBe(true);
    button.click();
    await tick();
    expect(button.getAttribute("aria-pressed")).toBe("false");

    images[0]!.dispatchEvent(new Event("error"));
    await tick();
    expect(host.textContent).toContain(a);
    expect(host.querySelectorAll("img")).toHaveLength(1);

    render(body(c), host);
    await tick();
    render(null, host);
    resolve(c, "Unmounted");
    await tick();
    expect(host.children).toHaveLength(0);
    expect(document.querySelector(".body-diagram-render")).toBeNull();
  } finally {
    render(null, host);
    host.remove();
    calls.mockRestore();
    initialize.mockRestore();
    await GlobalRegistrator.unregister();
  }
});
