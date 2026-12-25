import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { Store } from "../src/core/store/db.ts";
import { stet, ok } from "./helpers/cli.ts";
import { Fixture, GIT_ENV, lines } from "./helpers/fixture.ts";

const f = new Fixture();
let proc: ReturnType<typeof Bun.spawn> | null = null;
let port = 0;
let token = "";
let review = 0;

async function start(): Promise<{ port: number; url: string }> {
  proc = Bun.spawn(["bun", join(import.meta.dir, "..", "src", "cli.ts"), "serve", "--json"], {
    cwd: f.root,
    env: { ...process.env, ...GIT_ENV, STET_WATCH_MS: "200" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  return JSON.parse(new TextDecoder().decode(value));
}

beforeAll(async () => {
  f.write("a.kt", lines(20)).write("b.kt", lines(5));
  f.commit("init");
  f.git(["checkout", "-q", "-b", "feat"]);
  f.write("a.kt", lines(21));
  await ok(stet(["version", "create"], { cwd: f.root }));
  const info = await start();
  port = info.port;
  token = info.url.split("token=")[1]!;
  review = Number(/review=(\d+)/.exec(info.url)![1]);
});

afterAll(() => {
  proc?.kill();
  f.cleanup();
});

const api = (path: string, init: RequestInit = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { "x-stet-token": token, "content-type": "application/json", ...(init.headers ?? {}) } });

class Stream {
  private buf = "";
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  constructor(res: Response) {
    this.reader = res.body!.getReader();
  }
  private got: { event: string; data: unknown }[] = [];
  private reading: ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]> | null = null;
  /** The first message `event: <name>` not taken yet whose data passes `want`; others stay for later calls. */
  async next<T>(name: string, want: (d: T) => boolean = () => true, ms = 4000): Promise<T> {
    const until = Date.now() + ms;
    while (true) {
      const i = this.got.findIndex((m) => m.event === name && want(m.data as T));
      if (i !== -1) return this.got.splice(i, 1)[0]!.data as T;
      if (Date.now() >= until) throw new Error(`no ${name} event in ${ms} ms`);
      this.reading ??= this.reader.read();
      const r = await Promise.race([this.reading, Bun.sleep(until - Date.now()).then(() => null)]);
      if (!r) continue;
      this.reading = null;
      if (r.done) throw new Error("the stream ended");
      this.buf += new TextDecoder().decode(r.value);
      let end: number;
      while ((end = this.buf.indexOf("\n\n")) !== -1) {
        const msg = this.buf.slice(0, end);
        this.buf = this.buf.slice(end + 2);
        const event = /^event: (.+)$/m.exec(msg)?.[1];
        const data = /^data: (.+)$/m.exec(msg)?.[1];
        if (event && data) this.got.push({ event, data: JSON.parse(data) });
      }
    }
  }
  close() {
    void this.reader.cancel();
  }
}

class Socket {
  readonly ws: WebSocket;
  private got: { event: string; data: unknown }[] = [];
  constructor(since: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/api/events?token=${token}&review=${review}&since=${since}`);
    this.ws.addEventListener("message", (e) => this.got.push(JSON.parse(String(e.data))));
  }
  async next<T>(event: string, want: (d: T) => boolean = () => true): Promise<T> {
    const until = Date.now() + 4000;
    while (Date.now() < until) {
      const at = this.got.findIndex((m) => m.event === event && want(m.data as T));
      if (at !== -1) return this.got.splice(at, 1)[0]!.data as T;
      await Bun.sleep(10);
    }
    throw new Error(`no ${event} on the socket`);
  }
  close() {
    this.ws.close();
  }
}

type Now = { sha: string; pinned: string; pinnedAt: string; files: number | null };
type Git = { files: { path: string; staged: boolean; unstaged: boolean; untracked: boolean }[]; upstream: string | null; ahead: number };

test("the server tells the page when the worktree moves away from the pinned now, and the git state", async () => {
  const status = await (await api(`/api/review?review=${review}`)).json();
  const pinned = status.pinnedNow as string;
  const pinnedAt = status.pinnedNowAt as string;
  expect(Date.parse(pinnedAt)).toBeGreaterThan(0);
  const s = new Stream(await api(`/api/events?review=${review}`));
  const git = await s.next<Git>("git");
  expect(git.files.map((x) => x.path)).toEqual(["a.kt"]);
  expect(git.upstream).toBeNull();
  expect(await s.next<Now>("now")).toEqual({ sha: pinned, pinned, pinnedAt, files: 0 });

  f.write("b.kt", lines(6)).write("c.kt", "new\n");
  const moved = await s.next<Now>("now", (d) => d.sha !== pinned);
  expect(moved).toMatchObject({ pinned, pinnedAt, files: 2 });
  const after = await s.next<Git>("git", (d) => d.files.length === 3);
  expect(after.files.find((x) => x.path === "c.kt")!.untracked).toBe(true);

  const again = await (await api(`/api/now/refresh?review=${review}`, { method: "POST", body: "{}" })).json();
  expect(again.sha).toBe(moved.sha);
  const repinned = await s.next<Now>("now", (d) => d.pinned === moved.sha);
  expect(repinned).toMatchObject({ sha: moved.sha, pinned: moved.sha, files: 0 });
  expect(repinned.pinnedAt > pinnedAt).toBe(true);
  expect((await (await api(`/api/review?review=${review}`)).json()).pinnedNowAt).toBe(repinned.pinnedAt);

  const direct = (await (await api(`/api/git?review=${review}`)).json()) as Git;
  expect(direct.files).toHaveLength(3);
  s.close();
});

test("the stream opens with the server's build, as ping tells it", async () => {
  const s = new Stream(await api(`/api/events?review=${review}`));
  const hello = await s.next<{ build: string }>("hello");
  expect(hello.build).toBe("dev");
  expect(await (await api("/api/ping")).json()).toEqual({ ok: true, build: hello.build });
  s.close();
});

test("a read mark from another process reaches the stream as a store change; cache writes send nothing", async () => {
  const thread = await ok(stet(["comment", "add", "--file", "a.kt", "--range", "3-4", "--body", "why?"], { cwd: f.root }));
  const s = new Stream(await api(`/api/events?review=${review}`));
  await s.next("hello");

  const store = new Store(join(f.root, ".git", "stet", "review.db"));
  store.db.run("INSERT OR REPLACE INTO anchor_cache(key, result) VALUES ('live-test', '{}')");
  store.db.run("INSERT OR IGNORE INTO snapshots(sha, tree, created_at) VALUES ('live-test', 't', 't')");
  store.db.run("DELETE FROM anchor_cache WHERE key = 'live-test'");
  await expect(s.next("store", () => true, 1000)).rejects.toThrow("no store event");

  const seq = store.maxSeq();
  await ok(stet(["read", String(thread.id)], { cwd: f.root, role: "reviewer" }));
  const t0 = Date.now();
  expect(await s.next<{ kinds: string[] }>("store")).toEqual({ kinds: ["reads"] });
  expect(Date.now() - t0).toBeLessThan(500);
  // `stet wait` watches events alone, so a read mark must not wake it.
  expect(store.maxSeq()).toBe(seq);
  store.close();

  await ok(stet(["config", "set", "compare.order", "kinds"], { cwd: f.root, role: "reviewer" }));
  expect(await s.next<{ kinds: string[] }>("store")).toEqual({ kinds: ["config"] });
  s.close();
});

test("a restarted server takes the port it had, so open pages find it again", async () => {
  proc!.kill("SIGTERM");
  await proc!.exited;
  const info = await start();
  expect(info.port).toBe(port);
  expect((await api("/api/ping")).status).toBe(200);
});

test("eight sockets receive review events without holding up API requests, and resume after a missed event", async () => {
  const status = await (await api(`/api/review?review=${review}`)).json();
  const sockets = Array.from({ length: 8 }, () => new Socket(status.lastSeq));
  let resumed: Socket | undefined;
  try {
    for (const s of sockets) {
      expect(await s.next<{ build: string }>("hello")).toEqual({ build: "dev" });
      expect((await s.next<Git>("git")).files.length).toBeGreaterThan(0);
      expect((await s.next<Now>("now")).pinned).toBe(status.pinnedNow);
    }
    expect((await api("/api/ping")).status).toBe(200);
    const thread = await (await api(`/api/threads?review=${review}`, { method: "POST", body: JSON.stringify({ path: "a.kt", start: 2, end: 2, at: "1", body: "socket review", draft: false }) })).json();
    type Change = { seq: number; events: { type: string; thread_id: number }[] };
    let seq = 0;
    for (const s of sockets) {
      const change = await s.next<Change>("change", (d) => d.events.some((e) => e.thread_id === thread.id));
      expect(change.seq).toBeGreaterThan(status.lastSeq);
      seq = change.seq;
    }
    await api(`/api/viewed?review=${review}`, { method: "POST", body: JSON.stringify({ keys: ["socket-test"], on: true }) });
    for (const s of sockets) expect(await s.next<{ kinds: string[] }>("store")).toEqual({ kinds: ["viewed"] });
    for (const s of sockets) s.close();
    await api(`/api/threads/${thread.id}/comments?review=${review}`, { method: "POST", body: JSON.stringify({ body: "while disconnected", draft: false }) });
    resumed = new Socket(seq);
    const missed = await resumed.next<Change>("change");
    expect(missed.seq).toBeGreaterThan(seq);
    expect(missed.events.every((e) => e.type === "comment.published" && e.thread_id === thread.id)).toBe(true);
  } finally {
    for (const s of sockets) s.close();
    resumed?.close();
  }
});

test("the stream tells which version a version.created event made, and none for a comment", async () => {
  const status = await (await api(`/api/review?review=${review}`)).json();
  const s = new Socket(status.lastSeq);
  try {
    const thread = await (await api(`/api/threads?review=${review}`, { method: "POST", body: JSON.stringify({ path: "a.kt", start: 2, end: 2, at: String(status.versions), body: "which version", draft: false }) })).json();
    type Change = { seq: number; events: { type: string; thread_id: number | null; version: number | null }[] };
    const commented = await s.next<Change>("change", (d) => d.events.some((e) => e.type === "comment.published" && e.thread_id === thread.id));
    expect(commented.events.every((e) => e.version === null)).toBe(true);

    f.write("a.kt", lines(22));
    await ok(stet(["version", "create"], { cwd: f.root }));
    const made = await s.next<Change>("change", (d) => d.events.some((e) => e.type === "version.created"));
    expect(made.events.find((e) => e.type === "version.created")).toMatchObject({ role: "agent", thread_id: null, version: status.versions + 1 });
  } finally {
    s.close();
  }
});
