exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- The worker runs with the ordinary application connection, but all
    -- cross-tenant processing is confined to this narrowly scoped,
    -- SECURITY DEFINER function owned by the existing RINOVYX finance
    -- executor. No database role credentials are added to the application.
    GRANT SELECT ON public.rinovyx_merchant_service_suspensions
      TO infinyx_platform_finance_executor;
    GRANT INSERT ON public.rinovyx_merchant_service_suspensions
      TO infinyx_platform_finance_executor;

    CREATE FUNCTION public.process_rinovyx_due_suspensions()
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      tenant_row record;
      overdue_row record;
      active_suspension_id uuid;
      new_suspension_id uuid;
      cutoff_instant timestamptz;
      minimum_until_instant timestamptz;
      checked_count integer := 0;
      suspended_count integer := 0;
      skipped_count integer := 0;
      failed_count integer := 0;
    BEGIN
      FOR tenant_row IN
        SELECT DISTINCT statement.tenant_id
          FROM public.rinovyx_daily_settlement_statements statement
         ORDER BY statement.tenant_id
      LOOP
        checked_count := checked_count + 1;
        BEGIN
          -- Share the exact tenant lock used by commercial guards and the
          -- manual suspension/reactivation commands.
          PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtextextended('rinovyx-service:' || tenant_row.tenant_id, 0)
          );

          SELECT suspension.suspension_id
            INTO active_suspension_id
            FROM public.rinovyx_merchant_service_suspensions suspension
           WHERE suspension.tenant_id = tenant_row.tenant_id
             AND suspension.lifted_at IS NULL
           LIMIT 1
           FOR UPDATE;

          IF FOUND THEN
            skipped_count := skipped_count + 1;
            CONTINUE;
          END IF;

          -- Never infer non-payment while a daily statement is still open or
          -- while a whole-statement dispute requires human review.
          IF EXISTS (
            SELECT 1
              FROM public.rinovyx_daily_settlement_statements statement
             WHERE statement.tenant_id = tenant_row.tenant_id
               AND statement.state = 'open'
          ) OR EXISTS (
            SELECT 1
              FROM public.rinovyx_daily_settlement_statements statement
             WHERE statement.tenant_id = tenant_row.tenant_id
               AND statement.state = 'disputed'
               AND statement.amount_due_minor_units > statement.disputed_amount_minor_units
          ) THEN
            skipped_count := skipped_count + 1;
            CONTINUE;
          END IF;

          -- A submitted payment is not proof of receipt. Only independently
          -- verified bank payments reduce the payable balance.
          SELECT statement.statement_id, statement.settlement_date, statement.currency_code
            INTO overdue_row
            FROM public.rinovyx_daily_settlement_statements statement
           WHERE statement.tenant_id = tenant_row.tenant_id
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
            skipped_count := skipped_count + 1;
            CONTINUE;
          END IF;

          -- Finance verification takes this settlement lock. Waiting for it
          -- and re-reading below prevents a concurrent verified payment from
          -- being mistaken for an unpaid balance.
          PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtextextended(
              'rinovyx-settlement:' || tenant_row.tenant_id || ':' || overdue_row.settlement_date::text,
              0
            )
          );

          SELECT statement.statement_id, statement.settlement_date, statement.currency_code
            INTO overdue_row
            FROM public.rinovyx_daily_settlement_statements statement
           WHERE statement.tenant_id = tenant_row.tenant_id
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
            skipped_count := skipped_count + 1;
            CONTINUE;
          END IF;

          cutoff_instant :=
            ((overdue_row.settlement_date + 1)::timestamp AT TIME ZONE 'Asia/Tehran');
          IF clock_timestamp() < cutoff_instant THEN
            skipped_count := skipped_count + 1;
            CONTINUE;
          END IF;

          minimum_until_instant := cutoff_instant + interval '24 hours';
          new_suspension_id := NULL;
          INSERT INTO public.rinovyx_merchant_service_suspensions
            (suspension_id, tenant_id, statement_id, suspended_at, cutoff_at, minimum_until)
          VALUES
            (gen_random_uuid(), tenant_row.tenant_id, overdue_row.statement_id,
             clock_timestamp(), cutoff_instant, minimum_until_instant)
          ON CONFLICT (tenant_id) WHERE lifted_at IS NULL DO NOTHING
          RETURNING suspension_id INTO new_suspension_id;

          IF new_suspension_id IS NULL THEN
            skipped_count := skipped_count + 1;
            CONTINUE;
          END IF;

          INSERT INTO public.security_audit_events
            (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
             resource_type, resource_id, reason_code, occurred_at)
          VALUES
            (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
             NULL, tenant_row.tenant_id, 'rinovyx.merchant_suspension',
             new_suspension_id::text, NULL, clock_timestamp());

          suspended_count := suspended_count + 1;
        EXCEPTION WHEN OTHERS THEN
          -- Roll back only this tenant's work; later tenants are still checked.
          -- The failed tenant is retried by the next scheduled sweep.
          failed_count := failed_count + 1;
        END;
      END LOOP;

      RETURN jsonb_build_object(
        'checked_count', checked_count,
        'suspended_count', suspended_count,
        'skipped_count', skipped_count,
        'failed_count', failed_count,
        'checked_at', clock_timestamp()
      );
    END;
    $function$;

    ALTER FUNCTION public.process_rinovyx_due_suspensions()
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.process_rinovyx_due_suspensions() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.process_rinovyx_due_suspensions() TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 040 is forward-only: removing the automated suspension function could leave overdue merchants active. Use a separately reviewed forward corrective migration.'
  );
};
