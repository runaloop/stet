import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { CommentDto, ThreadDetail } from "../../src/core/types.ts";
import { parseHash } from "../../src/ui/route.ts";
import { thread } from "../helpers/threads.ts";

const realFetch = globalThis.fetch;
GlobalRegistrator.register({ url: "http://127.0.0.1:4000/" });
(globalThis as { __STET_NO_WORKERS?: boolean }).__STET_NO_WORKERS = true;
const calls: string[] = [];
let respond: ((url: string, init?: RequestInit) => Response | null) | null = null;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push(`${init?.method ?? "GET"} ${url}`);
  const own = respond?.(url, init);
  if (own) return own;
  if (url.includes("/resolve")) return new Promise<Response>(() => {});
  if (url.startsWith("/api/blob")) {
    const sha = new URL(url, "http://x").searchParams.get("sha");
    return Response.json({ sha, path: "src/a.kt", exists: true, binary: false, contents: sha === "s0" ? "a\nb\nc\nd\n" : "a\nB!\nc\nd\n" });
  }
  return Response.json({ ok: true });
}) as typeof fetch;

const { render } = await import("preact");
const state = await import("../../web/state.ts");
const { ThreadTree } = await import("../../web/views/ThreadTree.tsx");
const { ThreadDetailView } = await import("../../web/views/ThreadDetail.tsx");
const { handleKey } = await import("../../web/keys.ts");

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeAll(() => {
  state.reviewId.value = 1;
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
  globalThis.fetch = realFetch;
});

function key(k: string): boolean {
  return handleKey(new KeyboardEvent("keydown", { key: k }));
}

describe("thread tree", () => {
  for (const previous of ["files", "search"] as const) {
    test(`opening a thread from the tree replaces its remembered ${previous} tab with Threads`, async () => {
      const { sideTab } = await import("../../web/compare.ts");
      const savedRoute = state.route.peek();
      state.threads.value = [thread({ id: 3, path: "src/a.kt" })];
      state.route.value = { name: "thread", id: 3 };
      sideTab.value = previous;
      state.route.value = { name: "compare", from: "base", to: "1" };
      sideTab.value = "threads";
      const host = document.createElement("div");
      document.body.appendChild(host);
      try {
        render(<ThreadTree />, host);
        const a = host.querySelector<HTMLAnchorElement>(".thread-row a")!;
        const modified = new MouseEvent("click", { button: 0, ctrlKey: true, bubbles: true, cancelable: true });
        a.dispatchEvent(modified);
        expect(modified.defaultPrevented).toBe(false);
        expect(state.route.value.name).toBe("compare");
        state.route.value = { name: "thread", id: 3 };
        expect(sideTab.value as string).toBe(previous);
        state.route.value = { name: "compare", from: "base", to: "1" };

        a.click();
        // The app updates the route from the hashchange event.
        state.route.value = parseHash(location.hash);
        expect(state.route.value).toEqual({ name: "thread", id: 3 });
        expect(sideTab.value).toBe("threads");
        state.route.value = { name: "compare", from: "base", to: "1" };
        expect(sideTab.value).toBe("threads");
      } finally {
        render(null, host);
        host.remove();
        state.route.value = { name: "thread", id: 3 };
        sideTab.value = "threads";
        state.route.value = savedRoute;
      }
      await tick();
    });
  }

  test("lists threads grouped by file with badges, and opens one on click", async () => {
    state.threads.value = [
      thread({ id: 1, path: "src/a.kt", range: { start: 10, end: 12 }, unread: true, needsReply: "reviewer", title: "Bug here" }),
      thread({ id: 2, path: "src/b.kt", title: "Rename", draft: true }),
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadTree />, host);
    const groups = [...host.querySelectorAll(".file-group h3 .file-name")].map((e) => e.textContent);
    expect(groups).toEqual(["a.kt", "b.kt"]);
    const first = host.querySelector(".thread-row")!;
    expect(first.classList.contains("unread")).toBe(true);
    expect(first.textContent).toContain("your turn");
    expect(host.textContent).toContain("draft");
    (first.querySelector("a") as HTMLAnchorElement).click();
    expect(location.hash).toBe("#/thread/1");
    render(null, host);
  });
});

describe("publication consent", () => {
  test("actions start unchecked; consent names the exact plan revision and a changed plan clears the choice", async () => {
    const { PublicationCard } = await import("../../web/components/Publication.tsx");
    const before = { status: state.status.peek(), drafts: state.drafts.peek(), review: state.reviewId.peek() };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const consent: unknown[] = [];
    let view = {
      plan: { id: "plan-one", review: 1, version: 2, versionId: 11, digest: "digest-one", source: "index", ref: "refs/heads/feature", head: "abcdef012345",
        commit: { message: "Fix the queue\n", author: { name: "Author", email: "author@example.com" }, committer: { name: "Publisher", email: "publisher@example.com" } } },
      grant: null, paused: false, receipts: [], decision: { allowed: false, revision: 7, blockers: [{ code: "no_grant", message: "No permission", remedy: "Review the plan." }] },
    };
    respond = (url, init) => {
      if (url.startsWith("/api/publication?") && !init?.method?.startsWith("POST")) return Response.json(view);
      if (url.endsWith("/authorize")) { consent.push(JSON.parse(String(init?.body))); return Response.json({ id: "grant-one" }); }
      return null;
    };
    state.reviewId.value = 1;
    state.status.value = { latest: { number: 2 }, lastSeq: 1 } as never;
    state.drafts.value = [];
    try {
      render(<PublicationCard />, host);
      await tick(60);
      const button = () => host.querySelector<HTMLButtonElement>(".btn.approve")!;
      const box = () => host.querySelector<HTMLInputElement>(".publication-scope input")!;
      expect(box().checked).toBe(false);
      expect(button().disabled).toBe(true);
      expect(host.textContent).toContain("Local checks");
      expect(host.textContent).toContain("Fix the queue");
      box().click();
      await tick();
      expect(button().disabled).toBe(false);
      const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      button().dispatchEvent(enter);
      await tick(60);
      expect(enter.defaultPrevented).toBe(true);
      expect(consent).toEqual([{ expected: { digest: "digest-one", versionId: 11, revision: 7 }, actions: ["commit"] }]);
      expect(box().checked).toBe(false);
      box().click();
      await tick();
      view = { ...view, plan: { ...view.plan, digest: "digest-two", id: "plan-two" } };
      state.status.value = { latest: { number: 2 }, lastSeq: 2 } as never;
      await tick(60);
      expect(box().checked).toBe(false);
      expect(button().disabled).toBe(true);
      expect(consent).toHaveLength(1);
    } finally {
      render(null, host); host.remove(); respond = null;
      state.status.value = before.status; state.drafts.value = before.drafts; state.reviewId.value = before.review;
    }
  });
});

