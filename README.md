# Northroom

Northroom is an open-source catalogue for instrumental background music. It is a discovery site, a review desk, and a generation queue. It is not a claim that every file in the library is royalty-free.

The software is [Apache-2.0](LICENSE). Audio has its own terms, printed on each track page.

## What you can do today

- Browse by mood, genre, use, and duration.
- Search a sentence such as “emotional piano for a storytelling video”.
- Play a track while you move between pages.
- Download a track and share its page.
- Queue a generation from a written brief, once a documented music model exists.
- Hold every generated file for a person to approve.

Seed tracks ship so the product can be heard. They are synthesized by `pnpm run seed` and marked **CC0 1.0**. They are not xAI generations.

## What xAI publishes

Checked on 28 November 2026 against [docs.x.ai](https://docs.x.ai/llms.txt) and `https://docs.x.ai/openapi.json`.

| Capability | Published? | Endpoint |
| --- | --- | --- |
| Text | Yes | `POST /v1/chat/completions`, `POST /v1/responses` |
| Images | Yes | `POST /v1/images/generations` |
| Video, including a soundtrack | Yes | `POST /v1/videos/generations` |
| Speech | Yes | `POST /v1/tts`, speech-to-text, realtime voice |
| Music | **No** | `POST /v1/audio/generations` returned HTTP 404. The OpenAPI spec has no music path. |

Northroom will not invent that endpoint. Generation stays closed until you set `XAI_MUSIC_MODEL` to a model the docs list. Voice output is watermarked speech, not a music bed. Video can include audio, but a clip of at most 15 seconds is the wrong artifact and the wrong price for this library.

## Rate limits and price

Published on [docs.x.ai/developers/rate-limits](https://docs.x.ai/developers/rate-limits) and [docs.x.ai/developers/models](https://docs.x.ai/developers/models) on 28 November 2026. Tiers follow cumulative API spend since 1 January 2026. Tiers do not downgrade. Image and video limits are raised through sales@x.ai, not by the text-tier table.

| Model | Tier 0 | Price |
| --- | --- | --- |
| grok-4.7 | 150 requests/second, 50M tokens/minute | $2 / 1M input, $6 / 1M output under 200k |
| grok-imagine-image-2.0 | 6 requests/second | $0.04 / image |
| grok-imagine-video-1.5 | 10 requests/second | $0.08 / second at the listed base rate |
| Text to Speech | 50 requests/second, 100 sessions | $15 / 1M characters |

There is no published music price and no published music RPM. Northroom therefore uses local ceilings:

- `MUSIC_REQUESTS_PER_MINUTE` (default 4)
- `MUSIC_CONCURRENCY` (default 1)
- `ESTIMATED_USD_PER_TRACK` (default 0.08, a placeholder until a price exists)
- `DAILY_SPEND_CAP_USD` (default 5)
- `MONTHLY_SPEND_CAP_USD` (default 50)

HTTP 429 and 5xx retry with exponential backoff, jitter, and `Retry-After`. Other 4xx fail immediately. A job stops after three attempts. The same prompt cannot be queued twice. A repeated idempotency key returns the original job.

Your team’s real limits are on the [console models page](https://console.x.ai/team/default/models). Do not raise the local ceilings to match a tier you have not read.

## Architecture

The generation shape follows [visual-library](https://github.com/apurvbuilds/visual-library): a thin xAI client, a stream upload that does not write a temp media file, a resumable queue, and a spend record. Northroom is a separate repository. It does not import that code.

```
brief → queue → rate gate → spend cap → xAI → stream to S3 or local disk
      → ffprobe / ffmpeg analysis → review → publish
```

| Path | Role |
| --- | --- |
| `src/generate/xai.ts` | Retrying HTTP client. Music calls require `XAI_MUSIC_MODEL`. |
| `src/generate/scheduler.ts` | Priority queue, pause, resume, idempotency, spend caps. |
| `src/generate/worker.ts` | One job: generate, store, score, hold for review. |
| `src/generate/briefs.ts` | Scene-level prompt templates. |
| `src/storage/s3.ts` | Multipart upload, presigned PUT for zero-data-retention teams, local disk when S3 is unset. |
| `src/audio/analyze.ts` | Duration, peak, LUFS, silence. |
| `src/catalog/` | SQLite catalogue, search, seed. |
| `src/http/server.ts` | Public site, JSON API, admin desk. |
| `web/` | Player, styles, admin client. |

Audio bytes are not stored in SQLite. With S3 configured, a remote URL is streamed into a multipart upload. A presigned PUT is offered when the provider can write the object itself, which is how visual-library handles zero-data-retention video.

The browser never receives `XAI_API_KEY` or AWS credentials. Playback uses a local file route or a short-lived signed GET. Set `S3_PUBLIC_BASE_URL` when a CDN is in front of the bucket.

## Run it

Node 22 or newer, and `ffmpeg` on `PATH` if you seed or score audio.

```bash
pnpm install
cp .env.example .env
pnpm run seed
pnpm start
```

Open http://127.0.0.1:8787.

Add your xAI key to `.env` when you have one. Leave `XAI_MUSIC_MODEL` empty until the docs name a music model. The desk at `/admin` explains the closed state in the page itself.

```bash
pnpm test
pnpm run typecheck
```

## Deploy

The app is one Node process plus a SQLite file, or SQLite plus S3.

1. Put `.env` on the host. Do not bake the key into the image.
2. Create a private bucket. Give the app `s3:PutObject`, `s3:GetObject`, `s3:AbortMultipartUpload`, and `s3:ListMultipartUploadParts` on that bucket only.
3. Put CloudFront, or any S3-compatible CDN, in front of published objects. Set `S3_PUBLIC_BASE_URL`.
4. Set `ADMIN_TOKEN` before the process is reachable beyond your machine. Without it, the desk is open, which is acceptable only on localhost.
5. Set `PUBLIC_BASE_URL` to the public origin so canonical URLs, Open Graph tags, and the sitemap match the site.
6. Run `pnpm run seed` once if you want the CC0 demonstration catalogue. Skip it on a production library that should contain only reviewed generations.
7. Keep `MUSIC_CONCURRENCY` at 1 until you have read your console limits.

SQLite is the catalogue. It is the right store for one instance. A second app server needs a shared database; that move is not wired, and pretending SQLite is shared would lose jobs.

## Licenses, stated separately

1. **This repository.** Apache License 2.0.
2. **Seed audio and SVG covers produced by `pnpm run seed`.** CC0 1.0. The track page says so. They are original synthesis, not scraped music and not model output.
3. **Audio generated through an API account.** Governed by that provider’s terms at generation time. Northroom stores the provider name and a summary. It does not add a royalty-free grant.

Enterprise API terms, as summarized from xAI’s public legal pages, assign output to the customer and forbid using the API to run a competing model service. Consumer terms differ. Read the terms that bind the key you put in `.env` before you tell a creator they may use a file in a client project. Attribution is optional in this app unless the track’s own license text requires it.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Architecture notes are in [docs/architecture.md](docs/architecture.md). The generation findings are in [docs/xai-music-capability.md](docs/xai-music-capability.md).
