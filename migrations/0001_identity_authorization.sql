-- INFINYX identity and diagnostics authorization schema.
-- Apply with a dedicated migration role. Application queries use a separate
-- least-privilege role. UUIDs are supplied by the application; no extension
-- or database-generated identity is required.

BEGIN;

CREATE TABLE principals (
  id UUID PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE external_identities (
  issuer TEXT COLLATE "C" NOT NULL
    CHECK (length(issuer) > 0),
  subject TEXT COLLATE "C" NOT NULL
    CHECK (length(subject) > 0),
  principal_id UUID NOT NULL
    REFERENCES principals(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT external_identities_issuer_subject_pk
    PRIMARY KEY (issuer, subject)
);

CREATE INDEX external_identities_principal_id_idx
  ON external_identities (principal_id);

CREATE TABLE principal_role_grants (
  id UUID PRIMARY KEY,
  principal_id UUID NOT NULL
    REFERENCES principals(id) ON DELETE RESTRICT,
  role TEXT NOT NULL
    CHECK (role IN ('runtime_operator', 'security_quality_reviewer')),
  runtime_scope TEXT COLLATE "C" NOT NULL
    CHECK (length(runtime_scope) > 0),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NULL,
  revoked_at TIMESTAMPTZ NULL,
  granted_by UUID NULL
    REFERENCES principals(id) ON DELETE RESTRICT,
  CHECK (expires_at IS NULL OR expires_at > granted_at),
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

CREATE INDEX principal_role_grants_active_lookup_idx
  ON principal_role_grants (principal_id, runtime_scope, role)
  WHERE revoked_at IS NULL;

CREATE INDEX principal_role_grants_expiry_idx
  ON principal_role_grants (expires_at)
  WHERE revoked_at IS NULL AND expires_at IS NOT NULL;

COMMIT;

-- Authorization queries MUST additionally require:
--   principals.status = 'active'
--   principal_role_grants.revoked_at IS NULL
--   (expires_at IS NULL OR expires_at > statement_timestamp())
-- and must match the exact principal_id and configured runtime_scope.
-- Never use token-provided role claims as a substitute for these rows.