describe("thread detail", () => {
  const detail: ThreadDetail = {
    thread: thread({ id: 7, path: "src/a.kt", range: { start: 2, end: 2 }, title: "Why?" }),
    comments: [
      { id: 1, threadId: 7, parentId: null, role: "reviewer", author: "alice", body: "Why `B`?", intent: null, draft: false, snapshot: "s0", version: 1, createdAt: "2026-09-23T00:00:00Z", updatedAt: null, step: 0, unread: false },
      { id: 2, threadId: 7, parentId: 1, role: "agent", author: "claude", body: "Fixed.", intent: "fixed", draft: false, snapshot: "s1", version: 1, createdAt: "2026-09-23T00:01:00Z", updatedAt: null, step: 1, unread: false },
      { id: 3, threadId: 7, parentId: 2, role: "reviewer", author: "alice", body: "Thanks", intent: null, draft: true, snapshot: "s1", version: 2, createdAt: "2026-09-23T00:02:00Z", updatedAt: null, step: 1, unread: false },
    ],
    events: [],
    timeline: [
      { index: 0, kind: "anchor", label: "v1", sha: "s0", version: 1, state: "ok", method: "identity", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [1] },
      { index: 1, kind: "version", label: "v2", sha: "s1", version: 2, state: "changed", method: "boundary", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [2, 3] },
    ],
    code: { then: { sha: "s0", path: "src/a.kt", start: 2, end: 2, firstLine: 1, lines: ["a", "b", "c"] }, now: null, interdiff: null },
  };

  test("renders the timeline and the nested conversation, and keys drive it", async () => {
    state.route.value = { name: "thread", id: 7 };
    state.detail.value = detail;
    state.selectedStep.value = null;
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadDetailView id={7} />, host);
    await tick();
    const steps = [...host.querySelectorAll(".timeline .step")];
    expect(steps.map((s) => s.querySelector(".step-label")!.textContent)).toEqual(["v1", "v2"]);
    expect(steps[1]!.classList.contains("selected")).toBe(true);
    const depth = [...host.querySelectorAll(".comment")].map((c) => [c.querySelector(".author")!.textContent, c.className.match(/depth-(\d)/)![1]]);
    expect(depth).toEqual([["alice", "0"], ["claude", "1"], ["alice", "2"]]);
    expect(host.querySelector(".body code")!.textContent).toBe("B");
    expect(host.textContent).toContain("discard");

    expect(key("[")).toBe(true);
    await tick();
    expect(host.querySelectorAll(".timeline .step")[0]!.classList.contains("selected")).toBe(true);
    expect(key("t")).toBe(true);
    expect(state.codeMode.value).toBe("then");
    calls.length = 0;
    expect(key("x")).toBe(true);
    expect(calls).toEqual(["POST /api/threads/7/resolve?review=1"]);
    render(null, host);
  });

  test("replacement identifies the original and selected versions, including the single-version view", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    state.route.value = { name: "thread", id: 7 };
    state.detail.value = detail;
    state.selectedStep.value = null;
    state.codeMode.value = "diff";
    try {
      render(<ThreadDetailView id={7} />, host);
      await tick(80);
      expect(host.querySelector('[data-code-state="replaced"]')!.textContent).toContain("The commented code is no longer present in v2");
      expect(host.querySelector('.thread-msgs')!.firstElementChild!.classList.contains('thread-code-notice')).toBe(true);
      expect(host.querySelector('.code-area .thread-code-notice')).toBeNull();
      expect(host.querySelector('[data-side="old"]')!.textContent).toContain("v1 · original commented code");
      expect(host.querySelector('[data-side="new"]')!.textContent).toContain("v2 · selected version");
      host.querySelector<HTMLButtonElement>('[data-code-action="current"]')!.click();
      await tick(80);
      expect(state.codeMode.value as string).toBe("now");
      expect(state.selectedStep.value).toBeNull();
      expect(host.querySelector('[data-code-state="replaced"]')!.textContent).toContain("replaced with different code");
      host.querySelector<HTMLButtonElement>('[data-code-action="removal"]')!.click();
      expect(state.codeMode.value as string).toBe("diff");
      expect(state.diffBase.value).toBe("prev");
      expect(state.selectedStep.value as number | null).toBe(1);
      await tick(80);
      state.codeMode.value = "then";
      await tick(80);
      expect(host.querySelector('[data-code-state="replaced"]')!.textContent).toContain("no longer present in v2");
    } finally { render(null, host); host.remove(); }
  });

  test("partial restoration keeps the discussion open and describes the remaining edit beside its comments", async () => {
    const lines = Array.from({ length: 10 }, (_, i) => `option${i + 1}: ${i + 1}`);
    const original = ["start", ...lines, "end"].join("\n");
    const texts = { "options-original": original, "options-removed": ["start", ...lines.map((_, i) => `replacement${i + 1}: true`), "end"].join("\n"),
      "options-partial": original.replace("option7: 7", "retryLimit: 7"), "options-restored": original };
    respond = (url) => {
      if (!url.startsWith('/api/blob')) return null;
      const sha = new URL(url, 'http://x').searchParams.get('sha')!;
      const contents = texts[sha as keyof typeof texts];
      return contents ? Response.json({ sha, path: 'src/Options.ts', contents, exists: true, binary: false }) : null;
    };
    const d: ThreadDetail = { ...detail, thread: { ...detail.thread, status: 'open', range: { start: 2, end: 11 } },
      timeline: Object.keys(texts).map((sha, i) => ({ ...detail.timeline[0]!, index: i, label: `v${i + 1}`, version: i + 1, sha, path: 'src/Options.ts', range: { start: 2, end: 11 }, state: i === 0 || i === 3 ? 'ok' : 'changed' })) };
    state.route.value = { name: 'thread', id: 7 };
    state.detail.value = d;
    state.selectedStep.value = 2;
    state.codeMode.value = 'diff';
    calls.length = 0;
    const host = document.createElement('div');
    document.body.appendChild(host);
    try {
      render(<ThreadDetailView id={7} />, host);
      await tick(80);
      expect(host.querySelector('.thread-msgs > [data-code-state="partial"]')!.textContent).toContain('1 of 10 original lines changed or removed; 9 remain unchanged');
      expect(host.querySelector('[data-code-state="replaced"]')).toBeNull();
      expect(host.querySelector('[data-code-action="removal"]')).toBeNull();
      host.querySelector<HTMLButtonElement>('[data-code-action="compare"]')!.click();
      expect(state.diffBase.value).toBe('then');
      expect(state.selectedStep.value).toBe(2);
      state.selectedStep.value = 1;
      await tick(80);
      expect(host.querySelector('[data-code-state="replaced"]')).not.toBeNull();
      state.selectedStep.value = 2;
      await tick(80);
      expect(host.querySelector('[data-code-state="partial"]')).not.toBeNull();
      host.querySelector<HTMLButtonElement>('[data-code-action="current"]')!.click();
      await tick(80);
      expect(host.querySelector('.thread-code-notice')).toBeNull();
      expect(state.detail.value!.thread.status).toBe('open');
      expect(calls.some((c) => /^POST .*\/resolve/.test(c))).toBe(false);
    } finally { render(null, host); host.remove(); respond = null; state.detail.value = detail; state.selectedStep.value = null; }
  });

  for (const reason of ["file-deleted", "lines-deleted", "ambiguous", "rewritten"] as const) {
    test(`${reason}: historical code has its own frame, never a current placement, and the discussion stays open`, async () => {
      const host = document.createElement("div");
      document.body.appendChild(host);
      const deleted = reason === "file-deleted" || reason === "lines-deleted";
      const loss = { index: 2, kind: "version" as const, label: "v3", sha: "s2", version: 3, state: "outdated" as const,
        method: null, path: null, range: null, excerpt: null, commentIds: [], reason };
      const d: ThreadDetail = { ...detail, thread: { ...detail.thread, status: "open", anchor: { ...detail.thread.anchor, state: "outdated", path: null, range: null, reason } },
        timeline: [...detail.timeline, loss, { ...loss, index: 3, label: "v4", sha: `current-${reason}`, version: 4, reason: "text-not-found" }], code: { ...detail.code, now: null } };
      respond = (url) => {
        if (url.startsWith('/api/blob') && new URL(url, 'http://x').searchParams.get('sha') === `current-${reason}` && reason === 'file-deleted') return Response.json({ sha: `current-${reason}`, path: 'src/a.kt', exists: false, binary: false, contents: null });
        if (url.startsWith('/api/files')) return Response.json({ paths: ['src/a.kt', 'src/CurrentOptions.kt', 'src/nested/Elsewhere.kt', 'other/Unrelated.kt'] });
        return null;
      };
      state.route.value = { name: "thread", id: 7 };
      state.detail.value = d;
      state.selectedStep.value = null;
      state.codeMode.value = "diff";
      calls.length = 0;
      try {
        render(<ThreadDetailView id={7} />, host);
        await tick(80);
        expect(host.querySelector(".thread-code-notice")!.textContent).toContain(deleted ? "no longer present in v4" : "Cannot locate");
        expect(host.querySelector(".thread-code-notice")!.textContent).toContain("discussion is still open");
        expect(host.querySelector(".thread-code-absent")!.textContent).toContain("v4 · selected version");
        expect(host.querySelector(".historical-code")!.classList.contains(deleted ? "deleted" : "unlocated")).toBe(true);
        expect(host.querySelector('.historical-code [data-side="new"]')).toBeNull();
        expect(host.querySelector(".detail-head .line")!.textContent).toContain("originally L2 at v1");
        if (!deleted) {
          expect(host.querySelector(".thread-code-notice")!.textContent).toContain("Deletion is not confirmed");
          expect(host.querySelector('[data-code-action="removal"]')).toBeNull();
        }
        state.codeMode.value = "now";
        await tick(80);
        expect(host.querySelector('.historical-code')).toBeNull();
        expect(host.querySelector('.thread-current-code')!.getAttribute('data-current-code')).toBe(reason === 'file-deleted' ? 'absent' : 'file');
        if (reason === 'file-deleted') expect([...host.querySelectorAll('.thread-current-files button')].map((e) => e.textContent)).toEqual(['CurrentOptions.kt']);
        state.codeMode.value = "then";
        await tick(80);
        expect(host.querySelector(".historical-code h4")!.textContent).toContain("History · v1");
        if (deleted) {
          expect(host.querySelector('[data-code-action="removal"]')!.textContent).toContain("v2 → v3");
          host.querySelector<HTMLButtonElement>('[data-code-action="removal"]')!.click();
          await tick(80);
          expect(host.querySelector('.thread-code-absent')!.textContent).toContain("v3 · selected version");
          expect(host.querySelector('.historical-code h4')!.textContent).toContain("History · v2");
          host.querySelector<HTMLButtonElement>('[data-code-action="current"]')!.click();
          await tick(80);
          expect(host.querySelector('.thread-code-absent')!.textContent).toContain("v4 · selected version");
          expect(host.querySelector('.historical-code')).toBeNull();
        }
        expect(host.querySelector(".detail-head .head-actions")!.textContent).toContain("Resolve");
        expect(calls.some((c) => /^POST .*\/resolve/.test(c))).toBe(false);
        expect(state.detail.value!.thread.status).toBe("open");
      } finally { render(null, host); host.remove(); respond = null; state.detail.value = detail; state.codeMode.value = "diff"; }
    });
  }

  test("Copy link copies a message permalink with its review; its timestamp is a real link", async () => {
    const copied: string[] = [];
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void copied.push(text) }, configurable: true });
    state.route.value = { name: "thread", id: 7 };
    state.detail.value = detail;
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(<ThreadDetailView id={7} />, host);
      await tick();
      const msg = host.querySelector('.msg[data-id="2"]')!;
      const timestamp = msg.querySelector<HTMLAnchorElement>("a.when")!;
      expect(parseHash(timestamp.getAttribute("href")!)).toEqual({ name: "thread", id: 7, comment: 2, review: 1 });
      const modified = new MouseEvent("click", { button: 0, ctrlKey: true, bubbles: true, cancelable: true });
      timestamp.dispatchEvent(modified);
      expect(modified.defaultPrevented).toBe(false);
      const hash = location.hash;
      msg.querySelector<HTMLButtonElement>(".copy-comment-link")!.click();
      await tick();
      expect(copied).toEqual(["http://127.0.0.1:4000/#/thread/7?comment=2&review=1"]);
      expect(location.hash).toBe(hash);
      expect(state.toast.value?.text).toBe("copied a link to message #2");
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("denied"); } }, configurable: true });
      msg.querySelector<HTMLButtonElement>(".copy-comment-link")!.click();
      await tick();
      expect(state.toast.value?.text).toBe(copied[0]);
    } finally {
      render(null, host);
      host.remove();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  test("a message link waits for the thread, unfolds a nested old reply and follows same-thread link changes", async () => {
    state.route.value = { name: "thread", id: 7, comment: 2 };
    state.detail.value = null;
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(<ThreadDetailView id={7} />, host);
      await tick();
      expect(host.textContent).toContain("loading thread #7");
      state.detail.value = { ...detail, comments: detail.comments.map((c) => ({ ...c, unread: c.id === 3, ...(c.id === 2 ? { body: "An old reply\n".repeat(20) } : {}) })) };
      await tick(100);
      const msg = host.querySelector('.msg[data-id="2"]')!;
      expect(msg.classList.contains("linked")).toBe(true);
      expect(msg.classList.contains("at-cursor")).toBe(true);
      expect(msg.classList.contains("folded")).toBe(false);
      state.route.value = { name: "thread", id: 7, comment: 1 };
      await tick(100);
      expect(host.querySelectorAll(".msg.linked")).toHaveLength(1);
      expect(host.querySelector(".msg.linked")!.getAttribute("data-id")).toBe("1");
      state.route.value = { name: "thread", id: 7, comment: 999 };
      await tick(100);
      expect(host.querySelector(".msg.linked")).toBeNull();
      expect(state.toast.value?.text).toBe("message #999 is not available in this thread");
    } finally {
      render(null, host);
      host.remove();
      state.route.value = { name: "thread", id: 7 };
      state.detail.value = detail;
    }
  });

  test("the conversation goes left of the code and back, remembered with its width; Space u L resets both", async () => {
    const { setWidth } = await import("../../web/components/Splitter.tsx");
    state.route.value = { name: "thread", id: 7 };
    state.detail.value = detail;
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadDetailView id={7} />, host);
    await tick();
    const swappedNow = () => host.querySelector(".detail")!.classList.contains("msgs-left");
    expect(swappedNow()).toBe(false);
    setWidth("msgs", 500);
    (host.querySelector(".msgs-splitter .splitter-swap") as HTMLButtonElement).click();
    await tick();
    expect(swappedNow()).toBe(true);
    expect(localStorage.getItem("stet.swap.thread")).toBe("1");
    expect((host.querySelector(".detail") as HTMLElement).style.getPropertyValue("--msgs-w")).toBe("500px");
    for (const k of [" ", "u", "l"]) key(k);
    await tick();
    expect(swappedNow()).toBe(false);
    expect(localStorage.getItem("stet.swap.thread")).toBe(null);
    for (const k of [" ", "u", "l", " ", "u", "L"]) key(k);
    await tick();
    expect(swappedNow()).toBe(false);
    expect(localStorage.getItem("stet.swap.thread")).toBe(null);
    expect(localStorage.getItem("stet.w.msgs")).toBe(null);
    render(null, host);
  });

  test("marks the thread read after it has been on screen", async () => {
    calls.length = 0;
    state.detail.value = { ...detail, thread: { ...detail.thread, unread: true } };
    state.threads.value = [state.detail.value.thread];
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadDetailView id={7} />, host);
    await tick(900);
    expect(calls.some((c) => c.startsWith("POST /api/read"))).toBe(true);
    expect(state.threads.value[0]!.unread).toBe(false);
    render(null, host);
  });

  test("e asks the server's editor.open for the thread: it opens the editor, or the page copies the command", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
    const asked: unknown[] = [];
    let launched = false;
    respond = (url, init) => {
      if (!url.startsWith("/api/actions/")) return null;
      asked.push([url, JSON.parse(String(init?.body))]);
      const launch = { kind: "file", root: "/r", path: "src/a.kt", file: "/r/src/a.kt", line: 2 };
      return Response.json({ launch, launched, command: "nvim +2 /r/src/a.kt" });
    };
    state.route.value = { name: "thread", id: 7 };
    state.detail.value = detail;
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadDetailView id={7} />, host);
    await tick();
    try {
      expect(key("e")).toBe(true);
      await tick();
      expect(asked).toEqual([["/api/actions/editor.open?review=1", { thread: 7 }]]);
      expect(copied).toEqual(["nvim +2 /r/src/a.kt"]);
      expect(state.toast.value?.text).toBe("copied: nvim +2 /r/src/a.kt");
      launched = true;
      (host.querySelector<HTMLButtonElement>("button[title='e']"))!.click();
      await tick();
      expect(asked).toHaveLength(2);
      expect(copied).toHaveLength(1);
      expect(state.toast.value?.text).toBe("opened in the editor");
    } finally {
      respond = null;
      render(null, host);
    }
  });
});

