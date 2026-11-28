import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { analyzeAudio, passesGate } from "../audio/analyze.js";
import { durationBySlug, durationSlugForSeconds } from "../shared/taxonomy.js";
import { slugify } from "../shared/slug.js";
import type { ObjectStore } from "../storage/s3.js";
import { XaiError, type XaiClient } from "./xai.js";
import {
  assertSpendAllowed,
  claimNextJob,
  completeJob,
  failJob,
  insertTrack,
  RateGate,
  recordUsage,
  spendSnapshot,
  type SpendSnapshot,
} from "./scheduler.js";

export interface WorkerOptions {
  db: DatabaseSync;
  xai: Pick<XaiClient, "generateMusic" | "generateCover" | "musicConfigured">;
  store: ObjectStore;
  estimatedUsdPerTrack: number;
  dailyCapUsd: number;
  monthlyCapUsd: number;
  musicGate: RateGate;
  now?: () => Date;
  analyze?: typeof analyzeAudio;
}

export interface WorkerTickResult {
  processed: boolean;
  jobId?: string;
  status?: string;
  message?: string;
}

const LICENSE_NAME = "Upstream generation terms";
const LICENSE_SUMMARY =
  "This audio was produced through an API account. Northroom does not grant a separate royalty-free or commercial license. Read the provider terms that applied when the file was generated, and the track page, before you use it.";

export async function tickWorker(options: WorkerOptions): Promise<WorkerTickResult> {
  const now = options.now ?? (() => new Date());
  if (!options.xai.musicConfigured()) {
    return { processed: false, message: "Music model is not configured." };
  }
  const wait = options.musicGate.waitMs();
  if (wait > 0) return { processed: false, message: `Rate gate waiting ${wait}ms.` };

  let snapshot: SpendSnapshot;
  try {
    snapshot = spendSnapshot(options.db, {
      dailyCapUsd: options.dailyCapUsd,
      monthlyCapUsd: options.monthlyCapUsd,
      estimatedUsdPerTrack: options.estimatedUsdPerTrack,
    }, now());
    assertSpendAllowed(snapshot);
  } catch (error) {
    return { processed: false, message: error instanceof Error ? error.message : "Spend cap blocked the queue." };
  }

  const job = claimNextJob(options.db, now());
  if (!job) return { processed: false, message: "Queue is empty." };

  const duration = durationBySlug(job.duration_slug);
  const expectedSeconds = duration ? Math.round((duration.min + Math.min(duration.max, duration.min + 45)) / 2) : 60;
  options.musicGate.mark();

  try {
    const keyBase = `audio/${now().toISOString().slice(0, 10)}/${job.id}`;
    const uploadUrl = await options.store.presignPut(`${keyBase}.mp3`, "audio/mpeg");
    const asset = await options.xai.generateMusic(job.prompt, {
      durationSeconds: expectedSeconds,
      instrumental: job.vocals === "instrumental",
      ...(uploadUrl ? { uploadUrl } : {}),
    });

    let audioKey = `${keyBase}.${asset.extension}`;
    let audioBytes = 0;
    let contentType = asset.contentType;
    let storedBytes: Uint8Array | undefined;

    if (asset.uploadedToS3 && uploadUrl) {
      audioKey = `${keyBase}.mp3`;
      contentType = "audio/mpeg";
    } else if (asset.bytes) {
      storedBytes = asset.bytes;
      const stored = await options.store.putBytes(audioKey, asset.bytes, asset.contentType);
      audioBytes = stored.bytes;
      contentType = stored.contentType;
    } else if (asset.url) {
      const stored = await options.store.putStream(audioKey, asset.url, asset.contentType);
      audioBytes = stored.bytes;
    } else {
      throw new Error("Music provider returned no audio.");
    }

    let report = {
      durationSeconds: asset.durationSeconds ?? expectedSeconds,
      sampleRate: 44100,
      channels: 2,
      peakDb: -3,
      loudnessLufs: null as number | null,
      silenceRatio: 0,
      playable: true,
      notes: ["Audio bytes were not available for local analysis. Held for review."] as string[],
      score: 0.5,
    };
    if (storedBytes) {
      report = await (options.analyze ?? analyzeAudio)(storedBytes, expectedSeconds);
    }

    const passed = storedBytes ? passesGate(report) : false;
    const title = job.title_hint?.trim() || titleFromPrompt(job.prompt);
    const trackId = randomUUID();
    const slug = uniqueSlug(options.db, slugify(title), trackId);
    const createdAt = now().toISOString();
    insertTrack(options.db, {
      id: trackId,
      slug,
      title,
      description: job.prompt,
      prompt: job.prompt,
      prompt_key: job.prompt_key,
      status: passed ? "review" : "review",
      duration_seconds: report.durationSeconds,
      duration_slug: durationSlugForSeconds(report.durationSeconds),
      bpm: null,
      musical_key: null,
      energy: job.energy,
      vocals: job.vocals,
      instrumentation: job.instrumentation,
      moods_json: job.moods_json,
      genres_json: job.genres_json,
      use_cases_json: job.use_cases_json,
      audio_key: audioKey,
      audio_bytes: audioBytes,
      audio_content_type: contentType,
      cover_key: null,
      loudness_lufs: report.loudnessLufs,
      peak_db: report.peakDb,
      silence_ratio: report.silenceRatio,
      quality_score: report.score,
      quality_notes: report.notes.join(" "),
      license_name: LICENSE_NAME,
      license_summary: LICENSE_SUMMARY,
      attribution: null,
      provider: "xai",
      provider_model: "configured",
      estimated_cost_usd: options.estimatedUsdPerTrack,
      created_at: createdAt,
      published_at: null,
    });
    recordUsage(options.db, {
      jobId: job.id,
      kind: "music",
      model: "configured",
      statusCode: 200,
      costUsd: options.estimatedUsdPerTrack,
    }, now());
    completeJob(options.db, job.id, trackId, options.estimatedUsdPerTrack, now());
    return {
      processed: true,
      jobId: job.id,
      status: "succeeded",
      message: passed ? "Generated and waiting for review." : "Generated, but the quality gate held it for review.",
    };
  } catch (error) {
    const retryable = error instanceof XaiError ? error.retryable : isTransient(error);
    const retryAfterMs = error instanceof XaiError ? error.retryAfterMs ?? 0 : 0;
    const message = error instanceof Error ? error.message : "Generation failed.";
    failJob(options.db, job.id, message, retryable, retryAfterMs, now());
    recordUsage(options.db, {
      jobId: job.id,
      kind: "music_error",
      ...(error instanceof XaiError && error.status !== undefined ? { statusCode: error.status } : {}),
      costUsd: 0,
    }, now());
    return { processed: true, jobId: job.id, status: retryable ? "retrying" : "failed", message };
  }
}

function titleFromPrompt(prompt: string): string {
  const sentence = prompt.split(". ")[0] ?? prompt;
  return sentence.replace(/^Create (an?|the) /i, "").slice(0, 72);
}

function uniqueSlug(db: DatabaseSync, base: string, id: string): string {
  const taken = db.prepare("SELECT 1 FROM tracks WHERE slug = ?").get(base);
  if (!taken) return base;
  return `${base}-${id.slice(0, 6)}`;
}

function isTransient(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|socket/i.test(message);
}
