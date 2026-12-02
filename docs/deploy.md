# Deploy

Northroom runs as one Node process.

## Environment

Copy `.env.example`. The file overrides a shell export of the same name, matching visual-library.

Required for the public site: nothing. The seed catalogue plays from local disk.

Required before generation:

- `XAI_API_KEY`
- `XAI_MUSIC_MODEL`, set only after `docs/xai-music-capability.md` names one
- `ESTIMATED_USD_PER_TRACK` taken from the published price
- `DAILY_SPEND_CAP_USD` and `MONTHLY_SPEND_CAP_USD` set to amounts you are willing to spend unattended

Required before a public desk:

- `ADMIN_TOKEN`

Required for S3:

- `AWS_REGION`
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `S3_BUCKET_NAME`

Optional:

- `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE=true` for an S3-compatible store
- `S3_PUBLIC_BASE_URL` for a CDN
- `PUBLIC_BASE_URL` for canonical links
- `MUSIC_REQUESTS_PER_MINUTE`, `MUSIC_CONCURRENCY`

The IAM user should be limited to the one bucket: `s3:PutObject`, `s3:GetObject`, `s3:AbortMultipartUpload`, `s3:ListMultipartUploadParts`. Public reads belong on the CDN or a bucket policy for the `audio/` and `covers/` prefixes, not on the access key.

## Process

```bash
pnpm install --frozen-lockfile
pnpm run seed   # only for a demonstration catalogue
pnpm start
```

Put a reverse proxy on `PORT`. The process does not terminate TLS.

Back up `DATABASE_PATH`. Losing the SQLite file loses titles, licenses, and job history even if the audio objects remain.

## Cache

Media responses from this process use a one-hour cache. Objects uploaded to S3 use `Cache-Control: public, max-age=31536000, immutable` because the key includes the job id. Change a master by writing a new key and updating the track row.