describe("code rendering", () => {
  test("pierre renders the diff and slots the thread marker next to the line", async () => {
    const { DiffView } = await import("../../web/components/Code.tsx");
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(
      <DiffView
        diffStyle="split"
        oldFile={{ name: "a.kt", contents: "fun a() {\n  val x = 1\n}\n" }}
        newFile={{ name: "a.kt", contents: "fun a() {\n  val x = 2\n}\n" }}
        annotations={[{ side: "additions", lineNumber: 2, metadata: 1 }]}
        renderAnnotation={() => <div class="anno-focus">thread #1</div>}
      />,
      host,
    );
    await tick(300);
    const container = host.querySelector("diffs-container");
    expect(container?.shadowRoot?.textContent).toContain("a.kt");
    expect(container?.shadowRoot?.textContent).toContain("-1+1");
    expect(host.querySelector(".anno-focus")?.textContent).toBe("thread #1");
    render(null, host);
  });
});

describe("review regressions", () => {
  const base = (id: number, unread: boolean): ThreadDetail => ({
    thread: thread({ id, path: "src/a.kt", range: { start: 2, end: 2 }, unread }),
    comments: [{ id: id * 10, threadId: id, parentId: null, role: "reviewer", author: "alice", body: "x", intent: null, draft: false, snapshot: "s0", version: 1, createdAt: "2026-09-23T00:00:00Z", updatedAt: null, step: 0, unread: false }],
    events: [],
    timeline: [{ index: 0, kind: "anchor", label: "v1", sha: "s0", version: 1, state: "ok", method: "identity", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [id * 10] }],
    code: { then: { sha: "s0", path: "src/a.kt", start: 2, end: 2, firstLine: 1, lines: ["a", "b"] }, now: null, interdiff: null },
  });

  test("a reply arriving while the thread is open is marked read too", async () => {
    calls.length = 0;
    state.route.value = { name: "thread", id: 8 };
    state.detail.value = base(8, true);
    state.threads.value = [state.detail.value.thread];
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadDetailView id={8} />, host);
    await tick(900);
    state.detail.value = base(8, true);
    state.threads.value = [state.detail.value.thread];
    await tick(900);
    expect(calls.filter((c) => c.startsWith("POST /api/read")).length).toBe(2);
    expect(state.threads.value[0]!.unread).toBe(false);
    render(null, host);
  });

  test("x resolves the thread on screen in one keypress, never a previous one", async () => {
    state.route.value = { name: "thread", id: 3 };
    state.detail.value = base(3, false);
    state.navigate({ name: "thread", id: 9 });
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    state.route.value = { name: "thread", id: 9 };
    state.detail.value = base(9, false);
    calls.length = 0;
    expect(key("x")).toBe(true);
    await tick();
    expect(calls.filter((c) => c.includes("/resolve"))).toEqual(["POST /api/threads/9/resolve?review=1"]);
  });
});

describe("landing and unsent text", () => {
  test("the landing page opens the compare of the latest version", async () => {
    state.status.value = { versions: 1, versionsList: [{ number: 1 }], now: { changedSinceLatest: false } } as never;
    state.loading.value = false;
    state.route.value = { name: "home" };
    await tick();
    expect(state.route.value as unknown).toEqual({ name: "compare", from: "base", to: "1" });
    expect(location.hash).toBe("#/compare/base..1");
  });

  test("a review with no threads opens the side panel on its files, without remembering that", async () => {
    const { landTab, sideTab } = await import("../../web/compare.ts");
    state.route.value = { name: "compare", from: "base", to: "1" };
    sideTab.value = "threads";
    expect(localStorage.getItem("stet.sideTab")).toBe("threads");
    state.threads.value = [thread({ id: 1, path: "src/a.kt" })];
    landTab();
    expect(sideTab.value).toBe("threads");
    state.threads.value = [];
    landTab();
    expect(sideTab.value as string).toBe("files");
    expect(localStorage.getItem("stet.sideTab")).toBe("threads");
    sideTab.value = "files";
    expect(localStorage.getItem("stet.sideTab")).toBe("files");
    sideTab.value = "threads";
  });

  test("each review shown lands on its own tab; a thread change afterwards leaves the tab alone", async () => {
    const { sideTab } = await import("../../web/compare.ts");
    state.route.value = { name: "compare", from: "base", to: "1" };
    sideTab.value = "threads";
    state.threads.value = [thread({ id: 1, path: "src/a.kt", status: "resolved" })];
    state.loadedReview.value = 1;
    expect(sideTab.value as string).toBe("files");
    state.threads.value = [thread({ id: 2, path: "src/a.kt" })];
    expect(sideTab.value as string).toBe("files");
    state.loadedReview.value = 2;
    expect(sideTab.value).toBe("threads");
    state.threads.value = [];
    state.drafts.value = [{ id: 7 } as CommentDto];
    state.loadedReview.value = 3;
    expect(sideTab.value).toBe("threads");
    state.drafts.value = [];
    sideTab.value = "search";
    state.loadedReview.value = 4;
    expect(sideTab.value as string).toBe("search");
    expect(localStorage.getItem("stet.sideTab")).toBe("search");
    sideTab.value = "threads";
    state.loadedReview.value = null;
  });

  test("text typed into a comment box survives a reload until it is sent", async () => {
    const { Composer } = await import("../../web/components/Composer.tsx");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const sent: string[] = [];
    const box = () => <Composer storageKey="reply:1:7" onSubmit={async (b) => { sent.push(b); }} />;
    render(box(), host);
    const ta = host.querySelector("textarea")!;
    ta.value = "half-written thought";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    render(null, host);
    render(box(), host);
    expect(host.querySelector("textarea")!.value).toBe("half-written thought");
    (host.querySelector(".btn.primary") as HTMLButtonElement).click();
    await tick();
    expect(sent).toEqual(["half-written thought"]);
    render(null, host);
    render(box(), host);
    expect(host.querySelector("textarea")!.value).toBe("");
    render(null, host);
  });
});

