exports.shorthands = undefined;

/**
 * Move platform finance SECURITY DEFINER entry points out of the ordinary
 * application role. A separately provisioned LOGIN role must be a member of
 * infinyx_platform_finance_api; the migration never creates credentials or
 * grants that membership to infinyx_app.
 *
 * HTTP finance routes still require the existing verified-session and fresh
 * MFA checks. This database role is a service boundary, not an MFA substitute.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $finance_api_role$
    DECLARE
      role_exists boolean;
      role_login boolean;
      role_super boolean;
      role_bypass boolean;
      role_create_db boolean;
      role_create_role boolean;
      role_replication boolean;
    BEGIN
      SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
         WHERE rolname = 'infinyx_platform_finance_api'
      ) INTO role_exists;

      IF NOT role_exists THEN
        EXECUTE 'CREATE ROLE infinyx_platform_finance_api NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';
      ELSE
        SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreatedb,
               rolcreaterole, rolreplication
          INTO role_login, role_super, role_bypass, role_create_db,
               role_create_role, role_replication
          FROM pg_catalog.pg_roles
         WHERE rolname = 'infinyx_platform_finance_api';

        IF role_login OR role_super OR role_bypass OR role_create_db
           OR role_create_role OR role_replication THEN
          RAISE EXCEPTION 'Existing platform finance API role has unsafe attributes';
        END IF;
      END IF;
    END;
    $finance_api_role$;

    GRANT USAGE ON SCHEMA public TO infinyx_platform_finance_api;

    REVOKE ALL ON FUNCTION public.platform_check_permission(uuid, text)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_record_authorization_denial(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid)
      FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app;

    GRANT EXECUTE ON FUNCTION public.platform_check_permission(uuid, text)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_record_authorization_denial(uuid, text, text)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid)
      TO infinyx_platform_finance_api;

    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      TO infinyx_platform_finance_api;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      TO infinyx_platform_finance_api;

    DO $verify_finance_api_boundary$
    DECLARE
      signatures text[] := ARRAY[
        'public.platform_check_permission(uuid, text)',
        'public.platform_record_authorization_denial(uuid, text, text)',
        'public.platform_verify_payment(uuid, uuid)',
        'public.platform_reject_payment(uuid, uuid, text)',
        'public.platform_list_payment_submissions(uuid)',
        'public.platform_get_payment_submission(uuid, uuid)',
        'public.platform_list_settlements(uuid)',
        'public.platform_list_seller_payment_instructions(uuid)',
        'public.platform_review_seller_payment_instruction(uuid, uuid, text, text)',
        'public.platform_list_buyer_payment_receipts(uuid)',
        'public.platform_get_buyer_receipt_content_ref(uuid, uuid)',
        'public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)'
      ];
      signature text;
    BEGIN
      IF has_schema_privilege('infinyx_platform_finance_api', 'public', 'CREATE') THEN
        RAISE EXCEPTION 'Dedicated finance API role must not have CREATE on public schema';
      END IF;
      IF NOT has_schema_privilege('infinyx_platform_finance_api', 'public', 'USAGE') THEN
        RAISE EXCEPTION 'Dedicated finance API role is missing public schema USAGE';
      END IF;
      IF pg_catalog.pg_has_role('infinyx_app', 'infinyx_platform_finance_api', 'MEMBER') THEN
        RAISE EXCEPTION 'Ordinary application role must not inherit platform finance API membership';
      END IF;

      FOREACH signature IN ARRAY signatures LOOP
        IF has_function_privilege('infinyx_app', signature, 'EXECUTE') THEN
          RAISE EXCEPTION 'Ordinary application role retains EXECUTE on %', signature;
        END IF;
        IF NOT has_function_privilege('infinyx_platform_finance_api', signature, 'EXECUTE') THEN
          RAISE EXCEPTION 'Dedicated finance API role is missing EXECUTE on %', signature;
        END IF;
        IF EXISTS (
          SELECT 1
            FROM pg_catalog.pg_proc proc
            CROSS JOIN LATERAL aclexplode(
              COALESCE(proc.proacl, acldefault('f', proc.proowner))
            ) acl
           WHERE proc.oid = signature::regprocedure
             AND acl.grantee = 0
             AND acl.privilege_type = 'EXECUTE'
        ) THEN
          RAISE EXCEPTION 'PUBLIC retains EXECUTE on %', signature;
        END IF;
      END LOOP;
    END;
    $verify_finance_api_boundary$;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only; do not restore ordinary-app EXECUTE on privileged finance functions.');
};
