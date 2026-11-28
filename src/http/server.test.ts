import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "./server.js";
import type { AppEnv } from "../shared/env.js";

test("homepage, track page, search, and sitemap respond", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "northroom-http-"));
  const env: AppEnv = {
    xaiApiKey: undefined,
    xaiBaseUrl: "https://api.x.ai/v1",
    textModel: "grok-4.7",
    imageModel: "grok-imagine-image-2.0",
    musicModel: undefined,
    musicPath: "/v1/audio/generations",
    dailySpendCapUsd: 5,
    monthlySpendCapUsd: 50,
    estimatedUsdPerTrack: 0.08,
    musicRequestsPerMinute: 4,
    musicConcurrency: 1,
    imageRequestsPerMinute: 6,
    imageConcurrency: 1,
    awsRegion: undefined,
    awsAccessKeyId: undefined,
    awsSecretAccessKey: undefined,
    s3BucketName: undefined,
    s3Endpoint: undefined,
    s3ForcePathStyle: false,
    s3PublicBaseUrl: undefined,
    port: 0,
    host: "127.0.0.1",
    databasePath: path.join(dir, "northroom.sqlite"),
    mediaDir: path.join(dir, "media"),
    publicBaseUrl: "http://127.0.0.1:9",
    adminToken: "desk-secret",
    siteName: "Northroom",
  };
  const { openDatabase } = await import("../catalog/db.js");
  const { insertTrack } = await import("../generate/scheduler.js");
  const db = openDatabase(env.databasePath);
  insertTrack(db, {
    id: "track-1",
    slug: "kitchen-light",
    title: "Kitchen Light",
    description: "Warm acoustic bed for a family travel vlog.",
    prompt: "Warm acoustic bed for a family travel vlog.",
    prompt_key: "warm acoustic bed for a family travel vlog.",
    status: "published",
    duration_seconds: 42,
    duration_slug: "30-60s",
    bpm: 104,
    musical_key: null,
    energy: "medium",
    vocals: "instrumental",
    instrumentation: "guitar",
    moods_json: JSON.stringify(["happy-uplifting"]),
    genres_json: JSON.stringify(["acoustic"]),
    use_cases_json: JSON.stringify(["travel"]),
    audio_key: "audio/seed/kitchen-light.wav",
    audio_bytes: 12,
    audio_content_type: "audio/wav",
    cover_key: null,
    loudness_lufs: -15,
    peak_db: -3,
    silence_ratio: 0.02,
    quality_score: 0.9,
    quality_notes: "",
    license_name: "CC0 1.0",
    license_summary: "Public domain seed.",
    attribution: null,
    provider: "northroom-seed",
    provider_model: null,
    estimated_cost_usd: 0,
    created_at: "2026-11-28T00:00:00Z",
    published_at: "2026-11-28T00:00:00Z",
  });
  db.prepare("INSERT INTO collections (slug, title, description, kind, track_ids_json) VALUES ('happy-family', 'Happy family moments', 'Warm beds.', 'curated', ?)").run(JSON.stringify(["track-1"]));
  db.close();

  const app = createApp(env);
  const server = createServer((req, res) => {
    void app.handle(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const base = `http://127.0.0.1:${address.port}`;

  const home = await fetch(`${base}/`);
  const homeHtml = await home.text();
  assert.equal(home.status, 200);
  assert.match(homeHtml, /Kitchen Light/);
  assert.match(homeHtml, /og:title/);

  const track = await fetch(`${base}/t/kitchen-light`);
  const trackHtml = await track.text();
  assert.equal(track.status, 200);
  assert.match(trackHtml, /CC0 1.0/);
  assert.match(trackHtml, /MusicRecording/);

  const search = await fetch(`${base}/api/tracks?q=${encodeURIComponent("happy travel vlog")}`);
  const body = await search.json() as { total: number };
  assert.equal(body.total, 1);

  const collection = await fetch(`${base}/c/happy-family`);
  assert.match(await collection.text(), /Happy family moments/);

  const sitemap = await fetch(`${base}/sitemap.xml`);
  assert.match(await sitemap.text(), /\/t\/kitchen-light/);

  const denied = await fetch(`${base}/api/admin/jobs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(denied.status, 401);

  const closed = await fetch(`${base}/api/admin/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer desk-secret" },
    body: JSON.stringify({ mood: "peaceful", genre: "piano", useCase: "tutorials", duration: "30-60s", instrumentation: "piano" }),
  });
  assert.equal(closed.status, 409);

  server.close();
  app.close();
});