describe("keys", () => {
  test("hotkeys work in the Russian layout by physical key", async () => {
    const { keyToken } = await import("../../web/keyinput.ts");
    const ev = (key: string, code: string, shiftKey = false) => new KeyboardEvent("keydown", { key, code, shiftKey });
    expect(keyToken(ev("о", "KeyJ"))).toBe("j");
    expect(keyToken(ev("О", "KeyJ", true))).toBe("J");
    expect(keyToken(ev("х", "BracketLeft"))).toBe("[");
    expect(keyToken(ev("Ъ", "BracketRight", true))).toBe("}");
    expect(keyToken(ev(" ", "Space"))).toBe("<Space>");
    expect(keyToken(new KeyboardEvent("keydown", { key: "в", code: "KeyD", ctrlKey: true }))).toBe("<C-d>");
  });

  test("the / key works in the Russian layout, where it types a dot, and ? with Shift; other layouts keep their own punctuation", async () => {
    const { keyToken } = await import("../../web/keyinput.ts");
    const ev = (key: string, code: string, shiftKey = false) => new KeyboardEvent("keydown", { key, code, shiftKey });
    expect(keyToken(ev(".", "Slash"))).toBe("/");
    expect(keyToken(ev(",", "Slash", true))).toBe("?");
    expect(keyToken(ev("/", "Slash"))).toBe("/");
    expect(keyToken(ev("-", "Slash"))).toBe("-");
    expect(keyToken(ev(".", "Period"))).toBe(".");
  });

  test("the page reads the shared table's rows it has actions for, and leaves the browser's own keys to it", async () => {
    const { webRows } = await import("../../web/keys.ts");
    const rows = webRows();
    expect(rows.filter((r) => r.ui === "tui")).toEqual([]);
    expect(rows.some((r) => r.scope === "drafts" && r.keys.includes("A"))).toBe(false);
    expect(rows.some((r) => r.id === "focus.next")).toBe(false);
    state.route.value = { name: "compare", from: "1", to: "2" };
    expect(handleKey(new KeyboardEvent("keydown", { key: "PageDown", code: "PageDown" }))).toBe(false);
    expect(handleKey(new KeyboardEvent("keydown", { key: "Tab", code: "Tab" }))).toBe(false);
    state.route.value = { name: "home" };
  });

  test("a box runs its own place's rows: Ctrl+S and Ctrl+Enter save in the reply box, a terminal's stand-in does nothing, a field types its characters", async () => {
    const { boxKey } = await import("../../web/keyinput.ts");
    const ran: string[] = [];
    const own = { "composer.draft": () => void ran.push("draft"), "composer.now": () => void ran.push("now"), "composer.leave": () => void ran.push("leave") };
    const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { cancelable: true, ...init });
    expect(boxKey(ev({ key: "s", code: "KeyS", ctrlKey: true }), "composer", own, true)).toBe(true);
    expect(boxKey(ev({ key: "ы", code: "KeyS", ctrlKey: true }), "composer", own, true)).toBe(true);
    expect(boxKey(ev({ key: "Enter", code: "Enter", ctrlKey: true }), "composer", own, true)).toBe(true);
    expect(boxKey(ev({ key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true }), "composer", own, true)).toBe(true);
    expect(boxKey(ev({ key: "g", code: "KeyG", ctrlKey: true }), "composer", own, true)).toBe(false);
    expect(boxKey(ev({ key: "Escape", code: "Escape" }), "composer", own, true)).toBe(true);
    expect(ran).toEqual(["draft", "draft", "draft", "now", "leave"]);
    const closed: string[] = [];
    expect(boxKey(ev({ key: "q", code: "KeyQ" }), "help", { "help.close": () => void closed.push("q") }, true)).toBe(false);
    expect(boxKey(ev({ key: "q", code: "KeyQ" }), "choice", { "choice.cancel": () => void closed.push("q") }, false)).toBe(true);
    expect(closed).toEqual(["q"]);
  });

  test("only text fields swallow keys: a focused checkbox, select or button does not", async () => {
    const { typing } = await import("../../web/keys.ts");
    const el = (html: string) => {
      const host = document.createElement("div");
      host.innerHTML = html;
      return host.firstElementChild!;
    };
    expect(typing(el(`<input type="checkbox">`))).toBe(false);
    expect(typing(el(`<select><option>a</option></select>`))).toBe(false);
    expect(typing(el(`<button>b</button>`))).toBe(false);
    expect(typing(el(`<input>`))).toBe(true);
    expect(typing(el(`<input type="search">`))).toBe(true);
    expect(typing(el(`<textarea></textarea>`))).toBe(true);
  });
});

describe("which range opens by default", () => {
  const v = (number: number) => ({ number, snapshot: `s${number}`, createdAt: "2026-09-24T10:00:00Z", author: "claude", role: "agent" });
  const setup = (n: number, dirty: boolean, reviewed: { version: number | null; sha: string } | null) => {
    state.status.value = { versions: n, versionsList: Array.from({ length: n }, (_, i) => v(i + 1)), now: { sha: "nowsha", changedSinceLatest: dirty } } as never;
    state.reviewedCursor.value = reviewed ? { ...reviewed, label: reviewed.version ? `v${reviewed.version}` : reviewed.sha.slice(0, 8), at: "2026-09-24T09:00:00Z" } : null;
  };

  test("the latest version against the one before, or “now” when the agent changed code after it", () => {
    setup(3, false, null);
    expect(state.defaultCompare()).toEqual({ from: "2", to: "3" });
    setup(3, true, null);
    expect(state.defaultCompare()).toEqual({ from: "3", to: "now" });
  });

  test("since the reviewer's last pass when there is one", () => {
    setup(3, false, { version: 1, sha: "s1" });
    expect(state.defaultCompare()).toEqual({ from: "1", to: "3" });
    setup(3, true, { version: 3, sha: "s3" });
    expect(state.defaultCompare()).toEqual({ from: "3", to: "now" });
    setup(3, true, { version: null, sha: "0123456789abcdef" });
    expect(state.defaultCompare()).toEqual({ from: "0123456789abcdef", to: "now" });
    setup(3, false, { version: 3, sha: "s3" });
    expect(state.defaultCompare()).toEqual({ from: "2", to: "3" });
    expect(state.presets().map((p) => p.id)).toEqual(["round", "branch"]);
    state.reviewedCursor.value = null;
  });
});

describe("request changes or approve", () => {
  const submits: { body: string; verdict?: string; open?: string; guide?: boolean }[] = [];
  let serverDrafts: unknown[] = [];
  const configs: { key: string; value: string }[] = [];
  const review: Record<string, unknown> = {
    versions: 2,
    versionsList: [1, 2].map((number) => ({ number, snapshot: `s${number}`, createdAt: "2026-09-24T10:00:00Z", author: "claude", role: "agent" })),
    now: { sha: "s2", changedSinceLatest: false },
    lastSubmission: null,
  };
  const draft = (threadId: number) => ({ id: 50 + threadId, threadId, parentId: threadId * 10, role: "reviewer", author: "alice", body: "nit", intent: null, draft: true, snapshot: "s2", version: 2, createdAt: "2026-09-24T11:00:00Z", updatedAt: null, step: 1, unread: false });
  const host = document.createElement("div");
  let views: typeof import("../../web/views/Drafts.tsx");
  let choice: typeof import("../../web/components/Choice.tsx");

  beforeAll(async () => {
    views = await import("../../web/views/Drafts.tsx");
    choice = await import("../../web/components/Choice.tsx");
    document.body.appendChild(host);
    respond = (url, init) => {
      if (url.startsWith("/api/config")) {
        const b = JSON.parse(String(init?.body));
        configs.push(b);
        review.ui = { config: { [b.key]: b.value }, modules: [] };
        return Response.json(b);
      }
      if (url.startsWith("/api/review/submit")) {
        const b = JSON.parse(String(init?.body));
        submits.push(b);
        serverDrafts = [];
        return Response.json({ submission: submits.length, verdict: b.verdict ?? "changes", version: 2, threads: [], comments: 0, resolved: b.open === "resolve" ? [4] : [], settled: [] });
      }
      if (url.startsWith("/api/review?")) return Response.json(review);
      if (url.startsWith("/api/threads?")) return Response.json(state.threads.value);
      if (url.startsWith("/api/drafts")) return Response.json(serverDrafts);
      if (url.startsWith("/api/cursors")) return Response.json({ reviewed: null, viewed: [] });
      return null;
    };
  });

  afterAll(() => {
    render(null, host);
    respond = null;
  });

  const show = async (open: ReturnType<typeof thread>[], mine: ReturnType<typeof draft>[]) => {
    serverDrafts = mine;
    state.status.value = review as never;
    state.threads.value = open;
    state.drafts.value = mine as never;
    state.route.value = { name: "drafts" };
    submits.length = 0;
    render(<><views.DraftsView /><choice.ChoiceDialog /></>, host);
    await tick();
  };
  const dialog = () => host.querySelector(".choice h3")?.textContent ?? null;
  const pick = async (label: string) => {
    [...host.querySelectorAll<HTMLButtonElement>(".choice button")].find((b) => b.textContent === label)!.click();
    await tick(60);
  };

  test("with no drafts only Approve is on, and S approves; open threads ask first, Esc cancels", async () => {
    await show([thread({ id: 4, path: "src/a.kt", title: "Still open" })], []);
    const [changes, approve] = [...host.querySelectorAll<HTMLButtonElement>(".submit-actions button")];
    expect(changes!.disabled).toBe(true);
    expect(approve!.textContent).toContain("Approve v2");
    expect(approve!.querySelector("kbd")?.textContent).toBe("S");

    expect(key("S")).toBe(true);
    await tick();
    expect(dialog()).toBe("1 thread still open");
    expect(host.querySelector(".choice-body")!.textContent).toContain("#4 Still open");
    expect(key("S")).toBe(false);
    host.querySelector(".choice")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(dialog()).toBeNull();
    expect(submits).toEqual([]);

    expect(key("S")).toBe(true);
    await tick(60);
    const options = () => [...host.querySelectorAll<HTMLButtonElement>(".choice button")].map((b) => b.textContent);
    expect(options()).toEqual(["Approve anyway", "Resolve all and approve", "Cancel"]);
    expect(document.activeElement?.textContent).toBe("Approve anyway");
    host.querySelector(".choice")!.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    await tick();
    expect(document.activeElement?.textContent).toBe("Resolve all and approve");
    expect(host.querySelector(".choice .btn.on")?.textContent).toBe("Resolve all and approve");
    host.querySelector(".choice")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick(60);
    expect(submits).toEqual([{ body: "", verdict: "approved", open: "resolve" }]);
    expect(dialog()).toBeNull();
  });

  test("with drafts S requests changes; Approve asks whether the drafts go as nits", async () => {
    await show([thread({ id: 5, path: "src/a.kt", needsReply: "reviewer" })], [draft(5)]);
    const [changes, approve] = [...host.querySelectorAll<HTMLButtonElement>(".submit-actions button")];
    expect(changes!.disabled).toBe(false);
    expect(changes!.querySelector("kbd")?.textContent).toBe("S");
    expect(approve!.querySelector("kbd")).toBeNull();

    approve!.click();
    await tick();
    expect(dialog()).toBe("Approve with 1 draft?");
    await pick("Approve; drafts go as nits (the agent fixes them without a new round)");
    expect(submits).toEqual([{ body: "", verdict: "approved" }]);

    await show([thread({ id: 5, path: "src/a.kt", needsReply: "reviewer" })], [draft(5)]);
    (host.querySelectorAll<HTMLButtonElement>(".submit-actions button")[1]!).click();
    await tick();
    await pick("Send as Request changes");
    expect(submits).toEqual([{ body: "" }]);

    await show([], [draft(5)]);
    expect(key("S")).toBe(true);
    await tick(60);
    expect(dialog()).toBeNull();
    expect(submits).toEqual([{ body: "" }]);
  });

  test("a switch beside it turns guides on or off for the repository: agent.guide", async () => {
    await show([], [draft(8)]);
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>(".guide-setting button")];
    expect(buttons().map((b) => [b.textContent, b.classList.contains("on")])).toEqual([["on", true], ["off", false]]);
    expect(host.querySelector(".guide-setting")!.getAttribute("title")).toContain("off: only when a review asks for one");
    buttons()[1]!.click();
    await tick(60);
    expect(configs).toEqual([{ key: "agent.guide", value: "off" }]);
    expect(buttons().map((b) => b.classList.contains("on"))).toEqual([false, true]);
    buttons()[1]!.click();
    await tick(60);
    expect(configs).toHaveLength(1);
    buttons()[0]!.click();
    await tick(60);
    expect(configs.at(-1)).toEqual({ key: "agent.guide", value: "on" });
    expect(buttons().map((b) => b.classList.contains("on"))).toEqual([true, false]);
    delete review.ui;
  });

  test("a request for changes can ask for a guide to the next version, for that review only", async () => {
    await show([], []);
    const box = () => host.querySelector<HTMLInputElement>(".ask-guide input")!;
    expect(box().disabled).toBe(true);
    await show([], [draft(6)]);
    box().click();
    await tick();
    expect(key("S")).toBe(true);
    await tick(60);
    expect(submits).toEqual([{ body: "", guide: true }]);
    await show([], [draft(7)]);
    expect(box().checked).toBe(false);
    expect(key("S")).toBe(true);
    await tick(60);
    expect(submits).toEqual([{ body: "" }]);
  });

  test("a message that resolves its thread is marked so, and goes with an approval like any draft", async () => {
    await show([], [{ ...draft(8), body: "yes, let's do it", resolves: true } as ReturnType<typeof draft>, draft(9)]);
    const marks = [...host.querySelectorAll(".draft")].map((d) => d.querySelector(".resolves")?.textContent ?? null);
    expect(marks).toEqual(["✓ resolves the thread", null]);
    host.querySelector<HTMLButtonElement>(".submit-actions .approve")!.click();
    await tick();
    await pick("Approve; drafts go as nits (the agent fixes them without a new round)");
    expect(submits).toEqual([{ body: "", verdict: "approved" }]);
  });
});

