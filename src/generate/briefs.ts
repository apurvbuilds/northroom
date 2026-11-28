import { durationBySlug, genreName, moodName, useCaseName, type Energy, type VocalMode } from "../shared/taxonomy.js";

export interface BriefInput {
  mood: string;
  genre: string;
  useCase: string;
  durationSlug: string;
  energy: Energy;
  vocals: VocalMode;
  instrumentation: string;
  scene?: string;
}

const MOOD_TEXTURE: Record<string, string> = {
  "happy-uplifting": "warm, optimistic, and forward-moving, with a smile in the harmony and no forced cheer",
  "emotional-sentimental": "tender and sincere, with space between phrases and a melody that feels remembered",
  "sad-melancholic": "quiet grief without melodrama, minor harmony, and a slow breathing pulse",
  inspirational: "steadily building confidence, clear harmonic lift, and a finish that feels earned",
  peaceful: "unhurried, soft dynamics, and a still center that can sit under a voiceover",
  mysterious: "unresolved harmony, restrained motion, and a sense that something is just out of frame",
  "dark-cinematic": "low strings or synth bass, wide space, and tension that never shouts",
  playful: "light articulation, a skipping rhythm, and colors that stay friendly",
  romantic: "close, lyrical, and unhurried, with a melody that could underscore a quiet conversation",
  epic: "a wide landscape, purposeful percussion, and a theme that can carry a journey",
  nostalgic: "worn-in harmony, a slightly faded top end, and a melody that looks backward",
  dramatic: "clear stakes, controlled swells, and a cadence that lands with weight",
};

const USE_TEXTURE: Record<string, string> = {
  youtube: "a family travel vlog or creator video where speech stays in front",
  reels: "a short vertical video that needs a hook in the first two seconds and a clean ending",
  podcasts: "a spoken show bed that never competes with conversation",
  vlogs: "a handheld day-in-the-life film with room for natural sound",
  travel: "movement through a place, curious rather than touristy",
  documentaries: "an observational film that respects silence and facts",
  tutorials: "a clear instructional video where the music stays out of the way of explanation",
  "product-demos": "a product walkthrough that feels precise and modern",
  presentations: "a meeting or keynote bed with no distracting hooks",
  gaming: "a play session that can loop without announcing itself",
  meditation: "a still practice with no sudden accents",
  "childrens-stories": "a picture-book telling, gentle and specific, never babyish",
  seasonal: "a winter or holiday scene with warmth and no jingle cliché unless asked",
  horror: "a short suspense film that tightens slowly and does not use cheap stingers",
};

export function composeBrief(input: BriefInput): string {
  const duration = durationBySlug(input.durationSlug);
  const seconds = duration ? Math.round((duration.min + Math.min(duration.max, duration.min + 60)) / 2) : 60;
  const vocalLine =
    input.vocals === "instrumental"
      ? "Instrumental only. No vocals, no humming, no choir syllables, no spoken word."
      : "A single restrained vocal line is allowed. No lyrics that name a brand.";
  const scene = input.scene?.trim() || USE_TEXTURE[input.useCase] || "a creator video";
  return [
    `Create a ${energyWord(input.energy)}, ${moodName(input.mood).toLowerCase()} ${genreName(input.genre).toLowerCase()} instrumental bed for ${scene}.`,
    `Mood: ${MOOD_TEXTURE[input.mood] ?? input.mood}.`,
    `Instrumentation: ${input.instrumentation}.`,
    `Length: about ${seconds} seconds. Begin with a clear but unobtrusive entrance, develop one memorable motif, avoid abrupt cuts, and end on a natural resolution that can fade under a voiceover.`,
    "Keep the arrangement sparse enough that speech remains intelligible. Professional studio production, balanced stereo image, no clipping, no unintended silence, no stock-loop repetition.",
    vocalLine,
  ].join(" ");
}

function energyWord(energy: Energy): string {
  if (energy === "low") return "low-energy";
  if (energy === "high") return "high-energy";
  return "medium-energy";
}

export function coverPrompt(title: string, mood: string, genre: string): string {
  return [
    `Square album cover for an instrumental track titled "${title}".`,
    `Abstract, tactile, and specific to a ${moodName(mood).toLowerCase()} ${genreName(genre).toLowerCase()} piece.`,
    "No text, no letters, no logos, no faces, no watermark. Studio-print quality, generous negative space, a single strong color idea.",
  ].join(" ");
}

export function describeUse(useCase: string): string {
  return useCaseName(useCase);
}
