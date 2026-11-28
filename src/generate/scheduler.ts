import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { asRow, type JobRow, type TrackRow } from "../catalog/db.js";
import { promptKey } from "../shared/slug.js";
import type { Energy, VocalMode } from "../shared/taxonomy.js";

export interface EnqueueInput {
  prompt: string;
  moods: string[];
  genres: string[];
  useCases: string[];
  durationSlug: string;
  energy: Energy;
  vocals: VocalMode;
  instrumentation: string;
  titleHint?: string;
  priority?: number;
  idempotencyKey?: string;
}

export interface SpendSnapshot {
  dayUsd: number;
  monthUsd: number;
  dailyCapUsd: number;
  monthlyCapUsd: number;
  estimatedUsdPerTrack: number;
}

export class SpendCapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpendCapError";
  }
}

export class DuplicatePromptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicatePromptError";
  }
}

export function enqueueJob(db: DatabaseSync, input: EnqueueInput, now = new Date()): JobRow {
  const idempotencyKey = input.idempotencyKey ?? randomUUID();
  const prior = db.prepare("SELECT * FROM jobs WHERE idempotency_key = ?").get(idempotencyKey) as JobRow | undefined;
  if (prior) return prior;

  const key = promptKey(input.prompt);
  const existingTrack = db.prepare("SELECT id FROM tracks WHERE prompt_key = ? AND status != 'rejected'").get(key) as
    | { id: string }
    | undefined;
  if (existingTrack) {
    throw new DuplicatePromptError("A track with this prompt already exists. Change the brief before queueing another.");
  }
  const existingJob = db.prepare("SELECT id FROM jobs WHERE prompt_key = ? AND status IN ('queued', 'running', 'paused')").get(key) as
    | { id: string }
    | undefined;
  if (existingJob) {
    throw new DuplicatePromptError("This prompt is already queued.");
  }

  const id = randomUUID();
  const createdAt = now.toISOString();
  db.prepare(
    `INSERT INTO jobs (
      id, idempotency_key, priority, status, prompt, prompt_key, title_hint,
      moods_json, genres_json, use_cases_json, duration_slug, energy, vocals, instrumentation,
      attempts, max_attempts, next_run_at, estimated_cost_usd, created_at
    ) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 3, ?, 0, ?)`,
  ).run(
    id,
    idempotencyKey,
    input.priority ?? 0,
    input.prompt,
    key,
    input.titleHint ?? null,
    JSON.stringify(input.moods),
    JSON.stringify(input.genres),
    JSON.stringify(input.useCases),
    input.durationSlug,
    input.energy,
    input.vocals,
    input.instrumentation,
    createdAt,
    createdAt,
  );
  return asRow<JobRow>(db.prepare("SELECT * FROM jobs WHERE id = ?").get(id));
}

export function claimNextJob(db: DatabaseSync, now = new Date()): JobRow | undefined {
  const iso = now.toISOString();
  const candidate = db
    .prepare(
      `SELECT * FROM jobs
       WHERE status = 'queued' AND next_run_at <= ?
       ORDER BY priority DESC, created_at ASC
       LIMIT 1`,
    )
    .get(iso) as JobRow | undefined;
  if (!candidate) return undefined;
  const result = db
    .prepare("UPDATE jobs SET status = 'running', started_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'queued'")
    .run(iso, candidate.id);
  if (result.changes !== 1) return undefined;
  return asRow<JobRow>(db.prepare("SELECT * FROM jobs WHERE id = ?").get(candidate.id));
}

export function pauseJob(db: DatabaseSync, id: string): void {
  db.prepare("UPDATE jobs SET status = 'paused' WHERE id = ? AND status IN ('queued', 'running')").run(id);
}

export function resumeJob(db: DatabaseSync, id: string, now = new Date()): void {
  db.prepare("UPDATE jobs SET status = 'queued', next_run_at = ? WHERE id = ? AND status = 'paused'").run(now.toISOString(), id);
}

export function completeJob(db: DatabaseSync, id: string, trackId: string, costUsd: number, now = new Date()): void {
  db.prepare(
    "UPDATE jobs SET status = 'succeeded', track_id = ?, estimated_cost_usd = ?, finished_at = ?, error = NULL WHERE id = ?",
  ).run(trackId, costUsd, now.toISOString(), id);
}