describe("links to lines", () => {
  const path = "src/a.kt";
  let compare: typeof import("../../web/compare.ts");
  const copied: string[] = [];

  beforeAll(async () => {
    const { parsePatchFiles } = await import("@pierre/diffs");
    compare = await import("../../web/compare.ts");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
    state.route.value = { name: "compare", from: "1", to: "2" };
    compare.compareData.value = { from: { ref: "1", sha: "s1", label: "v1" }, to: { ref: "2", sha: "s2", label: "v2" }, files: [], placements: [], outside: [] };
    compare.baseFiles.value = parsePatchFiles(`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,4 +1,4 @@\n a\n-b\n+B!\n c\n d\n`, "t").flatMap((p) => p.files);
  });

  afterAll(() => {
    compare.baseFiles.value = null;
    compare.compareData.value = null;
    compare.cursor.value = null;
  });

  test("Space g Y copies a link to the cursor line, in visual mode to the selection; removed lines say side=old; no token", async () => {
    const copy = async () => {
      for (const k of [" ", "g", "Y"]) key(k);
      await tick();
      return copied.pop();
    };
    compare.cursor.value = { path, row: 2 };
    expect(await copy()).toBe("http://127.0.0.1:4000/#/compare/1..2?file=src%2Fa.kt&line=2&review=1");
    compare.visualAnchor.value = { path, row: 4 };
    compare.cursor.value = { path, row: 2 };
    expect(await copy()).toBe("http://127.0.0.1:4000/#/compare/1..2?file=src%2Fa.kt&line=2-4&review=1");
    expect(compare.visualAnchor.value).toBeNull();
    compare.cursor.value = { path, row: 1 };
    expect(await copy()).toBe("http://127.0.0.1:4000/#/compare/1..2?file=src%2Fa.kt&line=2&side=old&review=1");
    expect(state.toast.value?.text).toBe("copied a link to src/a.kt:2 (removed lines)");
  });

  test("linked lines are highlighted until the cursor leaves them", () => {
    compare.cursor.value = { path, row: 2 };
    compare.linkedLines.value = { path, side: "additions", start: 2, end: 3 };
    expect(compare.marksByPath.value.get(path)?.find((m) => m.tag === "linked")).toEqual({ side: "additions", start: 2, end: 3, tag: "linked" });
    compare.cursor.value = { path, row: 3 };
    expect(compare.linkedLines.value).not.toBeNull();
    compare.cursor.value = { path, row: 4 };
    expect(compare.linkedLines.value).toBeNull();
    expect(compare.marksByPath.value.get(path)?.some((m) => m.tag === "linked") ?? false).toBe(false);
  });
});

describe("restore as in a version", () => {
  const restore = { path: "src/a.kt", range: { start: 2, end: 2 }, version: 1 as const, text: "b" };
  const comment = (id: number, extra: Partial<CommentDto>): CommentDto => ({ id, threadId: 7, parentId: null, role: "reviewer", author: "alice", body: "", intent: null, draft: false, snapshot: "s0", version: 1, createdAt: "2026-09-23T00:00:00Z", updatedAt: null, step: 0, unread: false, ...extra });
  const detail: ThreadDetail = {
    thread: thread({ id: 7, path: "src/a.kt", range: { start: 2, end: 2 }, title: "Why?" }),
    comments: [comment(1, { body: "Why `B`?" }), comment(2, { parentId: 1, draft: true, version: 2, step: 1, restore })],
    events: [],
    timeline: [
      { index: 0, kind: "anchor", label: "v1", sha: "s0", version: 1, state: "ok", method: "identity", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [1] },
      { index: 1, kind: "version", label: "v2", sha: "s1", version: 2, state: "changed", method: "boundary", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [2] },
    ],
    code: { then: { sha: "s0", path: "src/a.kt", start: 2, end: 2, firstLine: 1, lines: ["a", "b", "c"] }, now: null, interdiff: null },
  };
  const asked: Record<string, unknown>[] = [];
  const host = document.createElement("div");

  beforeAll(() => {
    document.body.appendChild(host);
    respond = (url, init) => {
      if (url.startsWith("/api/restore")) {
        asked.push(JSON.parse(String(init?.body)));
        return Response.json(comment(3, { parentId: 1, draft: true, restore }));
      }
      if (url.startsWith("/api/threads/7")) return Response.json(detail);
      if (url.startsWith("/api/threads?")) return Response.json([detail.thread]);
      if (url.startsWith("/api/drafts")) return Response.json([]);
      if (url.startsWith("/api/cursors")) return Response.json({ reviewed: null, viewed: [] });
      return null;
    };
  });

  afterAll(() => {
    render(null, host);
    respond = null;
  });

  test("a comment shows the old lines it asks for; the thread's lines in an older version are restored from the code's label", async () => {
    state.route.value = { name: "thread", id: 7 };
    state.detail.value = detail;
    state.selectedStep.value = 0;
    state.codeMode.value = "then";
    render(<ThreadDetailView id={7} />, host);
    await tick(50);
    expect(host.querySelector(".comment .restore-label")!.textContent).toBe("Restore as in v1 · line 2");
    expect(host.querySelector(".comment .restore-code")!.textContent).toBe("b\n");
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".code-label .restore-lines")];
    expect(buttons.map((b) => b.textContent)).toEqual(["↺ Restore as in v1"]);
    buttons[0]!.click();
    await tick(50);
    expect(asked.pop()).toEqual({ from: "v1", path: "src/a.kt", start: 2, end: 2, thread: 7, body: "" });
    expect(state.toast.value?.text).toContain("restore draft saved in #7");

    state.selectedStep.value = 1;
    state.codeMode.value = "now";
    await tick(50);
    expect(host.querySelector(".code-label .restore-lines")).toBeNull();
  });

  test("lines picked on the old side of a compare of versions: Restore sends them with what was typed", async () => {
    const { PendingBox } = await import("../../web/components/NewThread.tsx");
    const compare = await import("../../web/compare.ts");
    const sent: string[] = [];
    compare.compareNav.current = { restoreLines: async (body: string) => (sent.push(body), true) } as never;
    state.route.value = { name: "compare", from: "1", to: "2" };
    const show = (from: string, side: "deletions" | "additions") => {
      compare.compareData.value = { from: { ref: from, sha: "s1", label: from }, to: { ref: "2", sha: "s2", label: "v2" }, files: [], placements: [], outside: [] };
      render(<PendingBox p={{ path: "src/a.kt", oldPath: "src/a.kt", range: { start: 2, end: 3, side } }} />, host);
      return host.querySelector<HTMLButtonElement>(".restore-lines");
    };
    try {
      expect(show("v1", "additions")).toBeNull();
      expect(show("1a2b3c4d5e", "deletions")).toBeNull();
      const button = show("v1", "deletions")!;
      expect(button.textContent).toBe("↺ Restore as in v1");
      const box = host.querySelector("textarea")!;
      box.value = "the old name was right";
      box.dispatchEvent(new Event("input"));
      button.click();
      await tick();
      expect(sent).toEqual(["the old name was right"]);
      expect(show("base", "deletions")!.textContent).toBe("↺ Restore as in base");
    } finally {
      compare.compareNav.current = null;
      compare.compareData.value = null;
      render(null, host);
    }
  });
});

