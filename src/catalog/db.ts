import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql");

export type TrackStatus = "review" | "published" | "rejected";
export type JobStatus = "queued" | "running" | "paused" | "succeeded" | "failed" | "rejected";

export interface TrackRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  prompt: string;
  prompt_key: string;
  status: TrackStatus;
  duration_seconds: number;
  duration_slug: string;
  bpm: number | null;
  musical_key: string | null;
  energy: string;
  vocals: string;
  instrumentation: string;
  moods_json: string;
  genres_json: string;
  use_cases_json: string;
  audio_key: string;
  audio_bytes: number;
  audio_content_type: string;
  cover_key: string | null;
  loudness_lufs: number | null;
  peak_db: number | null;
  silence_ratio: number | null;
  quality_score: number | null;
  quality_notes: string;
  license_name: string;
  license_summary: string;
  attribution: string | null;
  provider: string;
  provider_model: string | null;
  estimated_cost_usd: number;
  plays: number;
  downloads: number;
  created_at: string;
  published_at: string | null;
}

export interface JobRow {
  id: string;
  idempotency_key: string;
  priority: number;
  status: JobStatus;
  prompt: string;
  prompt_key: string;
  title_hint: string | null;
  moods_json: string;
  genres_json: string;
  use_cases_json: string;
  duration_slug: string;
  energy: string;
  vocals: string;
  instrumentation: string;
  attempts: number;
  max_attempts: number;
  next_run_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  track_id: string | null;
  estimated_cost_usd: number;
  created_at: string;
}

export interface CollectionRow {
  slug: string;
  title: string;
  description: string;
  kind: string;
  track_ids_json: string;
}

export function openDatabase(databasePath: string): DatabaseSync {
  mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(readFileSync(schemaPath, "utf8"));
  return db;
}

export function asRow<T>(value: unknown): T {
  return value as T;
}

export function parseJsonArray(value: string): string[] {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
    throw new Error("Expected a JSON array of strings.");
  }
  return parsed;
}
