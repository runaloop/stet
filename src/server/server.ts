import index from "../../web/index.html";
import { timingSafeEqual } from "node:crypto";
import diffsWorker from "@pierre/diffs/worker/worker-portable.js" with { type: "text" };
import { basename } from "node:path";
import { openerArgv } from "../core/actions.ts";
import { BUILD } from "../core/build.ts";
import { StetError, findReview, type Ctx } from "../core/context.ts";
import { handleApi, type ServerState } from "./api.ts";
import { alive, readServerInfo, removeServerInfo, reviewUrl, savedPort, savePort, serverToken, writeServerInfo, type RunningServer, type ServerInfo } from "./info.ts";
import { Watcher } from "./watch.ts";

export interface ServeOptions {
  port: number;
  open: boolean;
  printUrlOnly: boolean;
  branch?: string;
  json: boolean;
  /** Run the server on its own and return once it answers. */
  detach?: boolean;
}

function tokenMatches(given: string | null, token: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function hostAllowed(req: Request, port: number): boolean {
  const host = req.headers.get("host") ?? "";
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowed.includes(host)) return false;
  const origin = req.headers.get("origin");
  if (origin && !allowed.some((a) => origin === `http://${a}`)) return false;
  return true;
}

/** The same review events feed the browser's WebSocket and the CLI's event stream. */
function followEvents(state: ServerState, reviewId: number | null, since: number, send: (event: string, data: unknown, id?: number) => void): () => void {
  let last = since;
  let counts = state.ctx.store.changeCounts(reviewId);
  send("hello", { build: BUILD });
  let unwatch = reviewId !== null ? state.watcher?.subscribe(reviewId, (event, data) => send(event, data)) : undefined;
  const timer = setInterval(() => {
    const rows = state.ctx.store.db
      .query<{ seq: number; type: string; role: string; thread_id: number | null; version: number | null }, [number, number, number]>(
        "SELECT e.seq, e.type, e.role, e.thread_id, v.number AS version FROM events e LEFT JOIN versions v ON v.id = e.version_id WHERE e.seq > ? AND (? = 0 OR e.review_id = ?) ORDER BY e.seq LIMIT 200",
      )
      .all(last, reviewId ?? 0, reviewId ?? 0);
    if (rows.length > 0) {
      last = rows[rows.length - 1]!.seq;
      send("change", { seq: last, events: rows }, last);
    }
    const now = state.ctx.store.changeCounts(reviewId);
    const kinds = [...now].filter(([kind, n]) => n > (counts.get(kind) ?? 0)).map(([kind]) => kind);
    counts = now;
    if (kinds.length > 0) send("store", { kinds });
  }, 300);
  return () => {
    clearInterval(timer);
    unwatch?.();
    unwatch = undefined;
  };
}

interface LiveSocket {
  review: number | null;
  since: number;
  stop?: () => void;
}

