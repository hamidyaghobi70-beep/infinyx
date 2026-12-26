exports.shorthands = undefined;

/**
 * Neon role provisioning can grant direct read/write privileges to every
 * existing and future public table. The authenticated application must inherit
 * only the reviewed infinyx_app grants, never keep those broad direct grants.
 */
exports.up = pgm => pgm.sql(`
  DO $runtime_acl$
  DECLARE
    runtime_role record;
    migration_role_name text := session_user;
  BEGIN
    SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication,
           rolbypassrls, rolcanlogin, rolinherit
      INTO runtime_role
      FROM pg_catalog.pg_roles
     WHERE rolname = 'rinovyx_runtime';

    IF NOT FOUND THEN
      RETURN;
    END IF;

    IF runtime_role.rolsuper OR runtime_role.rolcreatedb OR
       runtime_role.rolcreaterole OR runtime_role.rolreplication OR
       runtime_role.rolbypassrls OR NOT runtime_role.rolcanlogin OR
       NOT runtime_role.rolinherit THEN
      RAISE EXCEPTION 'rinovyx_runtime must be a non-privileged inheriting login role';
    END IF;

    IF NOT pg_catalog.pg_has_role('rinovyx_runtime', 'infinyx_app', 'USAGE') THEN
      RAISE EXCEPTION 'rinovyx_runtime must inherit the reviewed infinyx_app privilege role';
    END IF;

    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM rinovyx_runtime';
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM rinovyx_runtime';
    EXECUTE 'REVOKE ALL PRIVILEGES ON SCHEMA public FROM rinovyx_runtime';

    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM rinovyx_runtime',
      migration_role_name
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM rinovyx_runtime',
      migration_role_name
    );
  END;
  $runtime_acl$;
`);

exports.down = () => {
  throw new Error('Migration 191 is forward-only: the runtime login must retain only explicit infinyx_app privileges.');
};
