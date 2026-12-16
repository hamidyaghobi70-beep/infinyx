# RINOVYX PostgreSQL Backup Runbook

**Status: operator-run encrypted backup capability prepared; unattended/off-site backup is not enabled.**

## What this adds

`scripts/backup-postgres.sh` creates a PostgreSQL custom-format dump, encrypts it with GPG symmetric AES-256, decrypts it into a private temporary directory to verify the archive with `pg_restore --list`, then publishes the encrypted file. It calculates a SHA-256 checksum of the encrypted artifact.

The script is read-only with respect to PostgreSQL. It does not run migrations, restore into a database, drop databases, or change application data. It refuses to run unless the operator explicitly sets `RINOVYX_BACKUP_TARGET_APPROVED=YES` and PostgreSQL TLS hostname verification is enabled with `PGSSLMODE=verify-full`.

## Required tools

- PostgreSQL client utilities: `pg_dump` and `pg_restore`.
- GnuPG: `gpg`.
- `sha256sum`.
- A protected PostgreSQL password file (`PGPASSFILE`), permission-restricted to the account running the backup.
- A separate protected file containing the GPG passphrase (`BACKUP_ENCRYPTION_KEY_FILE`). Keep this key outside the repository and outside the backup directory. Store a recovery copy in an approved password/secret manager.

Use a PostgreSQL client major version compatible with the database server. Do not place passwords, connection URLs, or encryption keys in shell history, command arguments, logs, issues, or this repository.

## Operator setup

Configure these variables in a trusted machine or controlled backup runner. Do not paste their secret values into chat or commit them:

- `RINOVYX_BACKUP_TARGET_APPROVED=YES` — explicit confirmation that the host and database are the intended backup target.
- `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` — target identity.
- `PGPASSFILE` — path to the protected PostgreSQL password file.
- `PGSSLMODE=verify-full` — require TLS certificate and hostname verification.
- `BACKUP_ENCRYPTION_KEY_FILE` — path to the protected GPG passphrase file.
- Optional `RINOVYX_BACKUP_DIR` — secure destination directory. Default: `$HOME/rinovyx-backups`.

Then run:

```bash
bash scripts/backup-postgres.sh
```

The destination directory is restricted to owner access (mode 0700), and each completed backup file is mode 0600. The script keeps temporary plaintext dump material in a private temporary directory and removes it on exit. Use encrypted storage on a separate machine or approved off-site destination for durable protection against host loss.

## Restore and recovery

A successful backup command proves that the dump was created, encrypted, decrypted, and readable by `pg_restore`. It does **not** prove that the application can recover successfully.

For every environment, the database owner must arrange periodic restore drills against a newly created, isolated disposable PostgreSQL database. Never test restoration against the source database or a persistent Staging/Production database. Restore only into the owner-approved disposable target and verify schema, migration ledger, representative row counts, application smoke tests, and measured recovery time.

Keep the GPG recovery key separate from the backup files. Losing that key makes the encrypted backups unusable.

## Retention, scheduling, and alerting

This change deliberately does not create a cron job, GitHub schedule, cloud bucket, or external storage account. A local file on the same host is not a disaster-recovery backup. Before unattended operation, the environment owner must choose and approve:

1. A separate off-site or independently administered encrypted storage destination.
2. Backup frequency and approved Recovery Point Objective (RPO).
3. Retention and deletion policy, including legal/data-retention requirements.
4. Key custody, rotation, and recovery procedure.
5. Monitoring destination and the person/team responsible for failed or stale backups.
6. A tested restore procedure and Recovery Time Objective (RTO).

Do not automatically delete old backups until the owner-approved retention policy and off-site copy have been verified.

## Current limitations

- No production/Staging credentials were accessed or configured by this repository change.
- No real database backup was run by CI or by this change.
- No off-site storage or unattended schedule is enabled.
- The existing CI backup/restore rehearsal remains a separate disposable-database test and does not establish real-environment backup freshness, retention, RPO, or RTO.
