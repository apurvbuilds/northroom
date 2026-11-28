CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt TEXT NOT NULL,
  prompt_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('review', 'published', 'rejected')),
  duration_seconds REAL NOT NULL,
  duration_slug TEXT NOT NULL,
  bpm INTEGER,
  musical_key TEXT,
  energy TEXT NOT NULL,
  vocals TEXT NOT NULL,
  instrumentation TEXT NOT NULL,
  moods_json TEXT NOT NULL,
  genres_json TEXT NOT NULL,
  use_cases_json TEXT NOT NULL,
  audio_key TEXT NOT NULL,
  audio_bytes INTEGER NOT NULL,
  audio_content_type TEXT NOT NULL,
  cover_key TEXT,
  loudness_lufs REAL,
  peak_db REAL,
  silence_ratio REAL,
  quality_score REAL,
  quality_notes TEXT NOT NULL DEFAULT '',
  license_name TEXT NOT NULL,
  license_summary TEXT NOT NULL,
  attribution TEXT,
  provider TEXT NOT NULL,
  provider_model TEXT,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  published_at TEXT
);

CREATE INDEX IF NOT EXISTS tracks_status_published ON tracks (status, published_at DESC);
CREATE INDEX IF NOT EXISTS tracks_prompt_key ON tracks (prompt_key);

CREATE TABLE IF NOT EXISTS collections (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  kind TEXT NOT NULL,
  track_ids_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'paused', 'succeeded', 'failed', 'rejected')),
  prompt TEXT NOT NULL,
  prompt_key TEXT NOT NULL,
  title_hint TEXT,
  moods_json TEXT NOT NULL,
  genres_json TEXT NOT NULL,
  use_cases_json TEXT NOT NULL,
  duration_slug TEXT NOT NULL,
  energy TEXT NOT NULL,
  vocals TEXT NOT NULL,
  instrumentation TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_run_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  error TEXT,
  track_id TEXT,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS jobs_ready ON jobs (status, priority DESC, next_run_at);

CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT,
  kind TEXT NOT NULL,
  model TEXT,
  status_code INTEGER,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id TEXT,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);
