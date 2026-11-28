# Architecture

Northroom is one Node process. SQLite holds the catalogue and the job queue. Audio lives in S3, or in `data/media` when S3 is not configured.

## Why it resembles visual-library

[visual-library](https://github.com/apurvbuilds/visual-library) already solved a narrower version of this pipeline:

- `.env` overrides the shell, and the key never reaches the client.
- `XaiClient` retries 408, 409, 425, 429, and 5xx, honors `Retry-After`, and fails other 4xx immediately.
- Video is asynchronous: submit, poll, then store.
- Zero-data-retention teams cannot receive a hosted file. The worker presigns a PUT for 20 minutes and the provider writes the object.
- Image bytes, when returned as base64, move from memory to S3. They are not written to a project file first.
- `data/completed.jsonl` makes a rerun skip finished ids. An exact normalized prompt is the duplicate key.
- Cache-Control on media is `public, max-age=31536000, immutable`.
- Concurrency is a config value, not a constant buried in a loop.

Northroom keeps those decisions and changes the product around them.

| visual-library | Northroom |
| --- | --- |
| JSONL queue and completion log | SQLite jobs and tracks, so the site and the desk share one record |
| Publish every successful upload | Hold for review. The worker never sets `published` |
| Prompt text is the catalogue | Mood, genre, use, duration, BPM, energy, vocals, license |
| No spend cap | Daily and monthly caps refuse the next job |
| Image and video models exist | Music model is optional and closed by default |

## Request path

1. A person writes a brief on `/admin`, or the brief template composes one from mood, genre, use, duration, energy, vocals, and instrumentation.
2. `enqueueJob` rejects a prompt whose normalized text is already queued or already a live track. A repeated idempotency key returns the original job.
3. The worker claims one queued job whose `next_run_at` has passed, highest priority first.
4. The rate gate and the spend cap can both refuse to start. The job stays queued.
5. If S3 can presign a PUT, that URL is offered to the provider so a zero-data-retention team can write the object without Northroom buffering it.
6. Otherwise bytes or a remote URL are streamed into storage. A remote body is piped into multipart upload. It is not saved as a local temp file first.
7. When the bytes are local, ffmpeg measures duration, peak, integrated loudness, and silence. A failing score stays in `review` with notes. It is not deleted and it is not published.
8. Approve on the desk sets `published` and `published_at`. Reject keeps the row out of search.

Pause sets a queued or running job to `paused`. Resume puts it back on the queue. A failed job records the error and does not retry when the error is a 4xx other than the retryable set, or when attempts reach `max_attempts`.

## Delivery

Published pages are server-rendered. The player is a small script that keeps one `Audio` element across navigations in the same document, and requests `/api/tracks/:slug/audio` so the bucket name is not part of the page.

Search is SQL plus a small lexicon for creator sentences. It is not an embedding index. That can be added later without changing the track page URLs.

## What is deliberately absent

- No automatic publish.
- No second account, no key pool, no undocumented music path.
- No claim that a generated file is commercially cleared.
- No semantic-search service.