export function failJob(db: DatabaseSync, id: string, error: string, retryable: boolean, retryAfterMs = 0, now = new Date()): void {
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  if (!job) return;
  const exhausted = !retryable || job.attempts >= job.max_attempts;
  if (exhausted) {
    db.prepare("UPDATE jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(error, now.toISOString(), id);
    return;
  }
  const delay = Math.max(retryAfterMs, backoffMs(job.attempts));
  const next = new Date(now.getTime() + delay).toISOString();
  db.prepare("UPDATE jobs SET status = 'queued', error = ?, next_run_at = ? WHERE id = ?").run(error, next, id);
}

export function backoffMs(attempt: number): number {
  const exponential = Math.min(60_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * Math.min(1_000, exponential));
  return exponential + jitter;
}

export function spendSnapshot(db: DatabaseSync, caps: { dailyCapUsd: number; monthlyCapUsd: number; estimatedUsdPerTrack: number }, now = new Date()): SpendSnapshot {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const day = db.prepare("SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total FROM usage_events WHERE created_at >= ?").get(dayStart) as { total: number };
  const month = db.prepare("SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total FROM usage_events WHERE created_at >= ?").get(monthStart) as { total: number };
  return {
    dayUsd: day.total,
    monthUsd: month.total,
    dailyCapUsd: caps.dailyCapUsd,
    monthlyCapUsd: caps.monthlyCapUsd,
    estimatedUsdPerTrack: caps.estimatedUsdPerTrack,
  };
}

export function assertSpendAllowed(snapshot: SpendSnapshot): void {
  if (snapshot.dayUsd + snapshot.estimatedUsdPerTrack > snapshot.dailyCapUsd) {
    throw new SpendCapError(
      `Daily spend cap is ${snapshot.dailyCapUsd.toFixed(2)} USD. Recorded today: ${snapshot.dayUsd.toFixed(2)} USD.`,
    );
  }
  if (snapshot.monthUsd + snapshot.estimatedUsdPerTrack > snapshot.monthlyCapUsd) {
    throw new SpendCapError(
      `Monthly spend cap is ${snapshot.monthlyCapUsd.toFixed(2)} USD. Recorded this month: ${snapshot.monthUsd.toFixed(2)} USD.`,
    );
  }
}

export function recordUsage(db: DatabaseSync, input: { jobId?: string; kind: string; model?: string; statusCode?: number; costUsd: number }, now = new Date()): void {
  db.prepare(
    "INSERT INTO usage_events (job_id, kind, model, status_code, estimated_cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(input.jobId ?? null, input.kind, input.model ?? null, input.statusCode ?? null, input.costUsd, now.toISOString());
}

export function insertTrack(db: DatabaseSync, track: Omit<TrackRow, "plays" | "downloads"> & { plays?: number; downloads?: number }): void {
  db.prepare(
    `INSERT INTO tracks (
      id, slug, title, description, prompt, prompt_key, status, duration_seconds, duration_slug,
      bpm, musical_key, energy, vocals, instrumentation, moods_json, genres_json, use_cases_json,
      audio_key, audio_bytes, audio_content_type, cover_key, loudness_lufs, peak_db, silence_ratio,
      quality_score, quality_notes, license_name, license_summary, attribution, provider, provider_model,
      estimated_cost_usd, plays, downloads, created_at, published_at
    ) VALUES (
      @id, @slug, @title, @description, @prompt, @prompt_key, @status, @duration_seconds, @duration_slug,
      @bpm, @musical_key, @energy, @vocals, @instrumentation, @moods_json, @genres_json, @use_cases_json,
      @audio_key, @audio_bytes, @audio_content_type, @cover_key, @loudness_lufs, @peak_db, @silence_ratio,
      @quality_score, @quality_notes, @license_name, @license_summary, @attribution, @provider, @provider_model,
      @estimated_cost_usd, @plays, @downloads, @created_at, @published_at
    )`,
  ).run({
    ...track,
    plays: track.plays ?? 0,
    downloads: track.downloads ?? 0,
  });
}

export class RateGate {
  private readonly stamps: number[] = [];

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns a wait in milliseconds, or 0 when a request may start. */
  waitMs(): number {
    const cutoff = this.now() - 60_000;
    while (this.stamps.length > 0 && (this.stamps[0] ?? 0) < cutoff) this.stamps.shift();
    if (this.stamps.length < this.perMinute) return 0;
    const oldest = this.stamps[0] ?? this.now();
    return Math.max(0, oldest + 60_000 - this.now());
  }

  mark(): void {
    this.stamps.push(this.now());
  }
}
