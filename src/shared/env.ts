import { config as loadDotenv } from "dotenv";

loadDotenv({ quiet: true, override: true });

function optional(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : fallback;
}

function optionalNumber(name: string, fallback: number, minimum: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < minimum) {
    throw new Error(`${name} must be a number >= ${minimum}, got ${JSON.stringify(raw)}`);
  }
  return parsed;
}

function optionalString(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : undefined;
}

export interface AppEnv {
  xaiApiKey: string | undefined;
  xaiBaseUrl: string;
  textModel: string;
  imageModel: string;
  /** Unset until docs.x.ai publishes a music model. The client refuses to invent one. */
  musicModel: string | undefined;
  musicPath: string;
  dailySpendCapUsd: number;
  monthlySpendCapUsd: number;
  estimatedUsdPerTrack: number;
  musicRequestsPerMinute: number;
  musicConcurrency: number;
  imageRequestsPerMinute: number;
  imageConcurrency: number;
  awsRegion: string | undefined;
  awsAccessKeyId: string | undefined;
  awsSecretAccessKey: string | undefined;
  s3BucketName: string | undefined;
  s3Endpoint: string | undefined;
  s3ForcePathStyle: boolean;
  s3PublicBaseUrl: string | undefined;
  port: number;
  host: string;
  databasePath: string;
  mediaDir: string;
  publicBaseUrl: string;
  adminToken: string | undefined;
  siteName: string;
}

export function loadEnv(): AppEnv {
  const s3PublicBaseUrl = optionalString("S3_PUBLIC_BASE_URL")?.replace(/\/$/, "");
  return {
    xaiApiKey: optionalString("XAI_API_KEY"),
    xaiBaseUrl: optional("XAI_BASE_URL", "https://api.x.ai/v1").replace(/\/$/, ""),
    textModel: optional("XAI_TEXT_MODEL", "grok-4.7"),
    imageModel: optional("XAI_IMAGE_MODEL", "grok-imagine-image-2.0"),
    musicModel: optionalString("XAI_MUSIC_MODEL"),
    musicPath: optional("XAI_MUSIC_PATH", "/v1/audio/generations"),
    dailySpendCapUsd: optionalNumber("DAILY_SPEND_CAP_USD", 5, 0),
    monthlySpendCapUsd: optionalNumber("MONTHLY_SPEND_CAP_USD", 50, 0),
    estimatedUsdPerTrack: optionalNumber("ESTIMATED_USD_PER_TRACK", 0.08, 0),
    musicRequestsPerMinute: optionalNumber("MUSIC_REQUESTS_PER_MINUTE", 4, 1),
    musicConcurrency: optionalNumber("MUSIC_CONCURRENCY", 1, 1),
    imageRequestsPerMinute: optionalNumber("IMAGE_REQUESTS_PER_MINUTE", 6, 1),
    imageConcurrency: optionalNumber("IMAGE_CONCURRENCY", 1, 1),
    awsRegion: optionalString("AWS_REGION"),
    awsAccessKeyId: optionalString("AWS_ACCESS_KEY_ID"),
    awsSecretAccessKey: optionalString("AWS_SECRET_ACCESS_KEY"),
    s3BucketName: optionalString("S3_BUCKET_NAME"),
    s3Endpoint: optionalString("S3_ENDPOINT"),
    s3ForcePathStyle: optional("S3_FORCE_PATH_STYLE", "false") === "true",
    s3PublicBaseUrl,
    port: optionalNumber("PORT", 8787, 1),
    host: optional("HOST", "127.0.0.1"),
    databasePath: optional("DATABASE_PATH", "data/northroom.sqlite"),
    mediaDir: optional("MEDIA_DIR", "data/media"),
    publicBaseUrl: optional("PUBLIC_BASE_URL", "http://127.0.0.1:8787").replace(/\/$/, ""),
    adminToken: optionalString("ADMIN_TOKEN"),
    siteName: optional("SITE_NAME", "Northroom"),
  };
}

export function s3Configured(env: AppEnv): boolean {
  return Boolean(env.awsRegion && env.awsAccessKeyId && env.awsSecretAccessKey && env.s3BucketName);
}
