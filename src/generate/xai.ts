/**
 * HTTP client shaped like visual-library's XaiClient.
 *
 * Music is not invented. POST {musicPath} is called only when XAI_MUSIC_MODEL
 * is set. A 2026-11-28 probe of POST /v1/audio/generations returned HTTP 404,
 * and the published OpenAPI spec has no music path.
 */

export class XaiError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly retryable: boolean;
  readonly retryAfterMs: number | undefined;

  constructor(
    message: string,
    options: { status?: number; code?: string; retryable?: boolean; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "XaiError";
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

const DEFAULT_RETRY: RetryOptions = {
  maxAttempts: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export interface MusicAsset {
  bytes?: Uint8Array;
  url?: string;
  uploadedToS3?: boolean;
  contentType: string;
  extension: "mp3" | "wav" | "flac";
  durationSeconds?: number;
}

export interface XaiClientOptions {
  apiKey: string;
  baseUrl: string;
  textModel: string;
  imageModel: string;
  musicModel?: string;
  musicPath?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  retry?: Partial<RetryOptions>;
  log?: (message: string) => void;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

interface ImageGenerationResponse {
  data?: Array<{ url?: string; b64_json?: string; mime_type?: string }>;
}

export interface UsageNote {
  kind: string;
  model: string;
  statusCode: number;
}

export class XaiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly textModel: string;
  private readonly imageModel: string;
  private readonly musicModel: string | undefined;
  private readonly musicPath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly retry: RetryOptions;
  private readonly log: (message: string) => void;
  readonly usage: UsageNote[] = [];

  constructor(options: XaiClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.textModel = options.textModel;
    this.imageModel = options.imageModel;
    this.musicModel = options.musicModel;
    this.musicPath = options.musicPath ?? "/v1/audio/generations";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.retry = { ...DEFAULT_RETRY, ...options.retry };
    this.log = options.log ?? (() => {});
  }

  musicConfigured(): boolean {
    return Boolean(this.musicModel);
  }

  async generateMusic(
    prompt: string,
    options: { durationSeconds: number; uploadUrl?: string; instrumental: boolean },
  ): Promise<MusicAsset> {
    if (!this.musicModel) {
      throw new XaiError(
        "XAI_MUSIC_MODEL is unset. docs.x.ai lists no music model, and POST /v1/audio/generations returned HTTP 404 on 2026-11-28. Set the model only after the docs publish one.",
        { code: "music_unavailable", retryable: false },
      );
    }

    const body = await this.requestJson<Record<string, unknown>>(this.musicPath, {
      method: "POST",
      body: {
        model: this.musicModel,
        prompt,
        duration: options.durationSeconds,
        instrumental: options.instrumental,
        ...(options.uploadUrl ? { output: { upload_url: options.uploadUrl } } : {}),
        response_format: "b64_json",
      },
    });

    const uploaded = body.uploaded_to_storage === true || body.uploadedToS3 === true;
    if (uploaded) {
      return { uploadedToS3: true, contentType: "audio/mpeg", extension: "mp3" };
    }

    const data = firstRecord(body.data) ?? body;
    const b64 = readString(data, "b64_json") ?? readString(data, "audio");
    if (b64) {
      const bytes = Buffer.from(b64.includes(",") ? b64.slice(b64.indexOf(",") + 1) : b64, "base64");
      const contentType = sniffAudio(bytes) ?? "audio/mpeg";
      return {
        bytes,
        contentType,
        extension: extensionFor(contentType),
        ...(typeof data.duration === "number" ? { durationSeconds: data.duration } : {}),
      };
    }
    const url = readString(data, "url");
    if (url) {
      return { url, contentType: "audio/mpeg", extension: "mp3" };
    }
    throw new XaiError("Music generation returned neither bytes, a URL, nor an S3 upload.", { retryable: false });
  }

  async generateCover(prompt: string): Promise<{ bytes?: Uint8Array; url?: string; contentType: string }> {
    const body = await this.requestJson<ImageGenerationResponse>("/images/generations", {
      method: "POST",
      body: {
        model: this.imageModel,
        prompt,
        n: 1,
        aspect_ratio: "1:1",
        resolution: "1k",
        quality: "medium",
        response_format: "b64_json",
      },
    });
    const image = body.data?.[0];
    if (image?.b64_json) {
      return { bytes: Buffer.from(image.b64_json, "base64"), contentType: image.mime_type ?? "image/jpeg" };
    }
    if (image?.url) return { url: image.url, contentType: image.mime_type ?? "image/jpeg" };
    throw new XaiError("Cover generation returned neither base64 nor a URL.", { retryable: false });
  }

  async completeJson<T>(system: string, user: string): Promise<T> {
    const body = await this.requestJson<ChatCompletionResponse>("/chat/completions", {
      method: "POST",
      body: {
        model: this.textModel,
        temperature: 0.4,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
      },
    });
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new XaiError("Text model returned an empty message.", { retryable: true });
    try {
      return JSON.parse(content) as T;
    } catch (error) {
      throw new XaiError("Text model returned invalid JSON.", { retryable: true, cause: error });
    }
  }

  private async requestJson<T>(path: string, init: { method: "POST"; body: unknown }): Promise<T> {
    let lastError: XaiError | undefined;
    for (let attempt = 1; attempt <= this.retry.maxAttempts; attempt += 1) {
      try {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method: init.method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(init.body),
        });
        if (!response.ok) {
          const detail = await readErrorBody(response);
          const retryable = RETRYABLE_STATUS.has(response.status);
          const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"), this.now());
          const error = new XaiError(`xAI POST ${path} failed (${response.status}): ${detail.message}`, {
            status: response.status,
            ...(detail.code ? { code: detail.code } : {}),
            retryable,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          });
          this.usage.push({ kind: path, model: this.modelFor(path), statusCode: response.status });
          if (!retryable || attempt === this.retry.maxAttempts) throw error;
          lastError = error;
          const delay = backoffDelayMs(attempt, this.retry, retryAfterMs, this.random);
          this.log(`retry ${attempt}/${this.retry.maxAttempts} after HTTP ${response.status} in ${delay}ms`);
          await this.sleep(delay);
          continue;
        }
        this.usage.push({ kind: path, model: this.modelFor(path), statusCode: response.status });
        return (await response.json()) as T;
      } catch (error) {
        if (error instanceof XaiError && !error.retryable) throw error;
        const wrapped =
          error instanceof XaiError
            ? error
            : new XaiError(error instanceof Error ? error.message : "xAI request failed", {
                retryable: true,
                cause: error,
              });
        if (attempt === this.retry.maxAttempts) throw wrapped;
        lastError = wrapped;
        await this.sleep(backoffDelayMs(attempt, this.retry, undefined, this.random));
      }
    }
    throw lastError ?? new XaiError("xAI request failed.", { retryable: true });
  }

  private modelFor(path: string): string {
    if (path === this.musicPath) return this.musicModel ?? "unset";
    if (path.startsWith("/images")) return this.imageModel;
    return this.textModel;
  }
}

export function backoffDelayMs(
  attempt: number,
  retry: RetryOptions,
  retryAfterMs: number | undefined,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (attempt - 1));
  const jitter = Math.floor(random() * Math.min(1_000, exponential));
  const computed = exponential + jitter;
  if (retryAfterMs === undefined) return computed;
  return Math.min(retry.maxDelayMs, Math.max(computed, retryAfterMs));
}

