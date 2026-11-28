import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface AudioReport {
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  peakDb: number;
  loudnessLufs: number | null;
  silenceRatio: number;
  playable: boolean;
  notes: string[];
  score: number;
}

export interface QualityGate {
  minScore: number;
  maxSilenceRatio: number;
  minDurationRatio: number;
  maxDurationRatio: number;
  maxPeakDb: number;
  minPeakDb: number;
  minLoudnessLufs: number;
  maxLoudnessLufs: number;
}

export const DEFAULT_GATE: QualityGate = {
  minScore: 0.72,
  maxSilenceRatio: 0.35,
  minDurationRatio: 0.8,
  maxDurationRatio: 1.25,
  maxPeakDb: -0.3,
  minPeakDb: -28,
  minLoudnessLufs: -24,
  maxLoudnessLufs: -8,
};

export function scoreReport(report: Omit<AudioReport, "score" | "notes"> & { notes?: string[] }, expectedSeconds: number, gate: QualityGate = DEFAULT_GATE): AudioReport {
  const notes = [...(report.notes ?? [])];
  let score = 1;

  if (!report.playable || report.durationSeconds <= 0) {
    notes.push("File is not a playable audio stream.");
    score = 0;
  }
  const ratio = expectedSeconds > 0 ? report.durationSeconds / expectedSeconds : 1;
  if (ratio < gate.minDurationRatio || ratio > gate.maxDurationRatio) {
    notes.push(`Duration ${report.durationSeconds.toFixed(1)}s is outside the requested window around ${expectedSeconds}s.`);
    score -= 0.35;
  }
  if (report.silenceRatio > gate.maxSilenceRatio) {
    notes.push(`Silence ratio ${(report.silenceRatio * 100).toFixed(0)}% is too high.`);
    score -= 0.3;
  }
  if (report.peakDb > gate.maxPeakDb) {
    notes.push(`Peak ${report.peakDb.toFixed(1)} dBFS is clipping.`);
    score -= 0.35;
  }
  if (report.peakDb < gate.minPeakDb) {
    notes.push(`Peak ${report.peakDb.toFixed(1)} dBFS is too quiet.`);
    score -= 0.25;
  }
  if (report.loudnessLufs !== null) {
    if (report.loudnessLufs < gate.minLoudnessLufs || report.loudnessLufs > gate.maxLoudnessLufs) {
      notes.push(`Integrated loudness ${report.loudnessLufs.toFixed(1)} LUFS is outside ${gate.minLoudnessLufs} to ${gate.maxLoudnessLufs}.`);
      score -= 0.2;
    }
  } else {
    notes.push("Loudness could not be measured. A person should listen before publishing.");
    score -= 0.1;
  }
  if (report.sampleRate < 44100) {
    notes.push(`Sample rate ${report.sampleRate} Hz is below 44.1 kHz.`);
    score -= 0.1;
  }

  return {
    ...report,
    notes,
    score: Math.max(0, Math.min(1, score)),
  };
}

export function passesGate(report: AudioReport, gate: QualityGate = DEFAULT_GATE): boolean {
  return report.playable && report.score >= gate.minScore && report.notes.every((note) => !note.includes("clipping") && !note.includes("not a playable"));
}

export async function analyzeAudio(bytes: Uint8Array, expectedSeconds: number, ffprobeBin = "ffprobe", ffmpegBin = "ffmpeg"): Promise<AudioReport> {
  const dir = mkdtempSync(path.join(tmpdir(), "northroom-"));
  const file = path.join(dir, "track.bin");
  try {
    writeFileSync(file, bytes);
    const probe = await run(ffprobeBin, [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,sample_rate,channels,codec_name",
      "-of", "json",
      file,
    ]);
    const parsed = JSON.parse(probe) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; sample_rate?: string; channels?: number }>;
    };
    const audio = parsed.streams?.find((stream) => stream.codec_type === "audio");
    const durationSeconds = Number(parsed.format?.duration ?? 0);
    const sampleRate = Number(audio?.sample_rate ?? 0);
    const channels = audio?.channels ?? 0;
    const volume = await run(ffmpegBin, ["-i", file, "-af", "volumedetect", "-f", "null", "-"]).catch(() => "");
    const peakMatch = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(volume);
    const peakDb = peakMatch ? Number(peakMatch[1]) : -99;
    const loudnessRaw = await run(ffmpegBin, ["-i", file, "-af", "ebur128=framelog=verbose", "-f", "null", "-"]).catch(() => "");
    const loudnessMatch = /I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(loudnessRaw);
    const loudnessLufs = loudnessMatch ? Number(loudnessMatch[1]) : null;
    const silenceRaw = await run(ffmpegBin, [
      "-i", file,
      "-af", "silencedetect=noise=-45dB:d=0.4",
      "-f", "null", "-",
    ]).catch(() => "");
    const silenceSeconds = sumSilence(silenceRaw, durationSeconds);
    const silenceRatio = durationSeconds > 0 ? Math.min(1, silenceSeconds / durationSeconds) : 1;
    return scoreReport(
      {
        durationSeconds,
        sampleRate,
        channels,
        peakDb,
        loudnessLufs,
        silenceRatio,
        playable: Boolean(audio) && durationSeconds > 0,
      },
      expectedSeconds,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sumSilence(stderr: string, duration: number): number {
  const starts = [...stderr.matchAll(/silence_start:\s*(-?\d+(?:\.\d+)?)/g)].map((match) => Number(match[1]));
  const ends = [...stderr.matchAll(/silence_end:\s*(-?\d+(?:\.\d+)?)/g)].map((match) => Number(match[1]));
  let total = 0;
  for (let index = 0; index < starts.length; index += 1) {
    const start = Math.max(0, starts[index] ?? 0);
    const end = ends[index] ?? duration;
    if (end > start) total += end - start;
  }
  return total;
}

function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 || stderr.length > 0 || stdout.length > 0) resolve(`${stdout}\n${stderr}`);
      else reject(new Error(`${bin} exited ${code}`));
    });
  });
}

export function readAudioFixture(file: string): Uint8Array {
  return readFileSync(file);
}
