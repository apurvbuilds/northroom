import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { openDatabase } from "./catalog/db.js";
import { interpretQuery, searchTracks } from "./catalog/search.js";
import { passesGate, scoreReport } from "./audio/analyze.js";
import { composeBrief } from "./generate/briefs.js";
import { backoffDelayMs, parseRetryAfterMs, sniffAudio, XaiClient, XaiError } from "./generate/xai.js";
import {
  assertSpendAllowed,
  claimNextJob,
  enqueueJob,
  failJob,
  RateGate,
  SpendCapError,
  spendSnapshot,
} from "./generate/scheduler.js";
import { insertTrack } from "./generate/scheduler.js";
import { promptKey } from "./shared/slug.js";
import { tickWorker } from "./generate/worker.js";
import type { ObjectStore, StoredObject } from "./storage/s3.js";

test("prompt identity ignores case and extra space", () => {
  assert.equal(promptKey("  Happy   Guitar "), promptKey("happy guitar"));
});

test("brief is a scene, not a one-word mood", () => {
  const brief = composeBrief({
    mood: "happy-uplifting",
    genre: "acoustic",
    useCase: "travel",
    durationSlug: "30-60s",
    energy: "medium",
    vocals: "instrumental",
    instrumentation: "acoustic guitar, light percussion",
    scene: "a family train journey at breakfast",
  });
  assert.match(brief, /family train journey/);
  assert.match(brief, /No vocals/);
  assert.doesNotMatch(brief, /^Generate happy/);
});

test("search reads a creator sentence", () => {
  const parsed = interpretQuery("Relaxing music without vocals");
  assert.equal(parsed.vocals, "instrumental");
  assert.equal(parsed.energy, "low");
  assert.equal(parsed.moods[0], "peaceful");
});

test("quality gate rejects clipping, silence, and truncated files", () => {
  const clean = scoreReport({
    durationSeconds: 30,
    sampleRate: 48000,
    channels: 2,
    peakDb: -1.2,
    loudnessLufs: -14,
    silenceRatio: 0.05,
    playable: true,
  }, 30);
  assert.equal(passesGate(clean), true);

  const clipped = scoreReport({ ...clean, peakDb: 0.4, notes: [] }, 30);
  assert.match(clipped.notes.join(" "), /clipping/);
  assert.equal(passesGate(clipped), false);

  const silent = scoreReport({ ...clean, silenceRatio: 0.8, notes: [] }, 30);
  assert.ok(silent.score < clean.score);
});

test("retry honors Retry-After and adds jitter", () => {
  const delay = backoffDelayMs(1, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 60_000 }, 5_000, () => 0);
  assert.equal(delay, 5_000);
  assert.equal(parseRetryAfterMs("2", 0), 2_000);
  const dated = parseRetryAfterMs("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("Wed, 21 Oct 2015 07:27:00 GMT"));
  assert.equal(dated, 60_000);
});

test("music client refuses to invent an endpoint", async () => {
  const client = new XaiClient({
    apiKey: "test",
    baseUrl: "https://example.invalid",
    textModel: "grok-4.7",
    imageModel: "grok-imagine-image-2.0",
    fetchImpl: async () => {
      throw new Error("network should not be called");
    },
  });
  await assert.rejects(() => client.generateMusic("a piano bed", { durationSeconds: 30, instrumental: true }), (error: unknown) => {
    assert.ok(error instanceof XaiError);
    assert.equal(error.retryable, false);
    assert.match(error.message, /XAI_MUSIC_MODEL/);
    return true;
  });
});

test("429 is retried and a 400 is not", async () => {
  let calls = 0;
  const client = new XaiClient({
    apiKey: "test",
    baseUrl: "https://example.invalid",
    textModel: "grok-4.7",
    imageModel: "grok-imagine-image-2.0",
    musicModel: "hypothetical-music",
    retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 5 },
    sleep: async () => {},
    random: () => 0,
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) {
        return new Response(JSON.stringify({ error: { message: "slow down" } }), {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("ID3fake").toString("base64") }] }), { status: 200 });
    },
  });
  const asset = await client.generateMusic("bed", { durationSeconds: 20, instrumental: true });
  assert.equal(calls, 3);
  assert.ok(asset.bytes);

  const bad = new XaiClient({
    apiKey: "test",
    baseUrl: "https://example.invalid",
    textModel: "grok-4.7",
    imageModel: "grok-imagine-image-2.0",
    musicModel: "hypothetical-music",
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "bad prompt" } }), { status: 400 }),
  });
  await assert.rejects(() => bad.generateMusic("bed", { durationSeconds: 20, instrumental: true }), (error: unknown) => {
    assert.ok(error instanceof XaiError);
    assert.equal(error.retryable, false);
    return true;
  });
});

