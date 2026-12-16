#!/usr/bin/env bash
set -euo pipefail
umask 077

# Read-only pg_dump. Never restores, drops, migrates, or changes database data.
if [[ "${RINOVYX_BACKUP_TARGET_APPROVED:-}" != "YES" ]]; then
  echo "Refusing backup: set RINOVYX_BACKUP_TARGET_APPROVED=YES after verifying the target." >&2
  exit 2
fi
for name in PGHOST PGPORT PGUSER PGDATABASE PGPASSFILE; do
  if [[ -z "${!name:-}" ]]; then
    echo "Missing required PostgreSQL setting: $name" >&2
    exit 2
  fi
done
if [[ "${PGSSLMODE:-}" != "verify-full" ]]; then
  echo "Refusing backup unless PGSSLMODE=verify-full." >&2
  exit 2
fi
if [[ ! -s "$PGPASSFILE" ]]; then
  echo "PGPASSFILE must point to a non-empty password file." >&2
  exit 2
fi
: "${BACKUP_ENCRYPTION_KEY_FILE:?Set BACKUP_ENCRYPTION_KEY_FILE to a protected GPG passphrase file.}"
if [[ ! -s "$BACKUP_ENCRYPTION_KEY_FILE" ]]; then
  echo "Backup encryption key file is missing or empty." >&2
  exit 2
fi
for command_name in pg_dump pg_restore gpg sha256sum; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is unavailable: $command_name" >&2
    exit 2
  fi
done

backup_dir="${RINOVYX_BACKUP_DIR:-"$HOME/rinovyx-backups"}"
mkdir -p "$backup_dir"
if [[ ! -d "$backup_dir" || -L "$backup_dir" ]]; then
  echo "Backup destination must be a real directory, not a symlink." >&2
  exit 2
fi
chmod 700 "$backup_dir"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
target_label="${PGDATABASE//[^a-zA-Z0-9_-]/_}"
work_dir="$(mktemp -d "$backup_dir/.rinovyx-backup.XXXXXX")"
dump_file="$work_dir/database.dump"
encrypted_file="$work_dir/database.dump.gpg"
verified_file="$work_dir/verified.dump"
final_file="$backup_dir/rinovyx-${target_label}-${timestamp}.dump.gpg"
if [[ -e "$final_file" ]]; then
  echo "A backup with this timestamp already exists; refusing to overwrite it." >&2
  exit 2
fi
cleanup() { rm -rf "$work_dir"; }
trap cleanup EXIT

echo "Starting read-only PostgreSQL backup."
echo "Target host: $PGHOST"
echo "Target database: $PGDATABASE"
echo "PostgreSQL client: $(pg_dump --version)"

# Credentials are read from PGPASSFILE, not embedded in command arguments.
pg_dump --no-password --format=custom --no-owner --no-acl --file="$dump_file"
if [[ ! -s "$dump_file" ]]; then
  echo "pg_dump produced an empty archive; refusing to publish it." >&2
  exit 1
fi

gpg --batch --yes --pinentry-mode loopback \
  --passphrase-file "$BACKUP_ENCRYPTION_KEY_FILE" \
  --symmetric --cipher-algo AES256 \
  --output "$encrypted_file" "$dump_file"
if [[ ! -s "$encrypted_file" ]]; then
  echo "Encrypted backup is empty; refusing to publish it." >&2
  exit 1
fi

# Verify decryption and PostgreSQL archive readability before publication.
gpg --batch --yes --pinentry-mode loopback \
  --passphrase-file "$BACKUP_ENCRYPTION_KEY_FILE" \
  --decrypt --output "$verified_file" "$encrypted_file" 2>/dev/null
pg_restore --list "$verified_file" >/dev/null
mv "$encrypted_file" "$final_file"
chmod 600 "$final_file"
checksum="$(sha256sum "$final_file" | awk '{print $1}')"

printf 'Encrypted PostgreSQL backup completed and verified.\n'
printf 'Backup file: %s\n' "$final_file"
printf 'Encrypted file SHA-256: %s\n' "$checksum"
printf 'Backup size bytes: %s\n' "$(wc -c < "$final_file" | tr -d ' ')"
printf 'Encryption: GPG symmetric AES-256\n'
printf 'Archive verification: decrypt + pg_restore --list passed\n'
