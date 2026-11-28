import type { DatabaseSync } from "node:sqlite";
import type { CollectionRow, TrackRow } from "./db.js";
import { asRow, parseJsonArray } from "./db.js";

export interface TrackView {
  id: string;
  slug: string;
  title: string;
  description: string;
  status: TrackRow["status"];
  durationSeconds: number;
  durationSlug: string;
  bpm: number | null;
  musicalKey: string | null;
  energy: string;
  vocals: string;
  instrumentation: string;
  moods: string[];
  genres: string[];
  useCases: string[];
  audioKey: string;
  audioBytes: number;
  coverKey: string | null;
  loudnessLufs: number | null;
  peakDb: number | null;
  qualityScore: number | null;
  qualityNotes: string;
  licenseName: string;
  licenseSummary: string;
  attribution: string | null;
  provider: string;
  providerModel: string | null;
  plays: number;
  downloads: number;
  createdAt: string;
  publishedAt: string | null;
}

export interface TrackFilter {
  q?: string;
  mood?: string;
  genre?: string;
  useCase?: string;
  duration?: string;
  energy?: string;
  vocals?: string;
  bpmMin?: number;
  bpmMax?: number;
  status?: TrackRow["status"];
  limit?: number;
  offset?: number;
}

export function toView(row: TrackRow): TrackView {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    status: row.status,
    durationSeconds: row.duration_seconds,
    durationSlug: row.duration_slug,
    bpm: row.bpm,
    musicalKey: row.musical_key,
    energy: row.energy,
    vocals: row.vocals,
    instrumentation: row.instrumentation,
    moods: parseJsonArray(row.moods_json),
    genres: parseJsonArray(row.genres_json),
    useCases: parseJsonArray(row.use_cases_json),
    audioKey: row.audio_key,
    audioBytes: row.audio_bytes,
    coverKey: row.cover_key,
    loudnessLufs: row.loudness_lufs,
    peakDb: row.peak_db,
    qualityScore: row.quality_score,
    qualityNotes: row.quality_notes,
    licenseName: row.license_name,
    licenseSummary: row.license_summary,
    attribution: row.attribution,
    provider: row.provider,
    providerModel: row.provider_model,
    plays: row.plays,
    downloads: row.downloads,
    createdAt: row.created_at,
    publishedAt: row.published_at,
  };
}

const QUERY_WORDS: Record<string, { moods?: string[]; genres?: string[]; useCases?: string[]; energy?: string; vocals?: string }> = {
  happy: { moods: ["happy-uplifting", "playful"] },
  uplifting: { moods: ["happy-uplifting", "inspirational"] },
  sad: { moods: ["sad-melancholic"] },
  emotional: { moods: ["emotional-sentimental"] },
  piano: { genres: ["piano"] },
  suspense: { moods: ["mysterious", "dark-cinematic"], useCases: ["horror"] },
  suspenseful: { moods: ["mysterious"], useCases: ["horror"] },
  horror: { moods: ["dark-cinematic", "mysterious"], useCases: ["horror"] },
  relaxing: { moods: ["peaceful"], energy: "low" },
  calm: { moods: ["peaceful"], energy: "low" },
  travel: { useCases: ["travel", "vlogs"] },
  vlog: { useCases: ["vlogs", "youtube"] },
  podcast: { useCases: ["podcasts"] },
  energetic: { energy: "high" },
  energy: { energy: "high" },
  instrumental: { vocals: "instrumental" },
  lofi: { genres: ["lo-fi", "chill"] },
  "lo-fi": { genres: ["lo-fi"] },
  cinematic: { genres: ["cinematic-orchestral"], moods: ["epic", "dramatic"] },
  christmas: { useCases: ["seasonal"] },
  meditation: { useCases: ["meditation"], energy: "low" },
  product: { useCases: ["product-demos"] },
  launch: { useCases: ["product-demos"], energy: "high" },
};

