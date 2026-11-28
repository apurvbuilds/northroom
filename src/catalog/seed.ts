import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { openDatabase } from "./db.js";
import { insertTrack } from "../generate/scheduler.js";
import { loadEnv } from "../shared/env.js";
import { promptKey, slugify } from "../shared/slug.js";
import { durationSlugForSeconds } from "../shared/taxonomy.js";

interface SeedTrack {
  title: string;
  description: string;
  moods: string[];
  genres: string[];
  useCases: string[];
  energy: "low" | "medium" | "high";
  vocals: "instrumental";
  instrumentation: string;
  bpm: number;
  seconds: number;
  root: number;
  color: string;
  waveform: string;
}

const SEEDS: SeedTrack[] = [
  {
    title: "Kitchen Light",
    description: "A warm acoustic bed for a family travel morning. Gentle guitar, soft brush percussion, and a melody that leaves room for a voiceover.",
    moods: ["happy-uplifting", "playful"],
    genres: ["acoustic", "folk"],
    useCases: ["travel", "vlogs", "youtube"],
    energy: "medium",
    vocals: "instrumental",
    instrumentation: "acoustic guitar, brush kit, felt piano",
    bpm: 104,
    seconds: 48,
    root: 64,
    color: "#e7a15a",
    waveform: "rising",
  },
  {
    title: "Platform Rain",
    description: "Emotional piano for a storytelling video. Sparse notes, a quiet cello line, and an ending that resolves without a swell.",
    moods: ["emotional-sentimental", "nostalgic"],
    genres: ["piano", "cinematic-orchestral"],
    useCases: ["documentaries", "youtube"],
    energy: "low",
    vocals: "instrumental",
    instrumentation: "piano, cello",
    bpm: 72,
    seconds: 76,
    root: 57,
    color: "#7f93ab",
    waveform: "held",
  },
  {
    title: "Latch",
    description: "Suspense written for a horror short. Low pulse, a thin dissonant interval, and no stinger. Instrumental.",
    moods: ["mysterious", "dark-cinematic"],
    genres: ["cinematic-orchestral", "ambient"],
    useCases: ["horror", "gaming"],
    energy: "low",
    vocals: "instrumental",
    instrumentation: "contrabass pulse, prepared piano, air",
    bpm: 60,
    seconds: 64,
    root: 41,
    color: "#2c3338",
    waveform: "pulse",
  },
  {
    title: "Glass Hour",
    description: "Relaxing music without vocals for focus and a product walkthrough. Soft electric piano and a steady, quiet hat.",
    moods: ["peaceful"],
    genres: ["chill", "ambient", "lo-fi"],
    useCases: ["tutorials", "meditation", "podcasts"],
    energy: "low",
    vocals: "instrumental",
    instrumentation: "electric piano, soft hats, warm pad",
    bpm: 78,
    seconds: 90,
    root: 60,
    color: "#8fb9a8",
    waveform: "flat",
  },
  {
    title: "Launch Window",
    description: "Energetic instrumental for a product launch. Clean synth bass, a bright motif, and percussion that stays under speech.",
    moods: ["inspirational", "happy-uplifting"],
    genres: ["electronic", "corporate"],
    useCases: ["product-demos", "presentations", "reels"],
    energy: "high",
    vocals: "instrumental",
    instrumentation: "synth bass, pluck, tight electronic kit",
    bpm: 118,
    seconds: 36,
    root: 67,
    color: "#d86b4a",
    waveform: "drive",
  },
  {
    title: "Paper Boats",
    description: "Playful chamber piece for a children's story. Pizzicato, a small flute idea, and a cadence a narrator can land on.",
    moods: ["playful"],
    genres: ["classical", "acoustic"],
    useCases: ["childrens-stories", "youtube"],
    energy: "medium",
    vocals: "instrumental",
    instrumentation: "pizzicato strings, flute, glockenspiel",
    bpm: 112,
    seconds: 54,
    root: 72,
    color: "#e3c15a",
    waveform: "skip",
  },
  {
    title: "North Window",
    description: "Nostalgic folk guitar for a winter vlog. Fingerstyle, a soft harmonica color, and no lyric.",
    moods: ["nostalgic", "peaceful"],
    genres: ["folk", "acoustic"],
    useCases: ["vlogs", "seasonal", "travel"],
    energy: "low",
    vocals: "instrumental",
    instrumentation: "fingerstyle guitar, harmonica pad",
    bpm: 84,
    seconds: 70,
    root: 55,
    color: "#c47b62",
    waveform: "held",
  },
  {
    title: "Wide Road",
    description: "Epic and adventurous orchestral cue for a travel film. Theme in horns, light percussion, and a finish that can cut to silence.",
    moods: ["epic", "inspirational"],
    genres: ["cinematic-orchestral"],
    useCases: ["travel", "documentaries", "youtube"],
    energy: "high",
    vocals: "instrumental",
    instrumentation: "horns, strings, frame drum",
    bpm: 96,
    seconds: 82,
    root: 50,
    color: "#3e5c78",
    waveform: "rise",
  },
];

