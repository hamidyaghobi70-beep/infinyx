exports.shorthands = undefined;

/**
 * Migration 189 attempted to revoke PUBLIC EXECUTE from the platform
 * permission checker while connected as rinovyx_app. That function is owned
 * by the dedicated finance executor role, and the migration login cannot SET
 * ROLE to that owner unless it temporarily receives SET OPTION.
 *
 * Follow the already-established migration 168 owner-switch pattern, revoke
 * PUBLIC access as the actual function owner, preserve the explicit app grant,
 * then remove the temporary SET OPTION from the migration login.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles
          WHERE rolname = 'infinyx_platform_finance_executor'
       )
       OR NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles
          WHERE rolname = 'infinyx_app'
       ) THEN
      RAISE EXCEPTION 'Platform permission checker owner or application role is missing';
    END IF;
  END;
  $preflight$;

  GRANT infinyx_platform_finance_executor TO CURRENT_USER
    WITH SET TRUE, INHERIT FALSE;
  SET LOCAL ROLE infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.platform_check_permission(uuid,text)
    FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_check_permission(uuid,text)
    TO infinyx_app;

  RESET ROLE;
  REVOKE SET OPTION FOR infinyx_platform_finance_executor
    FROM CURRENT_USER;

  DO $verify$
  BEGIN
    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
        CROSS JOIN LATERAL aclexplode(
          COALESCE(p.proacl, acldefault('f', p.proowner))
        ) privilege
       WHERE p.oid = 'public.platform_check_permission(uuid,text)'::regprocedure
         AND privilege.grantee = 0
         AND privilege.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'PUBLIC EXECUTE remains on platform_check_permission after owner-scoped revocation';
    END IF;

    IF NOT has_function_privilege(
      'infinyx_app',
      'public.platform_check_permission(uuid,text)',
      'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'The application privilege role lost the required permission checker EXECUTE grant';
    END IF;
  END;
  $verify$;
`);

exports.down = () => {
  throw new Error('Migration 193 is forward-only: PUBLIC execution of the platform permission checker must remain revoked.');
};
