/**
 * Correct the Rina worker target function's declared text return type.
 *
 * The original function returned products.category_code (varchar) directly
 * from a RETURNS TABLE column declared as text. PostgreSQL rejects that
 * mismatch at execution time. Keep the existing function owner and grants,
 * replacing only its implementation under the dedicated executor role.
 */
exports.up = pgm => pgm.sql(`
  GRANT CREATE ON SCHEMA public TO infinyx_rina_worker_executor;
  GRANT infinyx_rina_worker_executor TO CURRENT_USER
    WITH SET TRUE, INHERIT FALSE;

  SET ROLE infinyx_rina_worker_executor;

  CREATE OR REPLACE FUNCTION public.rinovyx_rina_worker_list_targets(p_limit integer)
  RETURNS TABLE (
    tenant_id text,
    user_id uuid,
    discovery_query text,
    category_code text,
    discovery_modes text[]
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina worker function owner must not bypass RLS' USING ERRCODE = '42501';
    END IF;
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'Invalid Rina worker target limit' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    WITH selected AS (
      SELECT pref.tenant_id, pref.user_id
        FROM public.rinovyx_rina_prospect_preferences pref
       WHERE pref.enabled = true
         AND EXISTS (
           SELECT 1 FROM public.products p
            WHERE p.tenant_id = pref.tenant_id
              AND p.archived_at IS NULL
              AND p.availability_status = 'active'
              AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
         )
       ORDER BY pref.last_discovery_at ASC NULLS FIRST,
                pref.updated_at ASC, pref.tenant_id, pref.user_id
       LIMIT p_limit
       FOR UPDATE OF pref SKIP LOCKED
    ),
    claimed AS (
      UPDATE public.rinovyx_rina_prospect_preferences pref
         SET last_discovery_at = clock_timestamp()
        FROM selected
       WHERE pref.tenant_id = selected.tenant_id
         AND pref.user_id = selected.user_id
       RETURNING pref.tenant_id, pref.user_id, pref.discovery_modes
    )
    SELECT claimed.tenant_id,
           claimed.user_id,
           left(concat_ws(' ', t.name, t.business_description,
             (SELECT string_agg(product_names.name, ' ')
                FROM (
                  SELECT p.name
                    FROM public.products p
                   WHERE p.tenant_id = claimed.tenant_id
                     AND p.archived_at IS NULL
                     AND p.availability_status = 'active'
                     AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
                   ORDER BY p.updated_at DESC, p.product_id
                   LIMIT 8
                ) product_names
             )), 160),
           COALESCE((
             SELECT p.category_code::text
               FROM public.products p
              WHERE p.tenant_id = claimed.tenant_id
                AND p.archived_at IS NULL
                AND p.availability_status = 'active'
                AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
                AND p.category_code IS NOT NULL
              ORDER BY p.updated_at DESC, p.product_id
              LIMIT 1
           ), 'general'),
           claimed.discovery_modes
      FROM claimed
      JOIN public.tenants t ON t.id = claimed.tenant_id
     ORDER BY claimed.tenant_id, claimed.user_id;
  END;
  $function$;

  RESET ROLE;

  REVOKE CREATE ON SCHEMA public FROM infinyx_rina_worker_executor;
  REVOKE SET OPTION FOR infinyx_rina_worker_executor FROM CURRENT_USER;
  REVOKE infinyx_rina_worker_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 203 is forward-only: the Rina worker target function return type correction must be preserved.');
};
