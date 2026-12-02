# Contributing

Northroom welcomes patches that make the catalogue more trustworthy or the desk easier to operate.

## Setup

```bash
pnpm install
cp .env.example .env
pnpm run seed
pnpm test
pnpm start
```

You do not need an xAI key to work on the site, search, player, or scheduler tests.

## What to change

- Keep generation, scheduling, audio analysis, storage, catalogue, and the site in their current directories.
- Do not add a music endpoint that docs.x.ai does not list. If a model appears, update `docs/xai-music-capability.md` with the page URL and the date you read it, then set the default nowhere except `.env.example` as a comment.
- Do not mark generated audio royalty-free in code, copy, or metadata.
- Do not put secrets in the browser bundle. `web/` is static and has no build step that could hide one.
- Keep new dependencies rare. The app is Node, SQLite, the AWS SDK, and ffmpeg on the host.

## Tests

`pnpm test` covers the queue, spend cap, retry behavior, the closed music client, search, and the HTTP pages. Add a test next to the module you change. A browser-facing change should be exercised against `pnpm start` as well.

## Commits

Write the subject as a sentence about the behaviour that changed. Leave `.env` untracked.