function eventStream(state: ServerState, req: Request, reviewId: number | null, since: number): Response {
  const encoder = new TextEncoder();
  let ping: ReturnType<typeof setInterval> | undefined;
  let stopEvents = () => {};
  let abort = () => {};
  const cleanup = () => {
    stopEvents();
    clearInterval(ping);
    req.signal.removeEventListener("abort", abort);
  };
  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      send(`retry: 2000\n\n`);
      stopEvents = followEvents(state, reviewId, since, (event, data, id) => send(`${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      ping = setInterval(() => send(`: ping\n\n`), 15_000);
      abort = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          return;
        }
      };
      req.signal.addEventListener("abort", abort, { once: true });
      if (req.signal.aborted) abort();
    },
    cancel: cleanup,
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" },
  });
}

function openBrowser(url: string): void {
  try {
    Bun.spawn(openerArgv(url), { stdout: "ignore", stderr: "ignore", stdin: "ignore" }).unref();
  } catch {
    return;
  }
}

/**
 * The repository's running server when it is of this build. Another build serves another API and another page, so it
 * is stopped, and the server this one starts takes its place on its port.
 */
async function serverOfThisBuild(ctx: Ctx): Promise<RunningServer | null> {
  const existing = await readServerInfo(ctx.repo.commonDir);
  if (!existing || existing.build === BUILD) return existing;
  if (!(await stopProcess(existing.pid))) {
    throw new StetError(`the server of another build (pid ${existing.pid}) did not stop`, 1, "server_running");
  }
  console.error(`stet: stopped the server of another build (${existing.build ?? "without a build id"}) on port ${existing.port}`);
  return null;
}

/** The server a client is sent to: the running one of this build, or one started on its own. */
export async function ensureServer(ctx: Ctx): Promise<RunningServer | null> {
  return (await serverOfThisBuild(ctx)) ?? startDetached(ctx, { port: 0, open: false, printUrlOnly: false, json: false });
}

export async function serve(ctx: Ctx, opts: ServeOptions): Promise<number> {
  const existing = await serverOfThisBuild(ctx);
  if (existing) {
    const mine = await findReview(ctx, opts.branch).catch(() => null);
    const url = reviewUrl(existing, mine?.id);
    report({ ...existing, url }, opts, true);
    if (opts.open) openBrowser(url);
    return 0;
  }
  if (opts.detach) {
    const info = await startDetached(ctx, opts);
    if (!info) {
      console.error("stet serve: the server did not start; run `stet serve` to see why");
      return 1;
    }
    const mine = await findReview(ctx, opts.branch).catch(() => null);
    const url = reviewUrl(info, mine?.id);
    report({ ...info, url }, opts, false);
    if (opts.open) openBrowser(url);
    return 0;
  }
  const review = await findReview(ctx, opts.branch);
  const state: ServerState = { ctx, defaultReview: review?.id ?? null, pinnedNow: new Map(), pinning: new Map() };
  state.watcher = new Watcher(ctx, (id) => state.pinnedNow.get(id) ?? null);
  const token = serverToken(ctx.repo.commonDir);
  let port = 0;

  // Open tabs reconnect to the port they came from, so a restarted server takes the same one when it is free.
  const saved = opts.port ? null : savedPort(ctx.repo.commonDir);
  const listen = (at: number) => Bun.serve<LiveSocket>({
    hostname: "127.0.0.1",
    port: at,
    development: false,
    idleTimeout: 60,
    routes: {
      "/": index,
      "/diffs-worker.js": new Response(diffsWorker, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "max-age=86400" } }),
    },
    websocket: {
      open(ws) {
        ws.data.stop = followEvents(state, ws.data.review, ws.data.since, (event, data) => {
          ws.send(JSON.stringify({ event, data }));
        });
      },
      message() {},
      close(ws) {
        ws.data.stop?.();
      },
    },
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (!url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
      if (!hostAllowed(req, port)) return new Response("forbidden host", { status: 403 });
      const cookie = `stet_${port}`;
      if (url.pathname === "/api/session" && req.method === "GET") {
        const pairs = (req.headers.get("cookie") ?? "").matchAll(/(?:^|;\s*)([^=;]+)=([^;]*)/g);
        for (const m of pairs) if (m[1] === cookie && tokenMatches(m[2]!, token)) return Response.json({ token });
        return Response.json({ error: { code: "unauthorized", message: "no session: open the URL that stet serve printed" } }, { status: 401 });
      }
      const given = req.headers.get("x-stet-token") ?? url.searchParams.get("token");
      if (!tokenMatches(given, token)) return Response.json({ error: { code: "unauthorized", message: "missing or bad token" } }, { status: 401 });
      if (url.pathname === "/api/session" && req.method === "POST") {
        return Response.json({ ok: true }, { headers: { "set-cookie": `${cookie}=${token}; Path=/api/session; HttpOnly; SameSite=Strict` } });
      }
      if (url.pathname === "/api/events") {
        const reviewId = url.searchParams.get("review");
        const lastId = req.headers.get("last-event-id") ?? url.searchParams.get("since");
        const review = reviewId ? Number(reviewId) : null;
        const since = lastId ? Number(lastId) : ctx.store.maxSeq();
        if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
          if (srv.upgrade(req, { data: { review, since } })) return;
          return new Response("websocket upgrade failed", { status: 400 });
        }
        srv.timeout(req, 0);
        return eventStream(state, req, review, since);
      }
      return handleApi(state, req, url);
    },
  });
  let server: ReturnType<typeof listen>;
  try {
    server = listen(opts.port || saved || 0);
  } catch (e) {
    if (!saved) throw e;
    server = listen(0);
  }
  port = server.port!;
  savePort(ctx.repo.commonDir, port);
  const info: ServerInfo = {
    pid: process.pid,
    port,
    token,
    url: `http://127.0.0.1:${port}/#token=${token}`,
    startedAt: new Date().toISOString(),
  };
  writeServerInfo(ctx.repo.commonDir, info);
  const stop = () => {
    removeServerInfo(ctx.repo.commonDir, process.pid);
    server.stop(true);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const url = reviewUrl(info, review?.id);
  report({ ...info, url }, opts, false);
  if (opts.open) openBrowser(url);
  await new Promise(() => {});
  return 0;
}

// A server started by an agent's shell dies with it: harnesses stop background commands after a time limit.
// Detached, it runs in its own systemd unit, or its own session.
async function startDetached(ctx: Ctx, opts: ServeOptions): Promise<RunningServer | null> {
  const compiled = Bun.main.startsWith("/$bunfs/") || /^[A-Z]:[\\/]~BUN[\\/]/i.test(Bun.main);
  const self = compiled ? [process.execPath] : [process.execPath, Bun.main];
  const args = [...self, "serve", "--port", String(opts.port || 0), ...(opts.branch ? ["--branch", opts.branch] : [])];
  // The user manager's PATH may lack the git the shell finds (nix, asdf, linuxbrew).
  const env = Object.entries(process.env).filter(([k]) => k.startsWith("STET_") || k === "PATH");
  const unit = `stet-${basename(ctx.repo.toplevel ?? ctx.repo.cwd).replace(/[^\w.-]/g, "_")}-${Date.now().toString(36)}`;
  const systemd = Bun.which("systemd-run") && process.env.XDG_RUNTIME_DIR
    ? Bun.spawnSync([
        "systemd-run", "--user", "--collect", "--quiet", "--property=StandardOutput=null", `--unit=${unit}`,
        `--working-directory=${ctx.repo.cwd}`, ...env.map(([k, v]) => `--setenv=${k}=${v}`), "--", ...args,
      ], { stdout: "ignore", stderr: "ignore" }).exitCode === 0
    : false;
  if (systemd) {
    const info = await waitForServer(ctx, 50);
    if (info) return info;
  }
  Bun.spawn(args, { cwd: ctx.repo.cwd, stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }).unref();
  return waitForServer(ctx, 100);
}

async function waitForServer(ctx: Ctx, tries: number): Promise<RunningServer | null> {
  for (let i = 0; i < tries; i++) {
    await Bun.sleep(100);
    const info = await readServerInfo(ctx.repo.commonDir);
    if (info) return info;
  }
  return null;
}

/** Stops the repository's server, wherever it was started. */
export async function stopServer(ctx: Ctx): Promise<boolean> {
  const info = await readServerInfo(ctx.repo.commonDir);
  if (!info) return false;
  await stopProcess(info.pid);
  return true;
}

/** Stops a server and waits for its process to end, so its port is free again. */
async function stopProcess(pid: number): Promise<boolean> {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return !alive(pid);
  }
  for (let i = 0; i < 50 && alive(pid); i++) await Bun.sleep(100);
  return !alive(pid);
}

function report(info: ServerInfo, opts: ServeOptions, reused: boolean): void {
  if (opts.json || !process.stdout.isTTY) console.log(JSON.stringify({ url: info.url, pid: info.pid, port: info.port, reused }));
  else if (opts.printUrlOnly) console.log(info.url);
  else console.log(`${reused ? "already running" : "stet review UI"}: ${info.url}`);
}