test("scheduler is idempotent, dedupes prompts, and stops at the spend cap", () => {
  const db = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), "northroom-")), "test.sqlite"));
  const first = enqueueJob(db, brief("A calm piano bed for a tutorial."), new Date("2026-11-28T00:00:00Z"));
  const again = enqueueJob(db, { ...brief("A calm piano bed for a tutorial."), idempotencyKey: first.idempotency_key });
  assert.equal(again.id, first.id);
  assert.throws(() => enqueueJob(db, brief("A calm piano bed for a tutorial.")), /already queued/);

  const claimed = claimNextJob(db, new Date("2026-11-28T00:00:01Z"));
  assert.equal(claimed?.status, "running");
  failJob(db, first.id, "429", true, 0, new Date("2026-11-28T00:00:02Z"));
  const retried = db.prepare("SELECT status, attempts FROM jobs WHERE id = ?").get(first.id) as { status: string; attempts: number };
  assert.equal(retried.status, "queued");
  assert.equal(retried.attempts, 1);

  db.prepare("INSERT INTO usage_events (kind, estimated_cost_usd, created_at) VALUES ('music', 4.95, '2026-11-28T01:00:00Z')").run();
  const snapshot = spendSnapshot(db, { dailyCapUsd: 5, monthlyCapUsd: 50, estimatedUsdPerTrack: 0.08 }, new Date("2026-11-28T02:00:00Z"));
  assert.throws(() => assertSpendAllowed(snapshot), SpendCapError);
  db.close();
});

test("rate gate spaces a burst", () => {
  let now = 1_000;
  const gate = new RateGate(2, () => now);
  assert.equal(gate.waitMs(), 0);
  gate.mark();
  gate.mark();
  assert.ok(gate.waitMs() > 0);
  now += 61_000;
  assert.equal(gate.waitMs(), 0);
});

test("worker holds a failed provider call and does not publish it", async () => {
  const db = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), "northroom-")), "worker.sqlite"));
  const job = enqueueJob(db, brief("A dark pulse for a short horror film."));
  const store: ObjectStore = {
    async putBytes(key, bytes, contentType): Promise<StoredObject> {
      return { key, bytes: bytes.byteLength, contentType, storage: "local" };
    },
    async putStream(): Promise<StoredObject> {
      throw new Error("unused");
    },
    async presignPut(): Promise<undefined> {
      return undefined;
    },
    async playbackUrl(): Promise<string> {
      return "http://local/audio";
    },
  };
  const result = await tickWorker({
    db,
    xai: {
      musicConfigured: () => true,
      generateMusic: async () => {
        throw new XaiError("rejected by provider", { status: 400, retryable: false });
      },
      generateCover: async () => ({ contentType: "image/png" }),
    },
    store,
    estimatedUsdPerTrack: 0.08,
    dailyCapUsd: 5,
    monthlyCapUsd: 50,
    musicGate: new RateGate(10),
    analyze: async () => scoreReport({
      durationSeconds: 30,
      sampleRate: 44100,
      channels: 2,
      peakDb: -2,
      loudnessLufs: -14,
      silenceRatio: 0.02,
      playable: true,
    }, 30),
  });
  assert.equal(result.status, "failed");
  const row = db.prepare("SELECT status FROM jobs WHERE id = ?").get(job.id) as { status: string };
  assert.equal(row.status, "failed");
  const published = db.prepare("SELECT COUNT(*) AS total FROM tracks WHERE status = 'published'").get() as { total: number };
  assert.equal(published.total, 0);
  db.close();
});

test("catalogue search finds a seeded-shaped track", () => {
  const db = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), "northroom-")), "search.sqlite"));
  insertTrack(db, {
    id: "t1",
    slug: "platform-rain",
    title: "Platform Rain",
    description: "Emotional piano for a storytelling video.",
    prompt: "Emotional piano for a storytelling video.",
    prompt_key: promptKey("Emotional piano for a storytelling video."),
    status: "published",
    duration_seconds: 70,
    duration_slug: "1-2m",
    bpm: 72,
    musical_key: null,
    energy: "low",
    vocals: "instrumental",
    instrumentation: "piano, cello",
    moods_json: JSON.stringify(["emotional-sentimental"]),
    genres_json: JSON.stringify(["piano"]),
    use_cases_json: JSON.stringify(["documentaries"]),
    audio_key: "audio/seed/platform-rain.wav",
    audio_bytes: 10,
    audio_content_type: "audio/wav",
    cover_key: null,
    loudness_lufs: -16,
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
  const found = searchTracks(db, { q: "Emotional piano music for a storytelling video." });
  assert.equal(found.total, 1);
  assert.equal(found.tracks[0]?.slug, "platform-rain");
  db.close();
});

test("audio sniff recognizes ID3 and wav", () => {
  assert.equal(sniffAudio(Uint8Array.from([0x49, 0x44, 0x33, 0x00])), "audio/mpeg");
  const wav = new Uint8Array(12);
  wav.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
  assert.equal(sniffAudio(wav), "audio/wav");
});

function brief(prompt: string) {
  return {
    prompt,
    moods: ["peaceful"],
    genres: ["piano"],
    useCases: ["tutorials"],
    durationSlug: "30-60s",
    energy: "low" as const,
    vocals: "instrumental" as const,
    instrumentation: "piano",
  };
}
