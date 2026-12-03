\set ON_ERROR_STOP on

-- This script runs against an ephemeral PostgreSQL service in CI.
-- The schema migration is applied immediately before this file.

INSERT INTO principals (id, status) VALUES
  ('10000000-0000-4000-8000-000000000001', 'active'),
  ('10000000-0000-4000-8000-000000000002', 'disabled');

INSERT INTO external_identities (issuer, subject, principal_id) VALUES
  ('https://issuer.example.test/realm-a', 'Subject/Case', '10000000-0000-4000-8000-000000000001'),
  ('https://issuer.example.test/realm-b', 'Subject/Case', '10000000-0000-4000-8000-000000000002');

DO $$
BEGIN
  IF (SELECT count(*) FROM external_identities WHERE subject = 'Subject/Case') <> 2 THEN
    RAISE EXCEPTION 'issuer/subject composite identity mapping failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM external_identities e
    JOIN principals p ON p.id = e.principal_id
    WHERE e.issuer = 'https://issuer.example.test/realm-a'
      AND e.subject = 'Subject/Case'
      AND p.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active exact identity lookup failed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM external_identities e
    JOIN principals p ON p.id = e.principal_id
    WHERE e.issuer = 'https://issuer.example.test/realm-b'
      AND e.subject = 'Subject/Case'
      AND p.status = 'active'
  ) THEN
    RAISE EXCEPTION 'disabled principal was not excluded';
  END IF;

  BEGIN
    INSERT INTO external_identities (issuer, subject, principal_id)
    VALUES ('https://issuer.example.test/realm-a', 'Subject/Case',
            '10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'duplicate external identity unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $$;

INSERT INTO principal_role_grants
  (id, principal_id, role, runtime_scope, granted_at, expires_at)
VALUES
  ('20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001',
   'runtime_operator', 'private-alpha', now(), now() + interval '1 hour'),
  ('20000000-0000-4000-8000-000000000002',
   '10000000-0000-4000-8000-000000000001',
   'security_quality_reviewer', 'private-alpha', now() - interval '1 hour', now() - interval '1 second'),
  ('20000000-0000-4000-8000-000000000003',
   '10000000-0000-4000-8000-000000000001',
   'security_quality_reviewer', 'private-alpha', now(), now() + interval '1 hour');

UPDATE principal_role_grants
   SET revoked_at = now()
 WHERE id = '20000000-0000-4000-8000-000000000003';

DO $$
DECLARE
  active_count integer;
BEGIN
  SELECT count(*) INTO active_count
    FROM principal_role_grants g
    JOIN principals p ON p.id = g.principal_id
   WHERE g.principal_id = '10000000-0000-4000-8000-000000000001'
     AND g.runtime_scope = 'private-alpha'
     AND p.status = 'active'
     AND g.revoked_at IS NULL
     AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp());

  IF active_count <> 1 THEN
    RAISE EXCEPTION 'active grant filtering failed: expected 1, got %', active_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM principal_role_grants
     WHERE principal_id = '10000000-0000-4000-8000-000000000001'
       AND runtime_scope = 'other-scope'
       AND revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'runtime scope isolation failed';
  END IF;
END $$;

SELECT 'PostgreSQL identity and authorization integration checks passed' AS result;