describe("comments from a thread's code", () => {
  const detail: ThreadDetail = {
    thread: thread({ id: 7, path: "src/a.kt", range: { start: 2, end: 2 }, title: "Why?" }),
    comments: [{ id: 1, threadId: 7, parentId: null, role: "reviewer", author: "alice", body: "Why `B`?", intent: null, draft: false, snapshot: "s0", version: 1, createdAt: "2026-09-23T00:00:00Z", updatedAt: null, step: 0, unread: false }],
    events: [],
    timeline: [
      { index: 0, kind: "anchor", label: "v1", sha: "s0", version: 1, state: "ok", method: "identity", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [1] },
      { index: 1, kind: "version", label: "v2", sha: "s1", version: 2, state: "changed", method: "boundary", path: "src/a.kt", range: { start: 2, end: 2 }, excerpt: null, commentIds: [] },
    ],
    code: { then: { sha: "s0", path: "src/a.kt", start: 2, end: 2, firstLine: 1, lines: ["a", "b", "c"] }, now: null, interdiff: null },
  };
  const others = [detail.thread, thread({ id: 8, path: "src/b.kt" })];
  const added: Record<string, unknown>[] = [];
  const host = document.createElement("div");
  let compare: typeof import("../../web/compare.ts");

  beforeAll(async () => {
    compare = await import("../../web/compare.ts");
    document.body.appendChild(host);
    respond = (url, init) => {
      if (url.startsWith("/api/threads?") && init?.method === "POST") {
        added.push(JSON.parse(String(init.body)));
        return Response.json(thread({ id: 20, path: "src/a.kt", draft: true }));
      }
      if (url.startsWith("/api/threads/7")) return Response.json(detail);
      if (url.startsWith("/api/threads?")) return Response.json(others);
      if (url.startsWith("/api/drafts")) return Response.json([]);
      if (url.startsWith("/api/cursors")) return Response.json({ reviewed: null, viewed: [] });
      return null;
    };
  });

  afterAll(() => {
    render(null, host);
    respond = null;
    state.route.value = { name: "home" };
  });

  const open = async (mode: "diff" | "then") => {
    state.route.value = { name: "thread", id: 7 };
    state.threads.value = others;
    state.detail.value = detail;
    state.selectedStep.value = 1;
    state.codeMode.value = mode;
    render(<ThreadDetailView id={7} />, host);
    await tick(300);
  };
  const box = () => host.querySelector(".code-area .new-thread .note")?.textContent ?? null;
  const at = () => compare.cursorSpace.value.position(compare.cursor.value!);

  test("the thread's keys work until V or i takes them into the code, where the cursor moves and comments; Esc leaves", async () => {
    await open("diff");
    expect(compare.codeFocus.value).toBe(false);
    expect(key("V")).toBe(true);
    expect(compare.codeFocus.value).toBe(true);
    await tick();
    expect(host.querySelector(".code-area")!.classList.contains("code-focus")).toBe(true);
    expect(at()).toEqual({ side: "additions", line: 2 });
    expect(key("j")).toBe(true);
    expect(location.hash).not.toBe("#/thread/8");
    expect(at()).toEqual({ side: "additions", line: 3 });
    expect(key("i")).toBe(true);
    await tick(50);
    expect(compare.visualAnchor.value).toBeNull();
    expect(box()).toBe("New thread on src/a.kt (v2) · lines 2–3 · or ❝ Quote in replyCopy link");

    const ta = host.querySelector<HTMLTextAreaElement>(".code-area .new-thread textarea")!;
    ta.value = "and these two";
    ta.dispatchEvent(new Event("input"));
    await tick();
    host.querySelector<HTMLButtonElement>(".code-area .new-thread .btn.primary")!.click();
    await tick(50);
    expect(added.pop()).toEqual({ path: "src/a.kt", start: 2, end: 3, side: "new", at: "s1", body: "and these two", draft: true });
    expect(state.toast.value?.text).toStartWith("draft #20 saved on src/a.kt:2–3");
    expect(box()).toBeNull();

    expect(key("k")).toBe(true);
    expect(at()).toEqual({ side: "additions", line: 2 });
    expect(key("Escape")).toBe(true);
    expect(compare.codeFocus.value).toBe(false);
    expect(key("j")).toBe(true);
    expect(location.hash).toBe("#/thread/8");
  });

  test("lines of an older version: the box quotes them into the reply, or offers to restore them in this thread", async () => {
    await open("then");
    compare.leaveCode();
    compare.cursor.value = null;
    expect(key("c")).toBe(true);
    await tick(50);
    expect(box()).toBe("New thread on src/a.kt (v1) · lines 2 · or ❝ Quote in replyCopy link↺ Restore as in v1");
    host.querySelector<HTMLButtonElement>(".code-area .new-thread .quote-lines")!.click();
    await tick(50);
    expect(state.replyQuote.value?.text).toBe("`src/a.kt:2` at v1:\n```kt\nb\n```\n");
    expect(box()).toBeNull();
  });
});

describe("viewed files and the last pass", () => {
  let compare: typeof import("../../web/compare.ts");
  let side: typeof import("../../web/views/CompareSide.tsx");
  let parse: (patch: string) => import("@pierre/diffs").FileDiffMetadata[];
  const posts: { url: string; body: { keys?: string[]; on?: boolean; ref?: string } }[] = [];
  const host = document.createElement("div");
  const file = (path: string, ids: string, lines: string) => `diff --git a/${path} b/${path}\nindex ${ids} 100644\n--- a/${path}\n+++ b/${path}\n${lines}`;
  const changed = file("src/a.kt", "aaaaaaa..bbbbbbb", "@@ -1 +1 @@\n-a\n+b\n");
  const added = (path: string) => `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..ccccccc\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+x\n`;
  const head = () => host.querySelector(".file-list .side-head")?.textContent ?? "";
  const versions = (n: number) => Array.from({ length: n }, (_, i) => ({ number: i + 1, snapshot: `s${i + 1}`, createdAt: "2026-10-07T10:00:00Z", author: "claude", role: "agent" }));
  let shown = 0;
  const show = async (patch: string) => {
    compare.baseFiles.value = parse(patch);
    await tick();
  };

  beforeAll(async () => {
    const { parsePatchFiles } = await import("@pierre/diffs");
    parse = (patch) => parsePatchFiles(patch, `viewed-${shown++}`).flatMap((p) => p.files);
    compare = await import("../../web/compare.ts");
    side = await import("../../web/views/CompareSide.tsx");
    respond = (url, init) => {
      if (init?.method !== "POST" || !(url.startsWith("/api/viewed") || url.startsWith("/api/reviewed"))) return null;
      posts.push({ url: url.split("?")[0]!, body: JSON.parse(String(init.body)) });
      return url.startsWith("/api/reviewed") ? Response.json({ sha: "s2", label: "v2", version: 2, at: "2026-10-07T10:00:00Z" }) : Response.json({ ok: true });
    };
    state.status.value = { review: { source: "worktree", baseRef: "main" }, versions: 2, versionsList: versions(2), now: { sha: "s2", changedSinceLatest: false } } as never;
    state.reviewedCursor.value = null;
    state.viewedKeys.value = new Set();
    state.route.value = { name: "compare", from: "1", to: "2" };
    compare.compareData.value = { from: { ref: "1", sha: "s1", label: "v1" }, to: { ref: "2", sha: "s2", label: "v2" }, files: [], placements: [], outside: [] };
    compare.sideTab.value = "files";
    document.body.appendChild(host);
    render(<side.SidePanel />, host);
  });

  afterAll(() => {
    render(null, host);
    respond = null;
    compare.baseFiles.value = null;
    compare.compareData.value = null;
    state.viewedKeys.value = new Set();
    state.reviewedCursor.value = null;
    state.banner.value = null;
  });

  test("hidden files (tests with only new code, lock files) do not count, and the last shown file ticked remembers the pass", async () => {
    await show(changed + added("app/src/test/kotlin/ATest.kt") + file("bun.lock", "ddddddd..eeeeeee", "@@ -1 +1 @@\n-1\n+2\n"));
    expect(head()).toBe("3 files · 0/1 viewed · 2 hidden");
    posts.length = 0;
    compare.setViewed(compare.visibleFiles.value[0]!, true);
    await tick(60);
    expect(head()).toBe("3 files · 1/1 viewed · 2 hidden");
    expect(posts).toEqual([
      { url: "/api/viewed", body: { keys: ["src/a.kt@aaaaaaa..bbbbbbb"], on: true } },
      { url: "/api/reviewed", body: { ref: "2" } },
    ]);
    expect(state.reviewedCursor.value?.version).toBe(2);
    compare.groupsOpen.value = { tests: true, generated: false };
    await tick();
    expect(head()).toBe("3 files · 1/2 viewed · 1 hidden");
    compare.groupsOpen.value = { tests: false, generated: false };
  });

  test("one file: “1 file”", async () => {
    state.viewedKeys.value = new Set();
    await show(changed);
    expect(head()).toBe("1 file · 0/1 viewed");
  });

  test("a file deleted after you viewed it, or reverted to what you viewed, is not viewed", async () => {
    state.viewedKeys.value = new Set(["src/a.kt@aaaaaaa..bbbbbbb"]);
    await show(changed);
    expect(head()).toBe("1 file · 1/1 viewed");
    await show("diff --git a/src/a.kt b/src/a.kt\ndeleted file mode 100644\nindex bbbbbbb..0000000\n--- a/src/a.kt\n+++ /dev/null\n@@ -1 +0,0 @@\n-b\n");
    expect(head()).toBe("1 file · 0/1 viewed");
    await show(file("src/a.kt", "fffffff..bbbbbbb", "@@ -1 +1 @@\n-f\n+b\n"));
    expect(head()).toBe("1 file · 0/1 viewed");
  });

  test("unticking a file viewed by an old-form tick takes that tick off", async () => {
    state.viewedKeys.value = new Set(["src/a.kt@bbbbbbb"]);
    await show(changed);
    expect(head()).toBe("1 file · 1/1 viewed");
    posts.length = 0;
    compare.setViewed(compare.visibleFiles.value[0]!, false);
    await tick(60);
    expect(head()).toBe("1 file · 0/1 viewed");
    expect(posts).toEqual([{ url: "/api/viewed", body: { keys: ["src/a.kt@bbbbbbb"], on: false } }]);
  });

  test("the banner about a new version goes once a range that shows it opens, not before", () => {
    state.status.value = { review: { source: "worktree", baseRef: "main" }, versions: 3, versionsList: versions(3), now: { sha: "s3", changedSinceLatest: false } } as never;
    state.banner.value = { text: "The agent handed over v3.", version: 3 };
    state.route.value = { name: "compare", from: "1", to: "2" };
    expect(state.banner.value).not.toBeNull();
    state.route.value = { name: "overview" };
    expect(state.banner.value).not.toBeNull();
    state.route.value = { name: "compare", from: "2", to: "3" };
    expect(state.banner.value).toBeNull();
  });
});

