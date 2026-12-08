exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    -- The finance executor can perform only the narrow, database-owned close
    -- transition. The app role receives EXECUTE on the two functions only.
    GRANT SELECT ON public.rinovyx_commission_assessments,
      public.rinovyx_commission_adjustments,
      public.rinovyx_daily_settlement_adjustment_allocations
      TO infinyx_platform_finance_executor;
    -- PostgreSQL requires UPDATE privilege on a selected column for SELECT
    -- FOR UPDATE. The function uses this only to lock posted credits; it never
    -- mutates adjustment rows.
    GRANT UPDATE (adjustment_id)
      ON public.rinovyx_commission_adjustments
      TO infinyx_platform_finance_executor;
    GRANT SELECT, INSERT ON public.rinovyx_daily_settlement_statements,
      public.rinovyx_daily_settlement_items,
      public.rinovyx_daily_settlement_adjustment_allocations
      TO infinyx_platform_finance_executor;
    GRANT UPDATE (gross_commission_minor_units, adjustment_minor_units,
      amount_due_minor_units, state, closed_at, updated_at)
      ON public.rinovyx_daily_settlement_statements
      TO infinyx_platform_finance_executor;
    GRANT INSERT (event_id, event_type, outcome, correlation_id, actor_user_id,
      tenant_id, resource_type, resource_id, reason_code, occurred_at)
      ON public.security_audit_events TO infinyx_platform_finance_executor;

    CREATE FUNCTION public.list_rinovyx_due_settlement_jobs()
    RETURNS TABLE(tenant_id text, settlement_date date)
    LANGUAGE sql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
      SELECT DISTINCT assessment.tenant_id, assessment.settlement_date
        FROM public.rinovyx_commission_assessments assessment
       WHERE assessment.state = 'payable'
         AND assessment.settlement_date <
             (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_daily_settlement_statements statement
            WHERE statement.tenant_id = assessment.tenant_id
              AND statement.settlement_date = assessment.settlement_date
              AND statement.currency_code = assessment.currency_code
              AND statement.state <> 'open'
         )
       ORDER BY assessment.tenant_id, assessment.settlement_date
    $function$;

    CREATE FUNCTION public.process_rinovyx_due_settlement(
      p_tenant_id text, p_settlement_date date
    )
    RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      currency_group record;
      statement_row record;
      credit_row record;
      gross_amount bigint;
      remaining_amount bigint;
      applied_credit bigint;
      available_credit bigint;
      allocation_amount bigint;
      inserted_allocation bigint;
      closed_count integer := 0;
    BEGIN
      IF p_tenant_id IS NULL OR char_length(p_tenant_id) NOT BETWEEN 1 AND 256
         OR p_tenant_id ~ '[[:cntrl:]]' OR p_settlement_date IS NULL THEN
        RAISE EXCEPTION 'Invalid settlement job input' USING ERRCODE = '22023';
      END IF;
      IF p_settlement_date >=
         (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date THEN
        RETURN jsonb_build_object('kind', 'not_due', 'closed_count', 0);
      END IF;

      -- Keep the same lock order as manual close, commercial guards and
      -- suspension: tenant service lock first, then tenant/date settlement lock.
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('rinovyx-service:' || p_tenant_id, 0)
      );
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'rinovyx-settlement:' || p_tenant_id || ':' || p_settlement_date::text, 0
        )
      );

      FOR currency_group IN
        SELECT assessment.currency_code,
               assessment.currency_minor_unit_exponent,
               SUM(assessment.commission_minor_units)::numeric AS gross_minor_units
          FROM public.rinovyx_commission_assessments assessment
         WHERE assessment.tenant_id = p_tenant_id
           AND assessment.settlement_date = p_settlement_date
           AND assessment.state = 'payable'
         GROUP BY assessment.currency_code, assessment.currency_minor_unit_exponent
         ORDER BY assessment.currency_code
      LOOP
        IF currency_group.gross_minor_units > 9223372036854775807::numeric THEN
          RAISE EXCEPTION 'Daily commission exceeds supported ledger amount';
        END IF;
        gross_amount := currency_group.gross_minor_units::bigint;

        INSERT INTO public.rinovyx_daily_settlement_statements
          (statement_id, tenant_id, settlement_date, currency_code,
           currency_minor_unit_exponent, gross_commission_minor_units,
           adjustment_minor_units, amount_due_minor_units, state, closed_at)
        VALUES
          (gen_random_uuid(), p_tenant_id, p_settlement_date,
           currency_group.currency_code, currency_group.currency_minor_unit_exponent,
           gross_amount, 0, gross_amount, 'open', NULL)
        ON CONFLICT (tenant_id, settlement_date, currency_code) DO NOTHING;

        SELECT statement_id, state
          INTO statement_row
          FROM public.rinovyx_daily_settlement_statements
         WHERE tenant_id = p_tenant_id
           AND settlement_date = p_settlement_date
           AND currency_code = currency_group.currency_code
         FOR UPDATE;
        IF NOT FOUND OR statement_row.state <> 'open' THEN
          CONTINUE;
        END IF;

        INSERT INTO public.rinovyx_daily_settlement_items
          (tenant_id, statement_id, assessment_id, amount_minor_units)
        SELECT assessment.tenant_id, statement_row.statement_id,
               assessment.assessment_id, assessment.commission_minor_units
          FROM public.rinovyx_commission_assessments assessment
         WHERE assessment.tenant_id = p_tenant_id
           AND assessment.settlement_date = p_settlement_date
           AND assessment.currency_code = currency_group.currency_code
           AND assessment.state = 'payable'
        ON CONFLICT (tenant_id, assessment_id) DO NOTHING;

        -- Apply posted credits FIFO. Allocation rows are immutable and each
        -- credit is row-locked so parallel close attempts cannot double-spend.
        remaining_amount := gross_amount;
        applied_credit := 0;
        FOR credit_row IN
          SELECT adjustment.adjustment_id,
                 (adjustment.amount_minor_units - COALESCE((
                   SELECT SUM(allocation.amount_minor_units)
                     FROM public.rinovyx_daily_settlement_adjustment_allocations allocation
                    WHERE allocation.tenant_id = adjustment.tenant_id
                      AND allocation.adjustment_id = adjustment.adjustment_id
                 ), 0))::bigint AS remaining_minor_units
            FROM public.rinovyx_commission_adjustments adjustment
           WHERE adjustment.tenant_id = p_tenant_id
             AND adjustment.currency_code = currency_group.currency_code
             AND adjustment.state = 'posted'
             AND adjustment.amount_minor_units > COALESCE((
               SELECT SUM(allocation.amount_minor_units)
                 FROM public.rinovyx_daily_settlement_adjustment_allocations allocation
                WHERE allocation.tenant_id = adjustment.tenant_id
                  AND allocation.adjustment_id = adjustment.adjustment_id
             ), 0)
           ORDER BY adjustment.posted_at, adjustment.adjustment_id
           FOR UPDATE OF adjustment
        LOOP
          EXIT WHEN remaining_amount <= 0;
          available_credit := credit_row.remaining_minor_units;
          allocation_amount := LEAST(available_credit, remaining_amount);
          IF allocation_amount <= 0 THEN CONTINUE; END IF;
          inserted_allocation := NULL;
          INSERT INTO public.rinovyx_daily_settlement_adjustment_allocations
            (tenant_id, statement_id, adjustment_id, amount_minor_units)
          VALUES
            (p_tenant_id, statement_row.statement_id,
             credit_row.adjustment_id, allocation_amount)
          ON CONFLICT (tenant_id, statement_id, adjustment_id) DO NOTHING
          RETURNING amount_minor_units INTO inserted_allocation;
          IF inserted_allocation IS NOT NULL THEN
            applied_credit := applied_credit + inserted_allocation;
            remaining_amount := remaining_amount - inserted_allocation;
          END IF;
        END LOOP;

        UPDATE public.rinovyx_daily_settlement_statements
           SET gross_commission_minor_units = gross_amount,
               adjustment_minor_units = -applied_credit,
               amount_due_minor_units = gross_amount - applied_credit,
               state = 'closed',
               closed_at = COALESCE(closed_at, clock_timestamp()),
               updated_at = clock_timestamp()
         WHERE tenant_id = p_tenant_id
           AND statement_id = statement_row.statement_id
           AND state = 'open';
        IF FOUND THEN closed_count := closed_count + 1; END IF;
      END LOOP;

      IF closed_count > 0 THEN
        INSERT INTO public.security_audit_events
          (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
           resource_type, resource_id, reason_code, occurred_at)
        VALUES
          (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
           NULL, p_tenant_id, 'rinovyx.daily_settlement',
           p_settlement_date::text, NULL, clock_timestamp());
      END IF;
      RETURN jsonb_build_object(
        'kind', CASE WHEN closed_count > 0 THEN 'closed' ELSE 'skipped' END,
        'closed_count', closed_count
      );
    END;
    $function$;


    -- Never suspend a merchant while any older payable assessment still lacks
    -- a closed statement. A failed close job must block, not bypass, closure.
    CREATE OR REPLACE FUNCTION public.list_rinovyx_suspension_tenant_ids()
    RETURNS TABLE(tenant_id text)
    LANGUAGE sql SECURITY DEFINER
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
           SELECT 1 FROM public.rinovyx_daily_settlement_statements open_statement
            WHERE open_statement.tenant_id = statement.tenant_id
              AND open_statement.state = 'open'
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_daily_settlement_statements disputed_statement
            WHERE disputed_statement.tenant_id = statement.tenant_id
              AND disputed_statement.state = 'disputed'
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_commission_assessments assessment
            WHERE assessment.tenant_id = statement.tenant_id
              AND assessment.state = 'payable'
              AND assessment.settlement_date <
                  (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date
              AND NOT EXISTS (
                SELECT 1
                  FROM public.rinovyx_daily_settlement_statements unclosed
                 WHERE unclosed.tenant_id = assessment.tenant_id
                   AND unclosed.settlement_date = assessment.settlement_date
                   AND unclosed.currency_code = assessment.currency_code
                   AND unclosed.state IN ('closed', 'overdue', 'settled')
              )
         )
       ORDER BY statement.tenant_id
    $function$;
    ALTER FUNCTION public.list_rinovyx_suspension_tenant_ids()
      OWNER TO infinyx_platform_finance_executor;

    ALTER FUNCTION public.list_rinovyx_due_settlement_jobs()
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.process_rinovyx_due_settlement(text, date)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.list_rinovyx_due_settlement_jobs() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.process_rinovyx_due_settlement(text, date) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.list_rinovyx_due_settlement_jobs() TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.process_rinovyx_due_settlement(text, date) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 041 is forward-only: reverting automatic settlement closure could leave daily financial statements unclosed. Use a separately reviewed forward corrective migration.'
  );
};