const COLLECTIONS: Array<{ slug: string; title: string; description: string; match: (track: SeedTrack) => boolean }> = [
  { slug: "youtube-creators", title: "Music for YouTube creators", description: "Beds that leave room for a voice and end without a hard cut.", match: (track) => track.useCases.includes("youtube") },
  { slug: "reels", title: "Best background music for Reels", description: "Short cues with a clear opening and a clean ending.", match: (track) => track.useCases.includes("reels") || track.seconds <= 40 },
  { slug: "emotional-storytelling", title: "Emotional storytelling", description: "Piano and small ensembles for films that talk quietly.", match: (track) => track.moods.includes("emotional-sentimental") },
  { slug: "cinematic-adventures", title: "Cinematic adventures", description: "Wider themes for travel, journeys, and open landscapes.", match: (track) => track.moods.includes("epic") || track.genres.includes("cinematic-orchestral") },
  { slug: "lofi-work", title: "Lo-fi work sessions", description: "Low-energy instrumental beds for focus.", match: (track) => track.genres.includes("lo-fi") || track.genres.includes("chill") },
  { slug: "happy-family", title: "Happy family moments", description: "Warm, playful instrumentals for home and travel films.", match: (track) => track.moods.includes("happy-uplifting") || track.moods.includes("playful") },
  { slug: "podcast-beds", title: "Podcast background music", description: "Sparse beds that stay behind conversation.", match: (track) => track.useCases.includes("podcasts") || track.energy === "low" },
  { slug: "dark-mysterious", title: "Dark and mysterious", description: "Tension without cheap stingers.", match: (track) => track.moods.includes("dark-cinematic") || track.moods.includes("mysterious") },
  { slug: "ambient-focus", title: "Ambient focus", description: "Still, instrumental pieces for reading and tutorials.", match: (track) => track.genres.includes("ambient") || track.useCases.includes("meditation") },
  { slug: "christmas-stories", title: "Christmas stories", description: "Seasonal warmth without a jingle loop.", match: (track) => track.useCases.includes("seasonal") },
];

function main(): void {
  const env = loadEnv();
  const db = openDatabase(env.databasePath);
  const existing = db.prepare("SELECT COUNT(*) AS total FROM tracks").get() as { total: number };
  if (existing.total > 0) {
    console.log(`Catalogue already has ${existing.total} tracks. Seed left it unchanged.`);
    return;
  }
  mkdirSync(env.mediaDir, { recursive: true });
  const ids: Array<{ id: string; seed: SeedTrack }> = [];
  for (const seed of SEEDS) {
    const id = randomUUID();
    const slug = slugify(seed.title);
    const audioKey = `audio/seed/${slug}.wav`;
    const coverKey = `covers/seed/${slug}.svg`;
    const audioPath = path.join(env.mediaDir, ...audioKey.split("/"));
    const coverPath = path.join(env.mediaDir, ...coverKey.split("/"));
    mkdirSync(path.dirname(audioPath), { recursive: true });
    mkdirSync(path.dirname(coverPath), { recursive: true });
    writeWav(audioPath, seed);
    writeFileSync(coverPath, coverSvg(seed));
    const createdAt = new Date().toISOString();
    insertTrack(db, {
      id,
      slug,
      title: seed.title,
      description: seed.description,
      prompt: seed.description,
      prompt_key: promptKey(seed.description),
      status: "published",
      duration_seconds: seed.seconds,
      duration_slug: durationSlugForSeconds(seed.seconds),
      bpm: seed.bpm,
      musical_key: null,
      energy: seed.energy,
      vocals: seed.vocals,
      instrumentation: seed.instrumentation,
      moods_json: JSON.stringify(seed.moods),
      genres_json: JSON.stringify(seed.genres),
      use_cases_json: JSON.stringify(seed.useCases),
      audio_key: audioKey,
      audio_bytes: wavSize(audioPath),
      audio_content_type: "audio/wav",
      cover_key: coverKey,
      loudness_lufs: -16,
      peak_db: -3.2,
      silence_ratio: 0.04,
      quality_score: 0.86,
      quality_notes: "Original procedural seed. Not an xAI generation. Safe to replace.",
      license_name: "CC0 1.0",
      license_summary: "This seed track was synthesized by the Northroom seeder and is dedicated to the public domain under CC0 1.0. It is not an xAI generation.",
      attribution: null,
      provider: "northroom-seed",
      provider_model: null,
      estimated_cost_usd: 0,
      plays: 0,
      downloads: 0,
      created_at: createdAt,
      published_at: createdAt,
    });
    ids.push({ id, seed });
  }
  for (const collection of COLLECTIONS) {
    const trackIds = ids.filter((item) => collection.match(item.seed)).map((item) => item.id);
    db.prepare("INSERT INTO collections (slug, title, description, kind, track_ids_json) VALUES (?, ?, ?, 'curated', ?)").run(
      collection.slug,
      collection.title,
      collection.description,
      JSON.stringify(trackIds),
    );
  }
  console.log(`Seeded ${ids.length} original tracks and ${COLLECTIONS.length} collections.`);
}