const { Body } = await import("../../web/components/Bits.tsx");
const { FileRefLink } = await import("../../web/components/FileRef.tsx");
const { peek, fileChoice } = await import("../../web/compare.ts");
const { picker } = await import("../../web/keys.ts");
const { installHistory } = await import("../../web/jumps.ts");
const { PeekView } = await import("../../web/views/Peek.tsx");

describe("file references in messages", () => {
  beforeAll(() => installHistory());
  const from = { thread: 7, agent: true, snapshot: "snap", version: 1 };
  const serve = (blobs: Record<string, string[]>) => {
    respond = (url) => {
      const q = new URL(url, "http://x").searchParams;
      if (url.startsWith("/api/compare")) return Response.json({ from: { ref: "base", sha: "b0", label: "base" }, to: { ref: "2", sha: "v2", label: "v2" }, files: [{ path: "src/app/Foo.kt", status: "M" }, { path: "src/a/Util.kt", status: "A" }, { path: "src/old/Legacy.kt", status: "D" }, { path: "src/old/Gone.kt", status: "D" }], placements: [], outside: [] });
      if (url.startsWith("/api/files")) return Response.json({ sha: q.get("sha"), paths: ["src/app/Foo.kt", "src/a/Util.kt", "src/b/Util.kt", "build.gradle", "src/x/Strings.kt", "test/Strings.kt"] });
      if (url.startsWith("/api/blob")) {
        const sha = q.get("sha")!;
        const exists = (blobs[sha] ?? []).includes(q.get("path")!);
        return Response.json({ sha, path: q.get("path"), exists, binary: false, contents: exists ? "a\nb\nc\n" : null });
      }
      return null;
    };
  };
  const show = async (text: string) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<Body text={text} fileLink={(r, label) => <FileRefLink r={r} label={label} from={from} />} />, host);
    await tick(60);
    render(<Body text={text} fileLink={(r, label) => <FileRefLink r={r} label={label} from={from} />} />, host);
    await tick(60);
    return host;
  };

  test("a name of one file is a link with its path and lines; a click opens it at the message's code, lines marked", async () => {
    state.route.value = { name: "thread", id: 7 };
    state.status.value = { versions: 2, versionsList: [{ number: 1, snapshot: "v1" }, { number: 2, snapshot: "v2" }], now: { changedSinceLatest: false }, pinnedNow: null } as never;
    serve({ snap: ["src/app/Foo.kt"], v2: ["src/app/Foo.kt"] });
    const host = await show("Done in place (Foo.kt:14-15), see also `build.gradle` and Nope.kt:3, v1.2:3");
    const links = [...host.querySelectorAll(".fref")];
    expect(links.map((l) => l.querySelector("a")!.textContent)).toEqual(["Foo.kt:14-15", "build.gradle"]);
    expect(links[0]!.querySelector(".tref-card")!.textContent).toContain("src/app/Foo.kt · lines 14–15");
    expect(links[0]!.querySelector("a")!.getAttribute("href")).toBe("#/compare/base..2?file=src%2Fapp%2FFoo.kt&line=14-15");
    (links[0]!.querySelector("a") as HTMLAnchorElement).click();
    await tick(60);
    expect(peek.value).toEqual({ path: "src/app/Foo.kt", jumped: true, sha: "snap", label: "snap", line: 14, end: 15, note: "as in the agent's reply on #7 (the code after v1)", latest: { sha: "v2", label: "v2" } });
    expect(history.state?.stetPeek).toBe(1);
    expect(key("Escape")).toBe(true);
    await tick();
    expect(peek.value).toBeNull();
    expect(history.state?.stetPeek).toBeUndefined();
    render(null, host);
  });

  test("long raw paths and repeated Markdown path labels become one filename link with unchanged targets", async () => {
    serve({ snap: ["src/app/Foo.kt"], v2: ["src/app/Foo.kt"] });
    const host = await show("See src/app/Foo.kt:14-15:3, [src/app/Foo.kt:14-15](src/app/Foo.kt:14-15), and [`src/app/Foo.kt`](src/app/Foo.kt#L14-L15).");
    const links = [...host.querySelectorAll<HTMLAnchorElement>(".fref > a")];
    expect(links.map((a) => a.textContent)).toEqual(["Foo.kt:14-15:3", "Foo.kt:14-15", "Foo.kt:14-15"]);
    expect(links.map((a) => parseHash(a.getAttribute("href")!))).toEqual(Array(3).fill({ name: "compare", from: "base", to: "2", file: "src/app/Foo.kt", line: 14, end: 15 }));
    expect(links[0]!.getAttribute("aria-description")).toContain("src/app/Foo.kt · lines 14–15, column 3");
    expect(links[0]!.getAttribute("aria-description")).toContain("snapshot snap");
    expect(host.querySelectorAll(".fref .tref-card[aria-hidden=true]")).toHaveLength(3);
    expect(host.textContent).not.toContain("](");
    links[1]!.click();
    await tick(60);
    expect(peek.value).toMatchObject({ path: "src/app/Foo.kt", sha: "snap", line: 14, end: 15 });
    key("Escape");
    await tick();
    render(null, host);
  });

  test("deliberate Markdown labels stay intact, including code and labels that name another file", async () => {
    serve({ snap: ["src/app/Foo.kt"], v2: ["src/app/Foo.kt"] });
    const host = await show("See [mapping assertion](src/app/Foo.kt#L14-L15), [`the assertion`](src/app/Foo.kt%3A14), and [Other.kt:3](src/app/Foo.kt:14).");
    const links = [...host.querySelectorAll<HTMLAnchorElement>(".fref > a")];
    expect(links.map((a) => a.textContent)).toEqual(["mapping assertion", "the assertion", "Other.kt:3"]);
    expect(links[1]!.querySelector("code")?.textContent).toBe("the assertion");
    expect(parseHash(links[2]!.getAttribute("href")!)).toMatchObject({ file: "src/app/Foo.kt", line: 14 });
    render(null, host);
  });

  test("external Markdown links keep their destinations and unsafe URLs never become anchors", async () => {
    const host = await show("[docs](https://example.com/src/app/Foo.kt#L14) [email](mailto:review@example.com) [bad](javascript:alert(1)) [data](data:image/png;base64,abcd) [local](file:///etc/passwd)");
    const links = [...host.querySelectorAll<HTMLAnchorElement>("a")];
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["docs", "https://example.com/src/app/Foo.kt#L14"], ["email", "mailto:review@example.com"]]);
    expect(host.querySelectorAll(".fref")).toHaveLength(0);
    expect(host.textContent).toContain("javascript:alert(1)");
    render(null, host);
  });

  test("the browser's Back closes a preview a link opened and Forward opens it again; Ctrl+O and Esc leave no entry of it behind", async () => {
    serve({ snap: ["src/app/Foo.kt"], v2: ["src/app/Foo.kt"] });
    location.hash = "#/compare/base..2";
    location.hash = "#/thread/7";
    state.route.value = { name: "thread", id: 7 };
    await tick();
    const host = await show("see Foo.kt:14-15");
    const open = async () => {
      (host.querySelector(".fref a") as HTMLAnchorElement).click();
      await tick(60);
      return peek.value;
    };
    const opened = await open();
    expect(opened?.path).toBe("src/app/Foo.kt");
    history.back();
    await tick();
    expect(peek.value).toBeNull();
    expect(location.hash).toBe("#/thread/7");
    history.forward();
    await tick();
    expect(peek.value).toEqual(opened);
    history.back();
    await tick();
    expect(peek.value).toBeNull();
    await open();
    expect(handleKey(new KeyboardEvent("keydown", { key: "o", code: "KeyO", ctrlKey: true }))).toBe(true);
    await tick();
    expect(peek.value).toBeNull();
    expect(history.state?.stetPeek).toBeUndefined();
    history.back();
    await tick();
    expect(location.hash).toBe("#/compare/base..2");
    render(null, host);
  });

  test("a file the message's code does not have opens at the latest version", async () => {
    serve({ v2: ["src/a/Util.kt"] });
    const host = await show("added in src/a/Util.kt:3");
    (host.querySelector(".fref a") as HTMLAnchorElement).click();
    await tick(60);
    expect(peek.value).toEqual({ path: "src/a/Util.kt", jumped: true, sha: "v2", label: "v2", line: 3, end: 3 });
    peek.value = null;
    render(null, host);
  });

  test("a file the branch deletes is a link that opens it as it last was: the newest version that has it, else the base", async () => {
    serve({ v1: ["src/old/Legacy.kt"], b0: ["src/old/Gone.kt"] });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const later = { ...from, version: null };
    const draw = () => render(<Body text="moved out of Legacy.kt:2 and Gone.kt:5" fileLink={(r, label) => <FileRefLink r={r} label={label} from={later} />} />, host);
    draw();
    expect(host.querySelector(".fref a")!.getAttribute("href")).toBe("#/compare/base..2?file=src%2Fold%2FLegacy.kt&line=2&side=old");
    await tick(60);
    draw();
    expect(host.querySelector(".fref .tref-card")!.textContent).toContain("the branch deletes this file");
    const links = [...host.querySelectorAll<HTMLAnchorElement>(".fref a")];
    expect(parseHash(links[0]!.getAttribute("href")!)).toEqual({ name: "compare", from: "v1", to: "2", file: "src/old/Legacy.kt", line: 2, side: "old" });
    expect(parseHash(links[1]!.getAttribute("href")!)).toEqual({ name: "compare", from: "b0", to: "2", file: "src/old/Gone.kt", line: 5, side: "old" });
    const modified = new MouseEvent("click", { button: 0, ctrlKey: true, bubbles: true, cancelable: true });
    links[0]!.dispatchEvent(modified);
    expect(modified.defaultPrevented).toBe(false);
    expect(peek.value).toBeNull();
    (host.querySelector(".fref a") as HTMLAnchorElement).click();
    await tick(60);
    expect(peek.value).toEqual({ path: "src/old/Legacy.kt", jumped: true, sha: "v1", label: "v1", line: 2, end: 2, note: "as in v1, the last version that has it", deleted: true });
    const head = document.createElement("div");
    document.body.appendChild(head);
    render(<PeekView />, head);
    expect(head.querySelector(".peek-head")!.textContent).toContain("the branch deletes this file");
    expect(head.querySelector(".peek-latest")).toBeNull();
    render(null, head);
    peek.value = null;
    (host.querySelectorAll(".fref a")[1] as HTMLAnchorElement).click();
    await tick(60);
    expect(peek.value).toMatchObject({ path: "src/old/Gone.kt", sha: "b0", label: "base", note: "as in base, before the branch", deleted: true });
    peek.value = null;
    render(null, host);
  });

  test("a deleted file's new-tab link prefers the message snapshot and preserves its line range", async () => {
    serve({ "before-deletion": ["src/old/Legacy.kt"] });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const message = { ...from, snapshot: "before-deletion" };
    const draw = () => render(<Body text="see Legacy.kt:2-3" fileLink={(r, label) => <FileRefLink r={r} label={label} from={message} />} />, host);
    const start = calls.length;
    draw();
    draw();
    await tick(60);
    const anchor = host.querySelector<HTMLAnchorElement>(".fref a")!;
    expect(parseHash(anchor.getAttribute("href")!)).toEqual({ name: "compare", from: "before-deletion", to: "2", file: "src/old/Legacy.kt", line: 2, end: 3, side: "old" });
    expect(calls.slice(start).filter((c) => c.includes("/api/blob") && c.includes("sha=before-deletion"))).toHaveLength(1);
    anchor.click();
    await tick(60);
    expect(peek.value).toEqual({ path: "src/old/Legacy.kt", jumped: true, sha: "before-deletion", label: "before-", line: 2, end: 3, note: "as in the agent's reply on #7 (the code after v1)", deleted: true });
    expect(calls.slice(start).filter((c) => c.includes("/api/blob") && c.includes("sha=before-deletion"))).toHaveLength(1);
    peek.value = null;
    render(null, host);
  });

  test("a deleted reference retries a failed snapshot lookup on click, without retrying on render", async () => {
    serve({ "retry-message": ["src/old/Legacy.kt"] });
    const normal = respond!;
    let fail = true;
    respond = (url, init) => {
      if (fail && url.startsWith("/api/blob") && new URL(url, "http://x").searchParams.get("sha") === "retry-message") {
        return Response.json({ error: { message: "temporarily unavailable" } }, { status: 503 });
      }
      return normal(url, init);
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const message = { ...from, snapshot: "retry-message" };
    const draw = () => render(<Body text="see Legacy.kt:2" fileLink={(r, label) => <FileRefLink r={r} label={label} from={message} />} />, host);
    const start = calls.length;
    const requests = () => calls.slice(start).filter((c) => c.includes("/api/blob") && c.includes("sha=retry-message"));
    draw();
    await tick(60);
    const anchor = host.querySelector<HTMLAnchorElement>(".fref a")!;
    expect(parseHash(anchor.getAttribute("href")!)).toMatchObject({ from: "v1", side: "old" });
    fail = false;
    draw();
    draw();
    await tick(60);
    expect(requests()).toHaveLength(1);
    anchor.click();
    await tick(60);
    expect(requests()).toHaveLength(2);
    expect(peek.value).toMatchObject({ sha: "retry-message", path: "src/old/Legacy.kt", line: 2, deleted: true });
    expect(parseHash(anchor.getAttribute("href")!)).toMatchObject({ from: "retry-message", side: "old" });
    peek.value = null;
    render(null, host);
  });

  test("a name several files have opens the finder with the name typed in", async () => {
    serve({});
    const host = await show("both in Strings.kt:2");
    expect(host.querySelector(".fref .tref-card")!.textContent).toContain("2 files have this name");
    (host.querySelector(".fref a") as HTMLAnchorElement).click();
    expect(picker.value).toBe("files");
    expect(fileChoice.value?.query).toBe("Strings.kt");
    expect(fileChoice.value?.paths).toEqual(["src/x/Strings.kt", "test/Strings.kt"]);
    picker.value = null;
    fileChoice.value = null;
    respond = null;
    render(null, host);
  });

  test("Space f f on a thread's page opens the finder; a pick opens the file in the diff the reader came from, else the whole branch", async () => {
    state.route.value = { name: "thread", id: 7 };
    picker.value = null;
    for (const k of [" ", "f", "f"]) key(k);
    expect(picker.value as string | null).toBe("files");
    picker.value = null;
    const { openInChanges } = await import("../../web/filerefs.ts");
    state.lastCompare.value = null;
    openInChanges("src/app/Foo.kt");
    expect(location.hash).toBe("#/compare/base..2?file=src%2Fapp%2FFoo.kt");
  });
});