export function parseRetryAfterMs(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1_000);
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - now);
  return undefined;
}

function firstRecord(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value) && isRecord(value[0])) return value[0];
  if (isRecord(value)) return value;
  return undefined;
}

function readString(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readErrorBody(response: Response): Promise<{ message: string; code?: string }> {
  const text = await response.text().catch(() => "");
  if (!text) return { message: response.statusText || `HTTP ${response.status}` };
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } | string; message?: string; code?: string };
    if (typeof parsed.error === "string") return { message: parsed.error, ...(parsed.code ? { code: parsed.code } : {}) };
    if (parsed.error && typeof parsed.error === "object") {
      return { message: parsed.error.message ?? text.slice(0, 400), ...(parsed.error.code ? { code: parsed.error.code } : {}) };
    }
    return { message: parsed.message ?? text.slice(0, 400), ...(parsed.code ? { code: parsed.code } : {}) };
  } catch {
    return { message: text.slice(0, 400) };
  }
}

export function sniffAudio(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return "audio/mpeg";
  const second = bytes[1];
  if (bytes.length >= 2 && bytes[0] === 0xff && second !== undefined && (second & 0xe0) === 0xe0) return "audio/mpeg";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    const kind = String.fromCharCode(bytes[8] ?? 0, bytes[9] ?? 0, bytes[10] ?? 0, bytes[11] ?? 0);
    if (kind === "WAVE") return "audio/wav";
  }
  if (bytes.length >= 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return "audio/flac";
  return undefined;
}

function extensionFor(contentType: string): MusicAsset["extension"] {
  if (contentType === "audio/wav") return "wav";
  if (contentType === "audio/flac") return "flac";
  return "mp3";
}
