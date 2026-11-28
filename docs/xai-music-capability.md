# xAI music capability

Recorded 28 November 2026. Re-read the linked pages before changing a default.

## Sources

- Index: https://docs.x.ai/llms.txt
- OpenAPI: https://docs.x.ai/openapi.json (39 paths; none contain music, song, or instrumental)
- Models and prices: https://docs.x.ai/developers/models.md
- Rate limits: https://docs.x.ai/developers/rate-limits.md
- Voice: https://docs.x.ai/developers/model-capabilities/audio/voice.md
- Security and retention: https://docs.x.ai/developers/faq/security.md
- Live probe: `POST https://api.x.ai/v1/audio/generations` returned HTTP 404, body “The requested resource was not found.”

The visual-library key on this machine was disabled (`permission-denied`, team `7c01354e-5e3f-41e0-917f-9160a48bb6bf`). The 404 did not depend on that key. Model-list calls with the disabled key returned 403, which is a different response.

## What exists

Text, image generation, video generation, and voice. Video models can generate an audio track as part of a clip of 1–15 seconds. Text-to-speech and speech-to-speech audio is watermarked with AudioSeal. That watermark is for synthetic speech, and those endpoints are speech endpoints.

Image generation on a zero-data-retention team returns base64 or writes to caller-supplied upload URLs. Video on that team requires `output.upload_url`. Northroom’s store can presign that PUT. The music request body includes the same `output.upload_url` field so the adapter is ready if a future music API matches the video shape. That field is not proof the API exists.

## What does not exist

A music model, a music price, and a music rate limit. Northroom’s `XaiClient.generateMusic` throws `music_unavailable` unless `XAI_MUSIC_MODEL` is set. The HTTP desk returns 409 for the same reason.

## Account limits you still have to read

Spend tiers for text and voice start at Tier 0 ($0) and rise at $50, $250, $1,000, and $5,000. The console is the authority for a team. Image and video increases go through sales@x.ai. Northroom’s `.env` ceilings are local governors. They are not a copy of Tier 0 music limits, because no such row exists.

## Rights

Do not describe generated audio as royalty-free in the product. Enterprise terms and consumer terms differ on training and on the license the customer receives. The track page stores a provider name and a summary. Seed tracks are the exception: they are produced by `src/catalog/seed.ts` and marked CC0 1.0.

## When a music model is announced

1. Quote the docs URL, model id, duration limits, output format, and price in this file.
2. Set `XAI_MUSIC_MODEL` in your `.env` only.
3. Set `ESTIMATED_USD_PER_TRACK` from the published price, not from the 0.08 placeholder.
4. Generate one track, listen to it, and read the review notes before raising concurrency.
