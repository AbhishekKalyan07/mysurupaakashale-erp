# Firestore and Auth Backup Strategy

## Actual Automated Backups (GitHub Actions)

Backups run via **GitHub Actions** (Spark-plan compatible, no Cloud Functions required):

- **Daily Backup** (`.github/workflows/daily-backup.yml`, `01:30 IST` / `20:00 UTC`):
  - Exports all active Firestore collections + subcollections (`src/shared/services/firestore/automationService.ts`)
  - Exports Firebase Auth user metadata (`scripts/automation/backupAuth.ts` — UIDs, emails, phones, verified flags, disabled status, custom claims; **excludes password hashes**)
  - Generates `manifest_<timestamp>.json` with `schemaVersion: 1`, doc/user counts, and per-file `sha256` checksums
  - Encrypts all output files with authenticated **AES-256-GCM** (`scripts/automation/backupCrypto.ts`, `MPBK1` envelope)
  - Uploads encrypted artifacts to GitHub Actions (**90-day retention**)
  - Optional off-site sync: automatically uploads to **GCS** (`BACKUP_GCS_BUCKET` secret) and/or **S3** (`BACKUP_S3_BUCKET` + AWS secrets) when configured for 12-month lifecycle retention.
- **Weekly & Monthly Workflows** (`.github/workflows/weekly.yml`, `.github/workflows/monthly.yml`): retain encrypted weekly snapshots and monthly Excel/JSON exports.

## Required Secrets
- `BACKUP_ENCRYPTION_KEY` (required — workflows fail closed if missing)
- `FIREBASE_SERVICE_ACCOUNT` (Admin SDK auth for Auth export & automation)
- Optional off-site retention: `BACKUP_GCS_BUCKET`, or `BACKUP_S3_BUCKET` + `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_DEFAULT_REGION`
- Alerting: `ALERT_WEBHOOK_URL` (optional; GitHub `ops-alert` Issue is always opened on failure)

## Restoring a Backup
See [disaster-recovery.md](./disaster-recovery.md) for decryption, SHA-256 manifest verification, and emulator/production restore commands.