export function searchTracks(db: DatabaseSync, filter: TrackFilter): { tracks: TrackView[]; total: number } {
  const where: string[] = [];
  const params: Array<string | number> = [];
  where.push("status = ?");
  params.push(filter.status ?? "published");

  if (filter.mood) {
    where.push("moods_json LIKE ?");
    params.push(`%"${filter.mood}"%`);
  }
  if (filter.genre) {
    where.push("genres_json LIKE ?");
    params.push(`%"${filter.genre}"%`);
  }
  if (filter.useCase) {
    where.push("use_cases_json LIKE ?");
    params.push(`%"${filter.useCase}"%`);
  }
  if (filter.duration) {
    where.push("duration_slug = ?");
    params.push(filter.duration);
  }
  if (filter.energy) {
    where.push("energy = ?");
    params.push(filter.energy);
  }
  if (filter.vocals) {
    where.push("vocals = ?");
    params.push(filter.vocals);
  }
  if (filter.bpmMin !== undefined) {
    where.push("bpm >= ?");
    params.push(filter.bpmMin);
  }
  if (filter.bpmMax !== undefined) {
    where.push("bpm <= ?");
    params.push(filter.bpmMax);
  }

  const interpreted = interpretQuery(filter.q ?? "");
  if (interpreted.text) {
    where.push("(title LIKE ? OR description LIKE ? OR instrumentation LIKE ? OR prompt LIKE ?)");
    const like = `%${interpreted.text}%`;
    params.push(like, like, like, like);
  }
  for (const mood of interpreted.moods) {
    where.push("moods_json LIKE ?");
    params.push(`%"${mood}"%`);
  }
  if (interpreted.genres.length > 0) {
    where.push(`(${interpreted.genres.map(() => "genres_json LIKE ?").join(" OR ")})`);
    for (const genre of interpreted.genres) params.push(`%"${genre}"%`);
  }
  if (interpreted.useCases.length > 0) {
    where.push(`(${interpreted.useCases.map(() => "use_cases_json LIKE ?").join(" OR ")})`);
    for (const useCase of interpreted.useCases) params.push(`%"${useCase}"%`);
  }
  if (interpreted.energy) {
    where.push("energy = ?");
    params.push(interpreted.energy);
  }
  if (interpreted.vocals) {
    where.push("vocals = ?");
    params.push(interpreted.vocals);
  }

  const sqlWhere = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = asRow<{ total: number }>(db.prepare(`SELECT COUNT(*) AS total FROM tracks ${sqlWhere}`).get(...params));
  const limit = Math.min(filter.limit ?? 24, 60);
  const offset = filter.offset ?? 0;
  const rows = db
    .prepare(`SELECT * FROM tracks ${sqlWhere} ORDER BY published_at DESC, created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset)
    .map((row) => asRow<TrackRow>(row));
  return { tracks: rows.map(toView), total: totalRow.total };
}

export function interpretQuery(query: string): {
  text: string;
  moods: string[];
  genres: string[];
  useCases: string[];
  energy?: string;
  vocals?: string;
} {
  const tokens = query.toLowerCase().split(/[^a-z0-9+-]+/).filter(Boolean);
  const moods = new Set<string>();
  const genres = new Set<string>();
  const useCases = new Set<string>();
  let energy: string | undefined;
  let vocals: string | undefined;
  const leftover: string[] = [];
  const stop = new Set(["for", "a", "an", "the", "music", "track", "background", "with", "and", "of", "to", "without"]);
  for (const token of tokens) {
    const hit = QUERY_WORDS[token];
    if (!hit) {
      if (!stop.has(token) && token.length > 2) leftover.push(token);
      continue;
    }
    hit.moods?.forEach((item) => moods.add(item));
    hit.genres?.forEach((item) => genres.add(item));
    hit.useCases?.forEach((item) => useCases.add(item));
    if (hit.energy) energy = hit.energy;
    if (hit.vocals) vocals = hit.vocals;
  }
  if (query.toLowerCase().includes("without vocals") || query.toLowerCase().includes("no vocals")) vocals = "instrumental";
  return {
    text: leftover.join(" "),
    moods: [...moods].slice(0, 1),
    genres: [...genres],
    useCases: [...useCases],
    ...(energy ? { energy } : {}),
    ...(vocals ? { vocals } : {}),
  };
}

export function getTrackBySlug(db: DatabaseSync, slug: string, includeUnpublished = false): TrackView | undefined {
  const row = db.prepare("SELECT * FROM tracks WHERE slug = ?").get(slug) as TrackRow | undefined;
  if (!row) return undefined;
  if (!includeUnpublished && row.status !== "published") return undefined;
  return toView(row);
}

export function listCollections(db: DatabaseSync): Array<CollectionRow & { count: number }> {
  const rows = db.prepare("SELECT * FROM collections ORDER BY title").all().map((row) => asRow<CollectionRow>(row));
  return rows.map((row) => ({ ...row, count: parseJsonArray(row.track_ids_json).length }));
}

export function collectionTracks(db: DatabaseSync, slug: string): { collection: CollectionRow; tracks: TrackView[] } | undefined {
  const collection = db.prepare("SELECT * FROM collections WHERE slug = ?").get(slug) as CollectionRow | undefined;
  if (!collection) return undefined;
  const ids = parseJsonArray(collection.track_ids_json);
  if (ids.length === 0) return { collection, tracks: [] };
  const placeholders = ids.map(() => "?").join(", ");
  const rows = db.prepare(`SELECT * FROM tracks WHERE id IN (${placeholders}) AND status = 'published'`).all(...ids).map((row) => asRow<TrackRow>(row));
  const byId = new Map(rows.map((row) => [row.id, toView(row)]));
  return { collection, tracks: ids.flatMap((id) => {
    const track = byId.get(id);
    return track ? [track] : [];
  }) };
}
