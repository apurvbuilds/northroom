export const MOODS = [
  { slug: "happy-uplifting", name: "Happy and uplifting" },
  { slug: "emotional-sentimental", name: "Emotional and sentimental" },
  { slug: "sad-melancholic", name: "Sad and melancholic" },
  { slug: "inspirational", name: "Inspirational and motivational" },
  { slug: "peaceful", name: "Peaceful and relaxing" },
  { slug: "mysterious", name: "Mysterious and suspenseful" },
  { slug: "dark-cinematic", name: "Dark and cinematic" },
  { slug: "playful", name: "Playful and cheerful" },
  { slug: "romantic", name: "Romantic" },
  { slug: "epic", name: "Epic and adventurous" },
  { slug: "nostalgic", name: "Nostalgic" },
  { slug: "dramatic", name: "Dramatic" },
] as const;

export const GENRES = [
  { slug: "cinematic-orchestral", name: "Cinematic orchestral" },
  { slug: "ambient", name: "Ambient" },
  { slug: "lo-fi", name: "Lo-fi" },
  { slug: "electronic", name: "Electronic" },
  { slug: "acoustic", name: "Acoustic" },
  { slug: "piano", name: "Piano" },
  { slug: "classical", name: "Classical" },
  { slug: "jazz", name: "Jazz" },
  { slug: "corporate", name: "Corporate" },
  { slug: "synthwave", name: "Synthwave" },
  { slug: "folk", name: "Folk" },
  { slug: "world", name: "World music" },
  { slug: "chill", name: "Chill" },
  { slug: "experimental", name: "Experimental" },
] as const;

export const USE_CASES = [
  { slug: "youtube", name: "YouTube background music" },
  { slug: "reels", name: "Instagram Reels and short-form videos" },
  { slug: "podcasts", name: "Podcasts" },
  { slug: "vlogs", name: "Vlogs" },
  { slug: "travel", name: "Travel videos" },
  { slug: "documentaries", name: "Documentaries" },
  { slug: "tutorials", name: "Tutorials and educational videos" },
  { slug: "product-demos", name: "Product demos" },
  { slug: "presentations", name: "Corporate presentations" },
  { slug: "gaming", name: "Gaming" },
  { slug: "meditation", name: "Meditation" },
  { slug: "childrens-stories", name: "Children's storytelling" },
  { slug: "seasonal", name: "Christmas and seasonal content" },
  { slug: "horror", name: "Horror and suspense storytelling" },
] as const;

export const DURATIONS = [
  { slug: "15-30s", name: "15–30 seconds", min: 15, max: 30 },
  { slug: "30-60s", name: "30–60 seconds", min: 30, max: 60 },
  { slug: "1-2m", name: "1–2 minutes", min: 60, max: 120 },
  { slug: "2-3m", name: "2–3 minutes", min: 120, max: 180 },
  { slug: "3-5m", name: "3–5 minutes", min: 180, max: 300 },
  { slug: "5m-plus", name: "5+ minutes", min: 300, max: 900 },
] as const;

export const ENERGIES = ["low", "medium", "high"] as const;
export const VOCALS = ["instrumental", "vocal"] as const;

export type MoodSlug = (typeof MOODS)[number]["slug"];
export type GenreSlug = (typeof GENRES)[number]["slug"];
export type UseCaseSlug = (typeof USE_CASES)[number]["slug"];
export type DurationSlug = (typeof DURATIONS)[number]["slug"];
export type Energy = (typeof ENERGIES)[number];
export type VocalMode = (typeof VOCALS)[number];

export function moodName(slug: string): string {
  return MOODS.find((item) => item.slug === slug)?.name ?? slug;
}

export function genreName(slug: string): string {
  return GENRES.find((item) => item.slug === slug)?.name ?? slug;
}

export function useCaseName(slug: string): string {
  return USE_CASES.find((item) => item.slug === slug)?.name ?? slug;
}

export function durationBySlug(slug: string): (typeof DURATIONS)[number] | undefined {
  return DURATIONS.find((item) => item.slug === slug);
}

export function durationSlugForSeconds(seconds: number): DurationSlug {
  const match = DURATIONS.find((item) => seconds >= item.min && seconds < item.max);
  return match?.slug ?? "5m-plus";
}

export function isMood(value: string): value is MoodSlug {
  return MOODS.some((item) => item.slug === value);
}

export function isGenre(value: string): value is GenreSlug {
  return GENRES.some((item) => item.slug === value);
}

export function isUseCase(value: string): value is UseCaseSlug {
  return USE_CASES.some((item) => item.slug === value);
}

export function isEnergy(value: string): value is Energy {
  return (ENERGIES as readonly string[]).includes(value);
}

export function isVocalMode(value: string): value is VocalMode {
  return (VOCALS as readonly string[]).includes(value);
}