function writeWav(file: string, seed: SeedTrack): void {
  const sampleRate = 44100;
  const frames = seed.seconds * sampleRate;
  const raw = path.join(tmpdir(), `${path.basename(file, ".wav")}.f32`);
  const samples = new Float32Array(frames);
  const beat = (60 / seed.bpm) * sampleRate;
  for (let i = 0; i < frames; i += 1) {
    const t = i / sampleRate;
    const env = envelope(i, frames, seed.waveform);
    const melody = Math.sin(2 * Math.PI * midi(seed.root, i, beat, seed.waveform) * t);
    const fifth = 0.28 * Math.sin(2 * Math.PI * midi(seed.root + 7, i, beat, "held") * t);
    const body = 0.18 * Math.sin(2 * Math.PI * (seed.root < 55 ? 55 : 82) * t);
    const hat = seed.energy === "low" ? 0 : 0.015 * ((i % Math.floor(beat / 2)) < 180 ? 1 : 0) * noise(i);
    samples[i] = Math.max(-0.55, Math.min(0.55, env * (0.42 * melody + fifth + body) + hat));
  }
  writeFileSync(raw, samples);
  const result = spawnSync("ffmpeg", ["-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1", "-i", raw, "-c:a", "pcm_s16le", file], {
    stdio: "pipe",
  });
  rmSync(raw, { force: true });
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed while seeding ${file}: ${result.stderr.toString().slice(-400)}`);
  }
}

function midi(root: number, frame: number, beat: number, shape: string): number {
  const step = Math.floor(frame / beat) % 8;
  const scale = shape === "skip" ? [0, 2, 4, 7, 4, 2, 7, 12] : shape === "pulse" ? [0, 0, 1, 0, 0, 3, 1, 0] : [0, 4, 7, 4, 2, 7, 9, 4];
  return 440 * 2 ** (((root + (scale[step] ?? 0)) - 69) / 12);
}

function envelope(frame: number, total: number, shape: string): number {
  const attack = Math.min(1, frame / (total * 0.08));
  const release = Math.min(1, (total - frame) / (total * 0.12));
  const mid = shape === "drive" || shape === "rise" ? 0.72 + 0.28 * (frame / total) : 0.85;
  return attack * release * mid;
}

function noise(frame: number): number {
  const value = Math.sin(frame * 12.9898) * 43758.5453;
  return value - Math.floor(value) - 0.5;
}

function wavSize(file: string): number {
  return spawnSync("wc", ["-c", file]).stdout.toString().trim().split(/\s+/)[0]
    ? Number(spawnSync("wc", ["-c", file]).stdout.toString().trim().split(/\s+/)[0])
    : 0;
}

function coverSvg(seed: SeedTrack): string {
  const bars = Array.from({ length: 28 }, (_, index) => {
    const height = 18 + Math.round(36 * Math.abs(Math.sin(index * 0.7 + seed.root)));
    return `<rect x="${36 + index * 22}" y="${320 - height}" width="10" height="${height}" fill="${seed.color}" opacity="0.9"/>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" role="img" aria-label="${escapeXml(seed.title)} cover">
  <rect width="640" height="640" fill="#f4efe6"/>
  <circle cx="470" cy="180" r="120" fill="${seed.color}" opacity="0.85"/>
  <circle cx="180" cy="210" r="46" fill="#1c1915"/>
  ${bars}
</svg>`;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
