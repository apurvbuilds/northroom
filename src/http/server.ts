import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { asRow, openDatabase, parseJsonArray, type JobRow, type TrackRow } from "../catalog/db.js";
import { collectionTracks, getTrackBySlug, listCollections, searchTracks, toView, type TrackView } from "../catalog/search.js";
import { composeBrief } from "../generate/briefs.js";
import { enqueueJob, pauseJob, resumeJob, spendSnapshot } from "../generate/scheduler.js";
import { RateGate } from "../generate/scheduler.js";
import { tickWorker } from "../generate/worker.js";
import { XaiClient } from "../generate/xai.js";
import { loadEnv, s3Configured, type AppEnv } from "../shared/env.js";
import { DURATIONS, GENRES, MOODS, USE_CASES, genreName, moodName, useCaseName, isEnergy, isVocalMode } from "../shared/taxonomy.js";
import { createObjectStore, isLocalStore } from "../storage/s3.js";
import { adminPage } from "./admin-page.js";
import { filterPage, homePage, layout, trackCard, trackPage, type PageMeta } from "./page.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../");
const webRoot = path.join(root, "web");

export interface App {
  env: AppEnv;
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  close: () => void;
}

export function createApp(env: AppEnv = loadEnv()): App {
  const db = openDatabase(path.isAbsolute(env.databasePath) ? env.databasePath : path.join(root, env.databasePath));
  const store = createObjectStore(env);
  const mediaDir = path.isAbsolute(env.mediaDir) ? env.mediaDir : path.join(root, env.mediaDir);
  const xai = env.xaiApiKey
    ? new XaiClient({
        apiKey: env.xaiApiKey,
        baseUrl: env.xaiBaseUrl,
        textModel: env.textModel,
        imageModel: env.imageModel,
        ...(env.musicModel ? { musicModel: env.musicModel } : {}),
        musicPath: env.musicPath,
      })
    : undefined;
  const musicGate = new RateGate(env.musicRequestsPerMinute);
  let ticking = false;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", env.publicBaseUrl);
    try {
      if (req.method === "GET" && url.pathname === "/api/health") {
        return json(res, 200, { ok: true, musicConfigured: Boolean(env.musicModel), storage: s3Configured(env) ? "s3" : "local" });
      }
      if (req.method === "GET" && url.pathname === "/api/tracks") {
        return json(res, 200, searchTracks(db, filtersFrom(url)));
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/tracks/") && url.pathname.endsWith("/audio")) {
        return streamAudio(url.pathname.split("/")[3] ?? "", url.searchParams.get("download") === "1", res);
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/tracks/") && url.pathname.endsWith("/download")) {
        const slug = url.pathname.split("/")[3] ?? "";
        res.statusCode = 302;
        res.setHeader("Location", `/api/tracks/${slug}/audio?download=1`);
        res.end();
        return;
      }
      if (url.pathname.startsWith("/api/admin/")) return adminApi(req, url, res);
      if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/media/")) return serveMedia(url.pathname.slice("/media/".length), req, res);
      if ((req.method === "GET" || req.method === "HEAD") && isStatic(url.pathname)) return serveStatic(url.pathname, req, res);
      if (req.method !== "GET" && req.method !== "HEAD") return text(res, 405, "Method not allowed");
      return page(url, res);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed.";
      if (url.pathname.startsWith("/api/")) return json(res, 400, { error: message });
      return text(res, 500, message);
    }
  }

  function page(url: URL, res: ServerResponse): void {
    const origin = env.publicBaseUrl;
    if (url.pathname === "/") {
      const trending = searchTracks(db, { limit: 4 }).tracks;
      const recent = searchTracks(db, { limit: 4 }).tracks;
      const downloads = db.prepare("SELECT * FROM tracks WHERE status = 'published' ORDER BY downloads DESC, plays DESC LIMIT 4").all().map((row) => toView(asRow<TrackRow>(row)));
      sendPage(res, { title: `${env.siteName} — background music for films and videos`, description: "Discover instrumental background music by mood, genre, and the video you are making.", path: "/" }, homePage({
        trending,
        recent,
        downloads,
        collections: listCollections(db),
      }));
      return;
    }
    if (url.pathname === "/search") {
      const result = searchTracks(db, filtersFrom(url));
      const q = url.searchParams.get("q") ?? "";
      sendPage(res, { title: q ? `${q} — ${env.siteName}` : `Search — ${env.siteName}`, description: "Search Northroom by mood, use, and the sentence you would say to another creator.", path: `/search${url.search}` }, filterPage(q ? `Results for “${q}”` : "Search", `${result.total} tracks`, result.tracks, origin));
      return;
    }
    if (url.pathname === "/moods") return indexPage(res, "Moods", "Start with the feeling the picture needs.", MOODS, "/mood");
    if (url.pathname === "/genres") return indexPage(res, "Genres", "Instrumentation and tradition, kept separate from mood.", GENRES, "/genre");
    if (url.pathname === "/uses") return indexPage(res, "Uses", "The film, show, or post the music has to serve.", USE_CASES, "/use");
    if (url.pathname === "/collections") {
      const cards = listCollections(db).map((item) => `<a class="collection-card" href="/c/${item.slug}"><strong>${escape(item.title)}</strong><span>${escape(item.description)}</span><em>${item.count} tracks</em></a>`).join("");
      sendPage(res, { title: `Collections — ${env.siteName}`, description: "Shareable collections of background music.", path: "/collections" }, `<section class="page-intro"><h1>Collections</h1><p>Each collection has its own URL.</p></section><div class="collection-grid">${cards}</div>`);
      return;
    }
    const trackMatch = /^\/t\/([a-z0-9-]+)$/.exec(url.pathname);
    if (trackMatch?.[1]) {
      const track = getTrackBySlug(db, trackMatch[1]);
      if (!track) return text(res, 404, "Track not found");
      db.prepare("UPDATE tracks SET plays = plays + 1 WHERE id = ?").run(track.id);
      db.prepare("INSERT INTO events (track_id, kind, created_at) VALUES (?, 'play', ?)").run(track.id, new Date().toISOString());
      sendPage(res, {
        title: `${track.title} — ${env.siteName}`,
        description: track.description,
        path: `/t/${track.slug}`,
        type: "music.song",
        ...(track.coverKey ? { image: `${origin}/media/${track.coverKey}` } : {}),
      }, trackPage(track, origin));
      return;
    }
    const moodMatch = /^\/mood\/([a-z0-9-]+)$/.exec(url.pathname);
    if (moodMatch?.[1]) return category(res, moodName(moodMatch[1]), `Instrumental tracks tagged ${moodName(moodMatch[1]).toLowerCase()}.`, `/mood/${moodMatch[1]}`, searchTracks(db, { mood: moodMatch[1], limit: 24 }).tracks);
    const genreMatch = /^\/genre\/([a-z0-9-]+)$/.exec(url.pathname);
    if (genreMatch?.[1]) return category(res, genreName(genreMatch[1]), `${genreName(genreMatch[1])} background music.`, `/genre/${genreMatch[1]}`, searchTracks(db, { genre: genreMatch[1], limit: 24 }).tracks);
    const useMatch = /^\/use\/([a-z0-9-]+)$/.exec(url.pathname);
    if (useMatch?.[1]) return category(res, useCaseName(useMatch[1]), `Music chosen for ${useCaseName(useMatch[1]).toLowerCase()}.`, `/use/${useMatch[1]}`, searchTracks(db, { useCase: useMatch[1], limit: 24 }).tracks);
    const collectionMatch = /^\/c\/([a-z0-9-]+)$/.exec(url.pathname);
    if (collectionMatch?.[1]) {
      const found = collectionTracks(db, collectionMatch[1]);
      if (!found) return text(res, 404, "Collection not found");
      sendPage(res, { title: `${found.collection.title} — ${env.siteName}`, description: found.collection.description, path: `/c/${found.collection.slug}` }, `<section class="page-intro"><h1>${escape(found.collection.title)}</h1><p>${escape(found.collection.description)}</p></section><div class="grid">${found.tracks.map((track) => trackCard(track, origin)).join("")}</div>`);
      return;
    }
    if (url.pathname === "/about") {
      sendPage(res, { title: `About — ${env.siteName}`, description: "What Northroom licenses, and what it does not.", path: "/about" }, aboutHtml());
      return;
    }
    if (url.pathname === "/admin") {
      sendPage(res, { title: `Library desk — ${env.siteName}`, description: "Queue, review, and spend for this Northroom instance.", path: "/admin" }, adminPage({
        stats: stats(),
        jobs: db.prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT 30").all().map((row) => asRow<JobRow>(row)),
        review: db.prepare("SELECT * FROM tracks WHERE status = 'review' ORDER BY created_at DESC LIMIT 20").all().map((row) => toView(asRow<TrackRow>(row))),
        musicConfigured: Boolean(env.musicModel && env.xaiApiKey),
        musicNote: musicNote(),
        caps: {
          daily: env.dailySpendCapUsd,
          monthly: env.monthlySpendCapUsd,
          perTrack: env.estimatedUsdPerTrack,
          rpm: env.musicRequestsPerMinute,
          concurrency: env.musicConcurrency,
        },
      }));
      return;
    }
    if (url.pathname === "/sitemap.xml") return sitemap(res);
    if (url.pathname === "/robots.txt") return text(res, 200, `User-agent: *\nAllow: /\nSitemap: ${env.publicBaseUrl}/sitemap.xml\n`);
    text(res, 404, "Not found");
  }

  function category(res: ServerResponse, title: string, description: string, pathName: string, tracks: TrackView[]): void {
    sendPage(res, { title: `${title} — ${env.siteName}`, description, path: pathName }, filterPage(title, description, tracks, env.publicBaseUrl));
  }

  function indexPage(res: ServerResponse, title: string, intro: string, items: readonly { slug: string; name: string }[], prefix: string): void {
    const cards = items.map((item) => `<a class="collection-card" href="${prefix}/${item.slug}"><strong>${escape(item.name)}</strong></a>`).join("");
    sendPage(res, { title: `${title} — ${env.siteName}`, description: intro, path: prefix + "s" }, `<section class="page-intro"><h1>${escape(title)}</h1><p>${escape(intro)}</p></section><div class="collection-grid">${cards}</div>`);
  }

  function sendPage(res: ServerResponse, meta: PageMeta, body: string): void {
    html(res, 200, layout(meta, body, env.siteName, env.publicBaseUrl));
  }

  async function streamAudio(slug: string, download: boolean, res: ServerResponse): Promise<void> {
    const track = getTrackBySlug(db, slug, true);
    if (!track || (track.status !== "published" && track.status !== "review")) return text(res, 404, "Track not found");
    if (download && track.status === "published") {
      db.prepare("UPDATE tracks SET downloads = downloads + 1 WHERE id = ?").run(track.id);
      db.prepare("INSERT INTO events (track_id, kind, created_at) VALUES (?, 'download', ?)").run(track.id, new Date().toISOString());
    }
    if (!isLocalStore(store)) {
      const target = await store.playbackUrl(track.audioKey, env.publicBaseUrl);
      res.statusCode = 302;
      res.setHeader("Location", target);
      res.end();
      return;
    }
    const file = path.join(mediaDir, ...track.audioKey.split("/"));
    if (!existsSync(file)) return text(res, 404, "Audio file missing");
    const stat = statSync(file);
    res.statusCode = 200;
    res.setHeader("Content-Type", track.audioKey.endsWith(".wav") ? "audio/wav" : "audio/mpeg");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "public, max-age=3600");
    if (download) res.setHeader("Content-Disposition", `attachment; filename="${track.slug}${path.extname(file)}"`);
    createReadStream(file).pipe(res);
  }

  function serveMedia(encoded: string, req: IncomingMessage, res: ServerResponse): void {
    const key = decodeURIComponent(encoded);
    const file = path.join(mediaDir, ...key.split("/").filter((part) => part && part !== "." && part !== ".."));
    if (!file.startsWith(mediaDir) || !existsSync(file)) return text(res, 404, "Missing media");
    const ext = path.extname(file);
    res.statusCode = 200;
    res.setHeader("Content-Type", ext === ".svg" ? "image/svg+xml" : ext === ".wav" ? "audio/wav" : "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=86400");
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  }

  async function adminApi(req: IncomingMessage, url: URL, res: ServerResponse): Promise<void> {
    if (!authorized(req)) return json(res, 401, { error: "Send the admin token as Authorization: Bearer, or leave ADMIN_TOKEN unset for local use." });
    if (req.method === "GET" && url.pathname === "/api/admin/stats") return json(res, 200, stats());
    if (req.method === "POST" && url.pathname === "/api/admin/jobs") {
      if (!env.musicModel || !xai) return json(res, 409, { error: "XAI_MUSIC_MODEL is unset. Northroom will not call an undocumented music endpoint." });
      const body = await readBody(req);
      const mood = String(body.mood ?? "");
      const genre = String(body.genre ?? "");
      const useCase = String(body.useCase ?? "");
      const duration = String(body.duration ?? "30-60s");
      const energy = String(body.energy ?? "medium");
      const vocals = String(body.vocals ?? "instrumental");
      if (!isEnergy(energy) || !isVocalMode(vocals)) return json(res, 400, { error: "Energy or vocals is invalid." });
      const prompt = String(body.prompt ?? "").trim() || composeBrief({
        mood,
        genre,
        useCase,
        durationSlug: duration,
        energy,
        vocals,
        instrumentation: String(body.instrumentation ?? "acoustic guitar and light percussion"),
        ...(body.scene ? { scene: String(body.scene) } : {}),
      });
      const job = enqueueJob(db, {
        prompt,
        moods: [mood],
        genres: [genre],
        useCases: [useCase],
        durationSlug: duration,
        energy,
        vocals,
        instrumentation: String(body.instrumentation ?? ""),
        ...(body.titleHint ? { titleHint: String(body.titleHint) } : {}),
        priority: Number(body.priority ?? 0),
        ...(body.idempotencyKey ? { idempotencyKey: String(body.idempotencyKey) } : {}),
      });
      void pump();
      return json(res, 201, job);
    }
    const pause = /^\/api\/admin\/jobs\/([^/]+)\/pause$/.exec(url.pathname);
    if (req.method === "POST" && pause?.[1]) {
      pauseJob(db, pause[1]);
      return json(res, 200, { ok: true });
    }
    const resume = /^\/api\/admin\/jobs\/([^/]+)\/resume$/.exec(url.pathname);
    if (req.method === "POST" && resume?.[1]) {
      resumeJob(db, resume[1]);
      void pump();
      return json(res, 200, { ok: true });
    }
    const decision = /^\/api\/admin\/tracks\/([^/]+)\/decision$/.exec(url.pathname);
    if (req.method === "POST" && decision?.[1]) {
      const body = await readBody(req);
      const status = String(body.status ?? "");
      if (status !== "published" && status !== "rejected" && status !== "review") {
        return json(res, 400, { error: "Status must be published, rejected, or review." });
      }
      const publishedAt = status === "published" ? new Date().toISOString() : null;
      db.prepare("UPDATE tracks SET status = ?, published_at = ? WHERE id = ?").run(status, publishedAt, decision[1]);
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/tick") {
      if (!xai) return json(res, 409, { error: "XAI_API_KEY is unset." });
      const result = await tickWorker({
        db,
        xai,
        store,
        estimatedUsdPerTrack: env.estimatedUsdPerTrack,
        dailyCapUsd: env.dailySpendCapUsd,
        monthlyCapUsd: env.monthlySpendCapUsd,
        musicGate,
      });
      return json(res, 200, result);
    }
    return json(res, 404, { error: "Unknown admin route" });
  }

  async function pump(): Promise<void> {
    if (ticking || !xai || !env.musicModel) return;
    ticking = true;
    try {
      for (let i = 0; i < env.musicConcurrency; i += 1) {
        const result = await tickWorker({
          db,
          xai,
          store,
          estimatedUsdPerTrack: env.estimatedUsdPerTrack,
          dailyCapUsd: env.dailySpendCapUsd,
          monthlyCapUsd: env.monthlySpendCapUsd,
          musicGate,
        });
        if (!result.processed) break;
      }
    } finally {
      ticking = false;
    }
  }

  function authorized(req: IncomingMessage): boolean {
    if (!env.adminToken) return true;
    const header = req.headers.authorization ?? "";
    return header === `Bearer ${env.adminToken}`;
  }

  function stats() {
    const tracks = db.prepare("SELECT COUNT(*) AS total FROM tracks").get() as { total: number };
    const published = db.prepare("SELECT COUNT(*) AS total FROM tracks WHERE status = 'published'").get() as { total: number };
    const review = db.prepare("SELECT COUNT(*) AS total FROM tracks WHERE status = 'review'").get() as { total: number };
    const jobs = db.prepare("SELECT COUNT(*) AS total FROM jobs").get() as { total: number };
    const succeeded = db.prepare("SELECT COUNT(*) AS total FROM jobs WHERE status = 'succeeded'").get() as { total: number };
    const failed = db.prepare("SELECT COUNT(*) AS total FROM jobs WHERE status = 'failed'").get() as { total: number };
    const pending = db.prepare("SELECT COUNT(*) AS total FROM jobs WHERE status IN ('queued', 'running', 'paused')").get() as { total: number };
    const storage = db.prepare("SELECT COALESCE(SUM(audio_bytes), 0) AS total FROM tracks").get() as { total: number };
    const plays = db.prepare("SELECT COALESCE(SUM(plays), 0) AS total FROM tracks").get() as { total: number };
    const downloads = db.prepare("SELECT COALESCE(SUM(downloads), 0) AS total FROM tracks").get() as { total: number };
    const spend = spendSnapshot(db, {
      dailyCapUsd: env.dailySpendCapUsd,
      monthlyCapUsd: env.monthlySpendCapUsd,
      estimatedUsdPerTrack: env.estimatedUsdPerTrack,
    });
    return {
      tracks: tracks.total,
      published: published.total,
      review: review.total,
      jobs: jobs.total,
      succeeded: succeeded.total,
      failed: failed.total,
      pending: pending.total,
      storageBytes: storage.total,
      spendMonth: spend.monthUsd,
      spendDay: spend.dayUsd,
      plays: plays.total,
      downloads: downloads.total,
    };
  }

  function musicNote(): string {
    if (!env.xaiApiKey) return "Add XAI_API_KEY to .env. The catalogue still runs. Generation stays closed.";
    if (!env.musicModel) {
      return "XAI_API_KEY is set. XAI_MUSIC_MODEL is not. On 28 Nov 2026, docs.x.ai published no music model and POST /v1/audio/generations returned HTTP 404. Generation stays closed until you set a documented model.";
    }
    return `Music model ${env.musicModel} is configured. New tracks land in review. They are not published by the worker.`;
  }

  function sitemap(res: ServerResponse): void {
    const tracks = db.prepare("SELECT slug, published_at FROM tracks WHERE status = 'published'").all() as Array<{ slug: string; published_at: string }>;
    const collections = db.prepare("SELECT slug FROM collections").all() as Array<{ slug: string }>;
    const urls = [
      "/",
      "/moods",
      "/genres",
      "/uses",
      "/collections",
      "/about",
      ...MOODS.map((item) => `/mood/${item.slug}`),
      ...GENRES.map((item) => `/genre/${item.slug}`),
      ...USE_CASES.map((item) => `/use/${item.slug}`),
      ...DURATIONS.map((item) => `/search?duration=${item.slug}`),
      ...collections.map((item) => `/c/${item.slug}`),
      ...tracks.map((item) => `/t/${item.slug}`),
    ];
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((item) => `  <url><loc>${env.publicBaseUrl}${item}</loc></url>`).join("\n")}\n</urlset>\n`;
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.end(body);
  }

  return {
    env,
    handle,
    close: () => db.close(),
  };
}

function filtersFrom(url: URL) {
  const query = (name: string): string | undefined => {
    const value = url.searchParams.get(name);
    return value && value.length > 0 ? value : undefined;
  };
  const number = (name: string): number | undefined => {
    const raw = query(name);
    if (!raw) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const bpmMin = number("bpmMin");
  const bpmMax = number("bpmMax");
  const limit = number("limit");
  const offset = number("offset");
  return {
    ...(query("q") !== undefined ? { q: query("q") as string } : {}),
    ...(query("mood") !== undefined ? { mood: query("mood") as string } : {}),
    ...(query("genre") !== undefined ? { genre: query("genre") as string } : {}),
    ...(query("use") !== undefined ? { useCase: query("use") as string } : {}),
    ...(query("duration") !== undefined ? { duration: query("duration") as string } : {}),
    ...(query("energy") !== undefined ? { energy: query("energy") as string } : {}),
    ...(query("vocals") !== undefined ? { vocals: query("vocals") as string } : {}),
    ...(bpmMin !== undefined ? { bpmMin } : {}),
    ...(bpmMax !== undefined ? { bpmMax } : {}),
    limit: limit ?? 24,
    offset: offset ?? 0,
  };
}

function aboutHtml(): string {
  return `<article class="prose">
    <h1>About Northroom</h1>
    <p>Northroom is a self-hosted catalogue for instrumental background music. The software is Apache-2.0. That license covers the code. It does not cover audio another person generates with their own API account.</p>
    <h2>Three licenses, kept apart</h2>
    <ol>
      <li><strong>Source code.</strong> Apache License 2.0. Fork it, run it, change it.</li>
      <li><strong>Seed tracks in this demo.</strong> Synthesized by the seeder and marked CC0 1.0 on each track page. They are placeholders so the product can be heard before a generation API exists.</li>
      <li><strong>Generated tracks.</strong> Owned and licensed under the provider terms that applied to the API account at generation time. Northroom stores the provider name and a plain-language summary. It does not stamp “royalty-free” on them.</li>
    </ol>
    <h2>What xAI publishes today</h2>
    <p>Checked against docs.x.ai and the public OpenAPI spec on 28 November 2026. The spec lists images, videos, voice, and text. It does not list a music generation path. A live POST to <code>/v1/audio/generations</code> returned HTTP 404. Voice audio from text-to-speech is watermarked speech, not a music library. Video models can include a soundtrack, but a 15-second clip is the wrong artifact and the wrong price for this catalogue.</p>
    <p>When a documented music model appears, set <code>XAI_MUSIC_MODEL</code> and the worker will call it. Until then the queue refuses to spend.</p>
    <h2>Rate limits</h2>
    <p>Published text and voice limits scale with spend tier. Image and video limits are separate. There is no published music RPM, so Northroom uses the ceilings in <code>.env</code> and records estimated cost. Those ceilings are not your account’s tier. Read them in the console at console.x.ai before you raise them.</p>
  </article>`;
}

function serveStatic(pathname: string, req: IncomingMessage, res: ServerResponse): void {
  const file = pathname === "/" ? "" : pathname.slice(1);
  const target = path.join(webRoot, file);
  if (!target.startsWith(webRoot) || !existsSync(target)) return text(res, 404, "Missing file");
  const ext = path.extname(target);
  const types: Record<string, string> = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
  };
  res.statusCode = 200;
  res.setHeader("Content-Type", types[ext] ?? "application/octet-stream");
  res.setHeader("Cache-Control", "public, max-age=300");
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(target).pipe(res);
}

function isStatic(pathname: string): boolean {
  return ["/styles.css", "/player.js", "/admin.js", "/favicon.svg", "/og-default.svg"].includes(pathname);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

function html(res: ServerResponse, status: number, body: string): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(body);
}

function text(res: ServerResponse, status: number, body: string): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end(body);
}

function escape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  const type = req.headers["content-type"] ?? "";
  if (type.includes("application/json")) return JSON.parse(raw) as Record<string, unknown>;
  const params = new URLSearchParams(raw);
  return Object.fromEntries(params.entries());
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isDirectRun) {
  const env = loadEnv();
  const app = createApp(env);
  const server = createServer((req, res) => {
    void app.handle(req, res);
  });
  server.listen(env.port, env.host, () => {
    console.log(`${env.siteName} listening on http://${env.host}:${env.port}`);
  });
}

void parseJsonArray;
