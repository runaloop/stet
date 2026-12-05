import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

let renderer: Promise<(typeof import("mermaid"))["default"]> | undefined;
let nextDiagram = 0;

function loadRenderer() {
  return renderer ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      htmlLabels: false,
      theme: "neutral",
      fontFamily: "system-ui, sans-serif",
    });
    return mermaid;
  }).catch((error: unknown) => {
    renderer = undefined;
    throw error;
  });
}

function canRender(source: string): boolean {
  // Keep the site configuration in effect. Mermaid also accepts config in frontmatter and directives.
  return source.length <= 50_000 && !source.trimStart().startsWith("---") && !source.includes("%%{");
}

interface DiagramImage {
  source: string;
  url: string;
  width: number | undefined;
}

export function MessageDiagram({ source, children }: { source: string; children: ComponentChildren }) {
  const [image, setImage] = useState<DiagramImage>();
  const [fullSize, setFullSize] = useState(false);
  useEffect(() => {
    setFullSize(false);
    if (!canRender(source)) return;
    let active = true;
    void loadRenderer().then(async (mermaid) => {
      if (!active) return;
      const target = document.createElement("div");
      target.className = "body-diagram-render";
      target.inert = true;
      target.setAttribute("aria-hidden", "true");
      document.body.append(target);
      try {
        const { svg } = await mermaid.render(`stet-diagram-${++nextDiagram}`, source, target);
        if (!active) return;
        const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
        if (root.localName !== "svg") return;
        const width = Number(root.getAttribute("viewBox")?.trim().split(/\s+/)[2]);
        setImage({ source, url: `data:image/svg+xml,${encodeURIComponent(svg)}`, width: width > 0 && Number.isFinite(width) ? Math.ceil(width) : undefined });
      } finally {
        target.remove();
      }
    }).catch(() => {
      // The original source is already displayed.
    });
    return () => { active = false; };
  }, [source]);

  if (!image || image.source !== source) return <>{children}</>;
  return <div class={`body-diagram${fullSize ? " full-size" : ""}`}>
    <button
      type="button"
      aria-label="Show Mermaid diagram at full size"
      aria-pressed={fullSize}
      onClick={() => setFullSize((value) => !value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) event.currentTarget.click();
      }}
    >
      <img src={image.url} width={image.width} alt="Mermaid diagram" onError={() => setImage(undefined)} />
    </button>
  </div>;
}
