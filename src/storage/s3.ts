import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { AppEnv } from "../shared/env.js";
import { s3Configured } from "../shared/env.js";

export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export interface StoredObject {
  key: string;
  bytes: number;
  contentType: string;
  storage: "s3" | "local";
}

export interface ObjectStore {
  putBytes(key: string, bytes: Uint8Array, contentType: string): Promise<StoredObject>;
  putStream(key: string, sourceUrl: string, contentType: string): Promise<StoredObject>;
  presignPut(key: string, contentType: string): Promise<string | undefined>;
  playbackUrl(key: string, publicBaseUrl: string): Promise<string>;
}

export function createObjectStore(env: AppEnv, fetchImpl: typeof fetch = fetch): ObjectStore {
  if (s3Configured(env)) return new S3ObjectStore(env, fetchImpl);
  return new LocalObjectStore(env.mediaDir, fetchImpl);
}

class LocalObjectStore implements ObjectStore {
  constructor(
    private readonly root: string,
    private readonly fetchImpl: typeof fetch,
  ) {
    mkdirSync(root, { recursive: true });
  }

  async putBytes(key: string, bytes: Uint8Array, contentType: string): Promise<StoredObject> {
    const file = this.fileFor(key);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return { key, bytes: bytes.byteLength, contentType, storage: "local" };
  }

  async putStream(key: string, sourceUrl: string, contentType: string): Promise<StoredObject> {
    const response = await this.fetchImpl(sourceUrl);
    if (!response.ok || !response.body) {
      throw new Error(`Asset download failed (${response.status}) before local store.`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return this.putBytes(key, bytes, contentType);
  }

  async presignPut(): Promise<undefined> {
    return undefined;
  }

  async playbackUrl(key: string, publicBaseUrl: string): Promise<string> {
    return `${publicBaseUrl}/media/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  readStream(key: string): Readable {
    return createReadStream(this.fileFor(key));
  }

  private fileFor(key: string): string {
    const safe = key.split("/").filter((part) => part && part !== "." && part !== "..");
    return path.join(this.root, ...safe);
  }
}

class S3ObjectStore implements ObjectStore {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly fetchImpl: typeof fetch;
  private readonly publicBase: string | undefined;

  constructor(env: AppEnv, fetchImpl: typeof fetch) {
    this.bucket = env.s3BucketName ?? "";
    this.fetchImpl = fetchImpl;
    this.publicBase = env.s3PublicBaseUrl;
    this.client = new S3Client({
      region: env.awsRegion ?? "us-east-1",
      credentials: {
        accessKeyId: env.awsAccessKeyId ?? "",
        secretAccessKey: env.awsSecretAccessKey ?? "",
      },
      ...(env.s3Endpoint ? { endpoint: env.s3Endpoint, forcePathStyle: env.s3ForcePathStyle } : {}),
    });
  }

  async presignPut(key: string, contentType: string): Promise<string> {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
        CacheControl: IMMUTABLE_CACHE_CONTROL,
      }),
      { expiresIn: 20 * 60 },
    );
  }

  async playbackUrl(key: string, publicBaseUrl: string): Promise<string> {
    if (this.publicBase) {
      return `${this.publicBase}/${key.split("/").map(encodeURIComponent).join("/")}`;
    }
    const signed = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: 60 * 60,
    });
    return signed || publicBaseUrl;
  }

  async putBytes(key: string, bytes: Uint8Array, contentType: string): Promise<StoredObject> {
    await this.upload(key, contentType, bytes.byteLength, Readable.from(Buffer.from(bytes)));
    return { key, bytes: bytes.byteLength, contentType, storage: "s3" };
  }

  async putStream(key: string, sourceUrl: string, contentType: string): Promise<StoredObject> {
    const response = await this.fetchImpl(sourceUrl);
    if (!response.ok || !response.body) {
      throw new Error(`Asset download failed (${response.status}) before upload to s3://${this.bucket}`);
    }
    const lengthHeader = response.headers.get("content-length");
    const length = lengthHeader ? Number(lengthHeader) : undefined;
    const body = Readable.fromWeb(response.body as NodeWebReadableStream);
    await this.upload(key, contentType, length, body);
    return { key, bytes: length ?? 0, contentType, storage: "s3" };
  }

  private async upload(key: string, contentType: string, contentLength: number | undefined, body: Readable): Promise<void> {
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: IMMUTABLE_CACHE_CONTROL,
        ...(contentLength !== undefined ? { ContentLength: contentLength } : {}),
      },
      queueSize: 4,
      partSize: 5 * 1024 * 1024,
      leavePartsOnError: false,
    });
    await upload.done();
  }
}

export function isLocalStore(store: ObjectStore): store is LocalObjectStore {
  return store instanceof LocalObjectStore;
}
