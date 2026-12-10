exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    DO $worker_role$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
         WHERE rolname = 'infinyx_rinovyx_worker'
      ) THEN
        RAISE EXCEPTION 'RINOVYX worker role already exists; refusing to adopt unknown privileges';
      END IF;
      EXECUTE 'CREATE ROLE infinyx_rinovyx_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';
    END;
    $worker_role$;

    GRANT USAGE ON SCHEMA public TO infinyx_rinovyx_worker;

    -- Cross-tenant reads/writes are confined to two narrow functions owned by
    -- the existing non-login finance executor. The application role receives
    -- EXECUTE only; it receives no direct table access from this migration.
    GRANT SELECT ON public.rinovyx_merchant_service_suspensions
      TO infinyx_platform_finance_executor;
    GRANT INSERT ON public.rinovyx_merchant_service_suspensions
      TO infinyx_platform_finance_executor;
    GRANT UPDATE (statement_id, cutoff_at, minimum_until)
      ON public.rinovyx_merchant_service_suspensions
      TO infinyx_platform_finance_executor;

    CREATE FUNCTION public.list_rinovyx_suspension_tenant_ids()
    RETURNS TABLE(tenant_id text)
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
      SELECT DISTINCT statement.tenant_id
        FROM public.rinovyx_daily_settlement_statements statement
       WHERE statement.state IN ('closed', 'overdue')
         AND statement.amount_due_minor_units - statement.disputed_amount_minor_units -
             COALESCE((
               SELECT SUM(payment.amount_minor_units)
                 FROM public.rinovyx_settlement_payment_submissions payment
                WHERE payment.tenant_id = statement.tenant_id
                  AND payment.statement_id = statement.statement_id
                  AND payment.state = 'verified'
             ), 0) > 0
         AND ((statement.settlement_date + 1)::timestamp AT TIME ZONE 'Asia/Tehran')
               <= clock_timestamp()
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_daily_settlement_statements open_statement
            WHERE open_statement.tenant_id = statement.tenant_id
              AND open_statement.state = 'open'
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_daily_settlement_statements disputed_statement
            WHERE disputed_statement.tenant_id = statement.tenant_id
              AND disputed_statement.state = 'disputed'
         )
       ORDER BY statement.tenant_id
    $function$;

    CREATE FUNCTION public.process_rinovyx_due_suspension(p_tenant_id text)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      active_suspension_id uuid;
      active_cutoff_at timestamptz;
      overdue_row record;
      cutoff_instant timestamptz;
      minimum_until_instant timestamptz;
      new_suspension_id uuid;
      now_instant timestamptz;
    BEGIN
      IF p_tenant_id IS NULL OR char_length(p_tenant_id) NOT BETWEEN 1 AND 256
         OR p_tenant_id ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid tenant identifier' USING ERRCODE = '22023';
      END IF;

      -- One tenant per function call means transaction locks and row locks are
      -- released immediately after that tenant's suspension/audit commit.
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('rinovyx-service:' || p_tenant_id, 0)
      );

      SELECT suspension.suspension_id, suspension.cutoff_at
        INTO active_suspension_id, active_cutoff_at
        FROM public.rinovyx_merchant_service_suspensions suspension
       WHERE suspension.tenant_id = p_tenant_id
         AND suspension.lifted_at IS NULL
       LIMIT 1
       FOR UPDATE;

      IF EXISTS (
        SELECT 1
          FROM public.rinovyx_daily_settlement_statements statement
         WHERE statement.tenant_id = p_tenant_id
           AND statement.state = 'open'
      ) OR EXISTS (
        SELECT 1
          FROM public.rinovyx_daily_settlement_statements statement
         WHERE statement.tenant_id = p_tenant_id
           AND statement.state = 'disputed'
      ) THEN
        RETURN jsonb_build_object('kind', 'skipped');
      END IF;

      -- Find the latest unpaid statement without taking its row lock yet.
      -- Finance verification takes the settlement advisory lock first.
      SELECT statement.statement_id, statement.settlement_date, statement.currency_code
        INTO overdue_row
        FROM public.rinovyx_daily_settlement_statements statement
       WHERE statement.tenant_id = p_tenant_id
         AND statement.state IN ('closed', 'overdue')
         AND statement.amount_due_minor_units - statement.disputed_amount_minor_units -
             COALESCE((
               SELECT SUM(payment.amount_minor_units)
                 FROM public.rinovyx_settlement_payment_submissions payment
                WHERE payment.tenant_id = statement.tenant_id
                  AND payment.statement_id = statement.statement_id
                  AND payment.state = 'verified'
             ), 0) > 0
       ORDER BY statement.settlement_date DESC, statement.currency_code DESC
       LIMIT 1;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'skipped');
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'rinovyx-settlement:' || p_tenant_id || ':' || overdue_row.settlement_date::text,
          0
        )
      );

      -- Re-read after acquiring the finance lock, and only then take the row
      -- lock. This avoids a lock-order inversion with payment verification.
      SELECT statement.statement_id, statement.settlement_date, statement.currency_code
        INTO overdue_row
        FROM public.rinovyx_daily_settlement_statements statement
       WHERE statement.tenant_id = p_tenant_id
         AND statement.state IN ('closed', 'overdue')
         AND statement.amount_due_minor_units - statement.disputed_amount_minor_units -
             COALESCE((
               SELECT SUM(payment.amount_minor_units)
                 FROM public.rinovyx_settlement_payment_submissions payment
                WHERE payment.tenant_id = statement.tenant_id
                  AND payment.statement_id = statement.statement_id
                  AND payment.state = 'verified'
             ), 0) > 0
       ORDER BY statement.settlement_date DESC, statement.currency_code DESC
       LIMIT 1
       FOR UPDATE OF statement;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'skipped');
      END IF;

      cutoff_instant :=
        ((overdue_row.settlement_date + 1)::timestamp AT TIME ZONE 'Asia/Tehran');
      now_instant := clock_timestamp();
      IF now_instant < cutoff_instant THEN
        RETURN jsonb_build_object('kind', 'skipped');
      END IF;
      minimum_until_instant := cutoff_instant + interval '24 hours';

      IF active_suspension_id IS NOT NULL THEN
        -- A later unpaid statement discovered after the original suspension
        -- extends, never shortens, the minimum period.
        IF cutoff_instant <= active_cutoff_at THEN
          RETURN jsonb_build_object('kind', 'skipped');
        END IF;

        UPDATE public.rinovyx_merchant_service_suspensions
           SET statement_id = overdue_row.statement_id,
               cutoff_at = cutoff_instant,
               minimum_until = GREATEST(minimum_until, minimum_until_instant)
         WHERE suspension_id = active_suspension_id
           AND tenant_id = p_tenant_id
           AND lifted_at IS NULL;

        INSERT INTO public.security_audit_events
          (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
           resource_type, resource_id, reason_code, occurred_at)
        VALUES
          (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
           NULL, p_tenant_id, 'rinovyx.merchant_suspension_extended',
           active_suspension_id::text, NULL, clock_timestamp());

        RETURN jsonb_build_object('kind', 'extended');
      END IF;

      new_suspension_id := NULL;
      INSERT INTO public.rinovyx_merchant_service_suspensions
        (suspension_id, tenant_id, statement_id, suspended_at, cutoff_at, minimum_until)
      VALUES
        (gen_random_uuid(), p_tenant_id, overdue_row.statement_id,
         now_instant, cutoff_instant, minimum_until_instant)
      ON CONFLICT (tenant_id) WHERE lifted_at IS NULL DO NOTHING
      RETURNING suspension_id INTO new_suspension_id;

      IF new_suspension_id IS NULL THEN
        RETURN jsonb_build_object('kind', 'skipped');
      END IF;

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         NULL, p_tenant_id, 'rinovyx.merchant_suspension',
         new_suspension_id::text, NULL, clock_timestamp());

      RETURN jsonb_build_object('kind', 'suspended');
    END;
    $function$;

    ALTER FUNCTION public.list_rinovyx_suspension_tenant_ids()
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.process_rinovyx_due_suspension(text)
      OWNER TO infinyx_platform_finance_executor;

    REVOKE ALL ON FUNCTION public.list_rinovyx_suspension_tenant_ids() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.process_rinovyx_due_suspension(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.list_rinovyx_suspension_tenant_ids() TO infinyx_rinovyx_worker;
    GRANT EXECUTE ON FUNCTION public.process_rinovyx_due_suspension(text) TO infinyx_rinovyx_worker;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 040 is forward-only: removing automatic suspension enforcement could leave overdue merchants active. Use a separately reviewed forward corrective migration.'
  );
};