const { ThreadRef } = await import("../../web/components/Bits.tsx");

describe("hover cards", () => {
  const box = (el: Element, left: number, top: number, width: number, height: number) => (el.getBoundingClientRect = () => new DOMRect(left, top, width, height));
  const hover = (left: number, top: number, cardWidth = 300) => {
    state.threads.value = [thread({ id: 4, path: "src/RetryQueue.kt", title: "pendingJobs grows" })];
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<ThreadRef id={4}>#4</ThreadRef>, host);
    const ref = host.querySelector(".tref")!;
    const card = ref.querySelector<HTMLElement>(".tref-card")!;
    box(ref, left, top, 24, 16);
    box(card, left + Number.parseFloat(card.style.left || "0"), top + 16, cardWidth, 90);
    ref.dispatchEvent(new MouseEvent("mouseenter"));
    const out = { up: card.classList.contains("tref-up"), left: card.style.left };
    render(null, host);
    return out;
  };

  test("a #N card opens under its link where it fits, above it near the bottom of the window", () => {
    expect(hover(100, 100)).toEqual({ up: false, left: "" });
    expect(hover(100, innerHeight - 40)).toEqual({ up: true, left: "" });
  });

  test("a card near the right edge moves left to stay in the window, and not past its left edge", () => {
    expect(hover(innerWidth - 50, 100)).toEqual({ up: false, left: `${50 - 300 - 6}px` });
    expect(hover(innerWidth - 50, 100, innerWidth + 100)).toEqual({ up: false, left: `${6 - innerWidth + 50}px` });
  });
});

const { VersionStrip } = await import("../../web/components/VersionStrip.tsx");

describe("version strip", () => {
  const at = new Date(Date.now() - 14 * 60_000).toISOString();
  const version = (number: number, files: number) => ({ number, snapshot: `s${number}`, createdAt: at, author: "claude", role: "agent", files });
  const hosts: HTMLElement[] = [];
  let before: { status: typeof state.status.value; reviewed: typeof state.reviewedCursor.value };
  beforeAll(() => {
    before = { status: state.status.value, reviewed: state.reviewedCursor.value };
    state.reviewedCursor.value = null;
    const versionsList = Array.from({ length: 15 }, (_, i) => version(i + 1, i === 14 ? 25 : i === 12 ? 0 : 2));
    state.status.value = { versions: 15, versionsList, review: { baseRef: "main" }, now: { sha: "nowsha", changedSinceLatest: true, files: 1 } } as never;
  });
  afterAll(() => {
    for (const host of hosts) render(null, host);
    state.status.value = before.status;
    state.reviewedCursor.value = before.reviewed;
  });
  const strip = (from: string, to: string) => {
    const picked: [string, string][] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    hosts.push(host);
    render(<VersionStrip from={from} to={to} onPick={(f, t) => picked.push([f, t])} />, host);
    const step = (label: string) => [...host.querySelectorAll(".vstep")].find((s) => s.querySelector(".vlabel")?.textContent === label)!;
    return { host, picked, step };
  };

  test("a card names what its count is against: the version before it, or the latest version for now; the full sentence is in its tooltip", () => {
    const { step } = strip("15", "now");
    const v15 = step("v15");
    expect(v15.querySelector(".vsub")!.textContent).toBe("25 files vs v14");
    expect(v15.querySelector(".vago")!.textContent).toBe("14m ago");
    expect(v15.querySelector(".vbody")!.getAttribute("title")).toContain("v15 changed 25 files compared with v14");
    expect(strip("1", "now").step("v1").querySelector(".vsub")!.textContent).toBe("2 files vs base");
    const now = step("now");
    expect(now.querySelector(".vsub")!.textContent).toBe("1 file vs v15");
    expect(now.querySelector(".vbody")!.getAttribute("title")).toContain("the working tree changed 1 file compared with v15");
  });

  test("the “from” version offers what changed in it, which the diff shown leaves out: a click opens the version before → it", () => {
    const { host, picked, step } = strip("15", "now");
    const own = [...host.querySelectorAll(".vown")];
    expect(own.map((b) => b.closest(".vstep")!.querySelector(".vlabel")!.textContent)).toEqual(["v15"]);
    expect(own[0]!.textContent).toBe("what changed in v15");
    expect(own[0]!.getAttribute("title")).toStartWith("v14 → v15");
    (own[0] as HTMLButtonElement).click();
    expect(picked).toEqual([["14", "15"]]);
    expect(step("v15").querySelector(".vend.on")!.textContent).toBe("from");
  });

  test("no such control when the diff starts at base, or at a version that changed nothing", () => {
    expect(strip("base", "now").host.querySelector(".vown")).toBeNull();
    expect(strip("13", "15").host.querySelector(".vown")).toBeNull();
    expect(strip("1", "2").host.querySelector(".vown")!.getAttribute("title")).toStartWith("base → v1");
  });
});
