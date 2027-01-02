# Disaster Recovery Plan

## Actual Targets (Matched to Deployed Automation)
- **RTO**: 4 hours (manual decrypt + restore + verification)
- **RPO**: **24 hours** (daily backup at `01:30 IST` via `.github/workflows/daily-backup.yml`)
- **Retention**: 90 days in encrypted GitHub Actions artifacts (12+ months when `BACKUP_GCS_BUCKET` or `BACKUP_S3_BUCKET` off-site sync is configured).

> Note: Firebase Auth exports store user metadata/UIDs/custom claims only (not password hashes). Restored users who were deleted from Auth would reset passwords via Firebase Auth email/phone reset flow.

## Firestore Restore Procedure (Verified with Manifest)
1. Download the encrypted backup artifact (`daily-backup-<run_id>`) from GitHub Actions (or GCS/S3 off-site bucket).
2. Decrypt both the Firestore JSON and manifest with `BACKUP_ENCRYPTION_KEY`:
   ```bash
   BACKUP_ENCRYPTION_KEY="..." npx vite-node --config vite.config.ts scripts/automation/backupCrypto.ts decrypt-file backup/firestore_backup_<ts>.json.enc /tmp/restore.json
   BACKUP_ENCRYPTION_KEY="..." npx vite-node --config vite.config.ts scripts/automation/backupCrypto.ts decrypt-file backup/manifest_<ts>.json.enc /tmp/manifest.json
   ```
3. **Always dry-test against the Firestore emulator first**:
   ```bash
   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 VITE_FIREBASE_PROJECT_ID=demo-test npx vite-node --script scripts/automation/restore.ts /tmp/restore.json --require-manifest --manifest=/tmp/manifest.json
   ```
4. **Production restore** (requires explicit confirmation flags matching Admin SDK project ID):
   ```bash
   npx vite-node --script scripts/automation/restore.ts /tmp/restore.json --require-manifest --manifest=/tmp/manifest.json --confirm-production --project=mysuru-paakashale-erp
   ```
5. Securely delete `/tmp/restore.json` and `/tmp/manifest.json` after verification.

## Code / Rules Rollback Procedure
1. Revert Hosting release in **Firebase Console → Hosting → Release History → Rollback**.
2. Revert `firestore.rules` by checking out the previous known-good commit on `main` and running `Deploy to Production` (`deploy_target: rules`).
3. Do **not** rely on Remote Config `maintenance_mode` — it is not currently wired in `src/`.
