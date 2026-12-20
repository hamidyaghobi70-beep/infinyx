exports.shorthands = undefined;

/**
 * Add the persistence boundary for the RINOVYX V1 deposit model.
 * Additive and forward-only: this does not switch the public storefront
 * from the existing direct-settlement intent flow.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_deposit_order_snapshots (
      snapshot_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      product_total_minor_units bigint NOT NULL,
      deposit_minor_units bigint NOT NULL,
      seller_remaining_minor_units bigint NOT NULL,
      commission_policy_version varchar(64) NOT NULL,
      calculation_version varchar(64) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_deposit_snapshot_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_snapshot_order_unique UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_deposit_snapshot_identity_unique UNIQUE (tenant_id, snapshot_id),
      CONSTRAINT rinovyx_deposit_snapshot_currency_check
        CHECK (currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3),
      CONSTRAINT rinovyx_deposit_snapshot_amounts_check
        CHECK (
          product_total_minor_units > 0
          AND deposit_minor_units > 0
          AND seller_remaining_minor_units > 0
          AND product_total_minor_units::numeric =
            deposit_minor_units::numeric + seller_remaining_minor_units::numeric
        ),
      CONSTRAINT rinovyx_deposit_snapshot_policy_check
        CHECK (commission_policy_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
      CONSTRAINT rinovyx_deposit_snapshot_calculation_check
        CHECK (calculation_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
    );

    CREATE TABLE public.rinovyx_deposit_order_item_snapshots (
      item_snapshot_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      order_item_id uuid NOT NULL REFERENCES public.order_items(order_item_id) ON DELETE RESTRICT,
      category_code varchar(64) NOT NULL,
      rate_bps integer NOT NULL,
      line_total_minor_units bigint NOT NULL,
      deposit_minor_units bigint NOT NULL,
      seller_remaining_minor_units bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_deposit_item_snapshot_header_fk
        FOREIGN KEY (tenant_id, snapshot_id)
        REFERENCES public.rinovyx_deposit_order_snapshots(tenant_id, snapshot_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_item_snapshot_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_item_snapshot_unique
        UNIQUE (tenant_id, order_id, order_item_id),
      CONSTRAINT rinovyx_deposit_item_snapshot_rate_check
        CHECK (rate_bps BETWEEN 1 AND 9999),
      CONSTRAINT rinovyx_deposit_item_snapshot_amounts_check
        CHECK (
          line_total_minor_units > 1
          AND deposit_minor_units > 0
          AND seller_remaining_minor_units > 0
          AND line_total_minor_units::numeric =
            deposit_minor_units::numeric + seller_remaining_minor_units::numeric
          AND deposit_minor_units::numeric =
            floor((line_total_minor_units::numeric * rate_bps::numeric + 5000) / 10000)
        )
    );

    CREATE FUNCTION public.validate_rinovyx_deposit_order_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_row record;
      item_count bigint;
      snapshot_item_count bigint;
      product_total numeric;
      deposit_total numeric;
      seller_remaining_total numeric;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Deposit snapshot tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT status, order_origin, currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;
      IF NOT FOUND OR order_row.status <> 'draft' OR order_row.order_origin <> 'storefront' THEN
        RAISE EXCEPTION 'Deposit snapshot requires a draft storefront order' USING ERRCODE = '23514';
      END IF;
      IF NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Deposit snapshot currency differs from order currency' USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (
        SELECT 1
          FROM public.rinovyx_store_commission_policy_acceptances accepted
         WHERE accepted.tenant_id = NEW.tenant_id
           AND accepted.policy_version = NEW.commission_policy_version
      ) THEN
        RAISE EXCEPTION 'Seller has not accepted the deposit snapshot policy version' USING ERRCODE = '23514';
      END IF;

      SELECT count(*), COALESCE(sum(line_total_minor_units::numeric), 0)
        INTO item_count, product_total
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(deposit_minor_units::numeric), 0),
             COALESCE(sum(seller_remaining_minor_units::numeric), 0)
        INTO snapshot_item_count, deposit_total, seller_remaining_total
        FROM public.rinovyx_deposit_order_item_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;

      IF item_count < 1 OR snapshot_item_count <> item_count
         OR product_total <> NEW.product_total_minor_units::numeric
         OR deposit_total <> NEW.deposit_minor_units::numeric
         OR seller_remaining_total <> NEW.seller_remaining_minor_units::numeric THEN
        RAISE EXCEPTION 'Deposit order snapshot does not reconcile to every order item' USING ERRCODE = '23514';
      END IF;

      IF EXISTS (
        SELECT 1
          FROM public.order_items oi
          LEFT JOIN public.rinovyx_deposit_order_item_snapshots di
            ON di.tenant_id = oi.tenant_id
           AND di.order_id = oi.order_id
           AND di.order_item_id = oi.order_item_id
           AND di.snapshot_id = NEW.snapshot_id
         WHERE oi.tenant_id = NEW.tenant_id
           AND oi.order_id = NEW.order_id
           AND (
             oi.commission_policy_version IS DISTINCT FROM NEW.commission_policy_version
             OR di.item_snapshot_id IS NULL
             OR oi.category_code IS DISTINCT FROM di.category_code
             OR oi.commission_rate_bps IS DISTINCT FROM di.rate_bps
             OR oi.line_total_minor_units IS DISTINCT FROM di.line_total_minor_units
           )
      ) THEN
        RAISE EXCEPTION 'Deposit item snapshot differs from the immutable order item rate or amount' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE CONSTRAINT TRIGGER rinovyx_deposit_snapshot_validate
      AFTER INSERT ON public.rinovyx_deposit_order_snapshots
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_deposit_order_snapshot();

    CREATE FUNCTION public.validate_rinovyx_deposit_item_snapshot_totals()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      header_row record;
      item_count bigint;
      snapshot_item_count bigint;
      product_total numeric;
      deposit_total numeric;
      seller_remaining_total numeric;
    BEGIN
      SELECT * INTO header_row
        FROM public.rinovyx_deposit_order_snapshots
       WHERE tenant_id = NEW.tenant_id AND snapshot_id = NEW.snapshot_id
         AND order_id = NEW.order_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Deposit item snapshot header is missing' USING ERRCODE = '23514';
      END IF;

      SELECT count(*), COALESCE(sum(line_total_minor_units::numeric), 0)
        INTO item_count, product_total
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(deposit_minor_units::numeric), 0),
             COALESCE(sum(seller_remaining_minor_units::numeric), 0)
        INTO snapshot_item_count, deposit_total, seller_remaining_total
        FROM public.rinovyx_deposit_order_item_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;

      IF item_count < 1 OR snapshot_item_count <> item_count
         OR product_total <> header_row.product_total_minor_units::numeric
         OR deposit_total <> header_row.deposit_minor_units::numeric
         OR seller_remaining_total <> header_row.seller_remaining_minor_units::numeric THEN
        RAISE EXCEPTION 'Deposit item snapshots do not reconcile to the immutable header' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE CONSTRAINT TRIGGER rinovyx_deposit_item_snapshot_totals_validate
      AFTER INSERT ON public.rinovyx_deposit_order_item_snapshots
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_deposit_item_snapshot_totals();

    CREATE FUNCTION public.reject_rinovyx_deposit_snapshot_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX deposit order snapshots are immutable' USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_deposit_order_snapshots_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_order_snapshots
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_snapshot_mutation();
    CREATE TRIGGER rinovyx_deposit_item_snapshots_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_order_item_snapshots
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_snapshot_mutation();

    CREATE TABLE public.rinovyx_deposit_payment_declarations (
      declaration_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      idempotency_key varchar(128) NOT NULL,
      amount_minor_units bigint NOT NULL,
      destination_account_ref varchar(64) NOT NULL,
      transfer_reference varchar(96) NOT NULL,
      declared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_deposit_declaration_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_declaration_snapshot_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.rinovyx_deposit_order_snapshots(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_declaration_idempotency_unique
        UNIQUE (tenant_id, order_id, idempotency_key),
      CONSTRAINT rinovyx_deposit_declaration_amount_check CHECK (amount_minor_units > 0),
      CONSTRAINT rinovyx_deposit_declaration_idempotency_check
        CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
      CONSTRAINT rinovyx_deposit_declaration_account_ref_check
        CHECK (destination_account_ref ~ '^[A-Za-z0-9._:-]{3,64}$'),
      CONSTRAINT rinovyx_deposit_declaration_transfer_ref_check
        CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,96}$')
    );

    CREATE FUNCTION public.validate_rinovyx_deposit_payment_declaration()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE expected_amount bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Deposit declaration tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT deposit_minor_units INTO expected_amount
        FROM public.rinovyx_deposit_order_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF NOT FOUND OR NEW.amount_minor_units <> expected_amount THEN
        RAISE EXCEPTION 'Declared transfer amount must exactly match the order deposit' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_deposit_payment_declaration_validate
      BEFORE INSERT ON public.rinovyx_deposit_payment_declarations
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_deposit_payment_declaration();
    CREATE TRIGGER rinovyx_deposit_payment_declarations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_payment_declarations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_snapshot_mutation();

    CREATE TABLE public.rinovyx_deposit_ledger_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      declaration_id uuid,
      event_type varchar(32) NOT NULL,
      idempotency_key varchar(128) NOT NULL,
      amount_minor_units bigint,
      bank_transaction_id varchar(128),
      bank_settled_at timestamptz,
      destination_account_ref varchar(64),
      transfer_reference varchar(96),
      refund_reference varchar(96),
      actor_type varchar(16) NOT NULL,
      actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
      occurred_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_deposit_ledger_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_ledger_declaration_fk
        FOREIGN KEY (declaration_id) REFERENCES public.rinovyx_deposit_payment_declarations(declaration_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_ledger_event_type_check
        CHECK (event_type IN (
          'payment_reported', 'deposit_verified', 'reconciliation_exception',
          'seller_accepted', 'seller_rejected', 'delivered',
          'refund_initiated', 'refund_completed', 'platform_share_recognized'
        )),
      CONSTRAINT rinovyx_deposit_ledger_idempotency_unique
        UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_deposit_ledger_amount_check
        CHECK (amount_minor_units IS NULL OR amount_minor_units > 0),
      CONSTRAINT rinovyx_deposit_ledger_actor_check
        CHECK (actor_type IN ('buyer', 'seller', 'bank', 'system', 'admin')),
      CONSTRAINT rinovyx_deposit_ledger_event_shape_check CHECK (
        (event_type IN ('payment_reported', 'deposit_verified', 'refund_initiated',
                        'refund_completed', 'platform_share_recognized')
          AND amount_minor_units IS NOT NULL)
        OR
        (event_type IN ('reconciliation_exception', 'seller_accepted', 'seller_rejected', 'delivered')
          AND amount_minor_units IS NULL)
      ),
      CONSTRAINT rinovyx_deposit_ledger_declaration_shape_check CHECK (
        (event_type IN ('payment_reported', 'deposit_verified', 'reconciliation_exception')
          AND declaration_id IS NOT NULL)
        OR
        (event_type NOT IN ('payment_reported', 'deposit_verified', 'reconciliation_exception')
          AND declaration_id IS NULL)
      ),
      CONSTRAINT rinovyx_deposit_ledger_refund_reference_check CHECK (
        (event_type IN ('refund_initiated', 'refund_completed')
          AND refund_reference IS NOT NULL AND refund_reference ~ '^[A-Za-z0-9._:-]{4,96}
      ON public.rinovyx_deposit_ledger_events (bank_transaction_id)
      WHERE bank_transaction_id IS NOT NULL;
    CREATE UNIQUE INDEX rinovyx_deposit_one_verified_payment_per_order
      ON public.rinovyx_deposit_ledger_events (tenant_id, order_id)
      WHERE event_type = 'deposit_verified';
    CREATE UNIQUE INDEX rinovyx_deposit_one_seller_decision_per_order
      ON public.rinovyx_deposit_ledger_events (tenant_id, order_id)
      WHERE event_type IN ('seller_accepted', 'seller_rejected');
    CREATE UNIQUE INDEX rinovyx_deposit_one_delivery_per_order
      ON public.rinovyx_deposit_ledger_events (tenant_id, order_id)
      WHERE event_type = 'delivered';
    CREATE UNIQUE INDEX rinovyx_deposit_one_share_recognition_per_order
      ON public.rinovyx_deposit_ledger_events (tenant_id, order_id)
      WHERE event_type = 'platform_share_recognized';
    CREATE UNIQUE INDEX rinovyx_deposit_one_report_event_per_declaration
      ON public.rinovyx_deposit_ledger_events (declaration_id)
      WHERE event_type = 'payment_reported';
    CREATE INDEX rinovyx_deposit_ledger_order_history_idx
      ON public.rinovyx_deposit_ledger_events (tenant_id, order_id, occurred_at, event_id);

    CREATE FUNCTION public.validate_rinovyx_deposit_ledger_event()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      expected_amount bigint;
      declaration_row record;
      verified_at timestamptz;
      seller_accepted_at timestamptz;
      delivered_at timestamptz;
      initiated_amount bigint;
      completed_amount bigint;
      matching_refund record;
      expected_share bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Deposit ledger tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      IF (NEW.event_type = 'payment_reported' AND NEW.actor_type <> 'buyer')
         OR (NEW.event_type = 'deposit_verified' AND NEW.actor_type NOT IN ('bank', 'admin', 'system'))
         OR (NEW.event_type IN ('seller_accepted', 'seller_rejected') AND NEW.actor_type <> 'seller')
         OR (NEW.event_type = 'delivered' AND NEW.actor_type NOT IN ('seller', 'buyer', 'system'))
         OR (NEW.event_type = 'reconciliation_exception' AND NEW.actor_type NOT IN ('bank', 'admin', 'system'))
         OR (NEW.event_type = 'refund_initiated' AND NEW.actor_type NOT IN ('buyer', 'admin', 'system'))
         OR (NEW.event_type = 'refund_completed' AND NEW.actor_type NOT IN ('bank', 'admin', 'system'))
         OR (NEW.event_type = 'platform_share_recognized' AND NEW.actor_type NOT IN ('admin', 'system')) THEN
        RAISE EXCEPTION 'Deposit ledger actor type is not permitted for this event' USING ERRCODE = '42501';
      END IF;
      SELECT deposit_minor_units INTO expected_amount
        FROM public.rinovyx_deposit_order_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Deposit ledger event requires an immutable order deposit snapshot' USING ERRCODE = '23514';
      END IF;

      IF NEW.event_type IN ('payment_reported', 'deposit_verified', 'reconciliation_exception') THEN
        SELECT amount_minor_units, destination_account_ref, transfer_reference
          INTO declaration_row
          FROM public.rinovyx_deposit_payment_declarations
         WHERE declaration_id = NEW.declaration_id
           AND tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Deposit ledger declaration does not belong to this order' USING ERRCODE = '23514';
        END IF;
        IF NEW.event_type IN ('payment_reported', 'deposit_verified')
           AND (NEW.amount_minor_units <> declaration_row.amount_minor_units
             OR NEW.destination_account_ref IS DISTINCT FROM declaration_row.destination_account_ref
             OR upper(regexp_replace(NEW.transfer_reference, '[[:space:]-]', '', 'g'))
                IS DISTINCT FROM upper(regexp_replace(declaration_row.transfer_reference, '[[:space:]-]', '', 'g'))) THEN
          RAISE EXCEPTION 'Deposit ledger declaration fields differ from the recorded transfer declaration' USING ERRCODE = '23514';
        END IF;
      END IF;

      IF NEW.event_type = 'payment_reported' THEN
        IF NEW.amount_minor_units <> expected_amount
           OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
                       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                         AND event_type = 'deposit_verified') THEN
          RAISE EXCEPTION 'Payment report is inconsistent with the deposit snapshot' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'deposit_verified' THEN
        IF NEW.amount_minor_units <> expected_amount
           OR NEW.bank_transaction_id IS NULL
           OR NEW.bank_settled_at IS NULL
           OR NEW.bank_settled_at > clock_timestamp() + interval '5 minutes'
           OR NEW.destination_account_ref IS DISTINCT FROM declaration_row.destination_account_ref
           OR upper(regexp_replace(NEW.transfer_reference, '[[:space:]-]', '', 'g'))
              IS DISTINCT FROM upper(regexp_replace(declaration_row.transfer_reference, '[[:space:]-]', '', 'g'))
           OR NOT EXISTS (
             SELECT 1 FROM public.rinovyx_deposit_ledger_events
              WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                AND declaration_id = NEW.declaration_id AND event_type = 'payment_reported'
           ) THEN
          RAISE EXCEPTION 'Bank-observed transfer does not reconcile to the buyer declaration' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'seller_accepted' THEN
        SELECT occurred_at INTO verified_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'deposit_verified';
        IF NOT FOUND OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'seller_rejected'
        ) THEN
          RAISE EXCEPTION 'Seller acceptance requires a verified deposit and an open order' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'seller_rejected' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'deposit_verified'
        ) OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type IN ('seller_accepted', 'seller_rejected')
        ) THEN
          RAISE EXCEPTION 'Seller rejection requires a verified, not-yet-accepted order' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'delivered' THEN
        SELECT occurred_at INTO seller_accepted_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'seller_accepted';
        IF NOT FOUND OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'delivered'
        ) OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'seller_rejected'
        ) OR (
          SELECT COALESCE(sum(amount_minor_units), 0)
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_completed'
        ) >= expected_amount OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events initiated
           WHERE initiated.tenant_id = NEW.tenant_id
             AND initiated.order_id = NEW.order_id
             AND initiated.event_type = 'refund_initiated'
             AND NOT EXISTS (
               SELECT 1 FROM public.rinovyx_deposit_ledger_events completed
                WHERE completed.tenant_id = initiated.tenant_id
                  AND completed.order_id = initiated.order_id
                  AND completed.event_type = 'refund_completed'
                  AND completed.refund_reference = initiated.refund_reference
             )
        ) THEN
          RAISE EXCEPTION 'Delivery requires an active seller-accepted order with a refundable deposit balance' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'refund_initiated' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'deposit_verified'
        ) OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_initiated'
             AND refund_reference = NEW.refund_reference
        ) THEN
          RAISE EXCEPTION 'Refund requires a verified deposit and a new refund reference' USING ERRCODE = '23514';
        END IF;
        SELECT COALESCE(sum(amount_minor_units), 0) INTO initiated_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_initiated';
        SELECT COALESCE(sum(amount_minor_units), 0) INTO completed_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_completed';
        IF NEW.amount_minor_units::numeric >
           expected_amount::numeric - initiated_amount::numeric THEN
          RAISE EXCEPTION 'Refund amount exceeds the remaining deposit balance' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'refund_completed' THEN
        SELECT amount_minor_units INTO initiated_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_initiated'
           AND refund_reference = NEW.refund_reference;
        IF NOT FOUND OR initiated_amount <> NEW.amount_minor_units
           OR EXISTS (
             SELECT 1 FROM public.rinovyx_deposit_ledger_events
              WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                AND event_type = 'refund_completed'
                AND refund_reference = NEW.refund_reference
           ) THEN
          RAISE EXCEPTION 'Refund completion must match one pending refund exactly' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'platform_share_recognized' THEN
        SELECT occurred_at INTO delivered_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'delivered';
        IF NOT FOUND OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'platform_share_recognized'
        ) OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_initiated'
             AND NOT EXISTS (
               SELECT 1 FROM public.rinovyx_deposit_ledger_events completed
                WHERE completed.tenant_id = NEW.tenant_id
                  AND completed.order_id = NEW.order_id
                  AND completed.event_type = 'refund_completed'
                  AND completed.refund_reference = rinovyx_deposit_ledger_events.refund_reference
             )
        ) THEN
          RAISE EXCEPTION 'Platform share recognition requires delivery and no pending refund' USING ERRCODE = '23514';
        END IF;
        SELECT COALESCE(sum(amount_minor_units), 0) INTO completed_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_completed';
        expected_share := expected_amount - completed_amount;
        IF expected_share < 1 OR NEW.amount_minor_units <> expected_share THEN
          RAISE EXCEPTION 'Platform share must equal the delivered deposit less completed refunds' USING ERRCODE = '23514';
        END IF;
      END IF;

      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_deposit_ledger_event_validate
      BEFORE INSERT ON public.rinovyx_deposit_ledger_events
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_deposit_ledger_event();

    CREATE FUNCTION public.reject_rinovyx_deposit_ledger_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX deposit ledger events are append-only' USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_deposit_ledger_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_ledger_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_ledger_event_mutation();

    ALTER TABLE public.rinovyx_deposit_order_snapshots ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_order_snapshots FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_order_snapshots_tenant_scope
      ON public.rinovyx_deposit_order_snapshots
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_deposit_order_item_snapshots ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_order_item_snapshots FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_item_snapshots_tenant_scope
      ON public.rinovyx_deposit_order_item_snapshots
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_deposit_payment_declarations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_payment_declarations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_declarations_tenant_scope
      ON public.rinovyx_deposit_payment_declarations
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_deposit_ledger_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_ledger_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_ledger_events_tenant_scope
      ON public.rinovyx_deposit_ledger_events
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_deposit_order_snapshots FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_deposit_order_item_snapshots FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_deposit_payment_declarations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_deposit_ledger_events FROM PUBLIC;

    GRANT SELECT, INSERT ON public.rinovyx_deposit_order_snapshots TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_deposit_order_item_snapshots TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_deposit_payment_declarations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_deposit_ledger_events TO infinyx_app;

    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_order_snapshots FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_order_item_snapshots FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_payment_declarations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_ledger_events FROM infinyx_app;

    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_order_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_snapshot_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_item_snapshot_totals() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_payment_declaration() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_ledger_event() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_ledger_event_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 108 is forward-only to preserve deposit and refund financial evidence.');
};
)
        OR
        (event_type NOT IN ('refund_initiated', 'refund_completed') AND refund_reference IS NULL)
      ),
      CONSTRAINT rinovyx_deposit_ledger_bank_evidence_shape_check CHECK (
        (event_type = 'deposit_verified'
          AND bank_transaction_id IS NOT NULL
          AND bank_settled_at IS NOT NULL
          AND destination_account_ref IS NOT NULL
          AND transfer_reference IS NOT NULL)
        OR
        (event_type <> 'deposit_verified'
          AND bank_transaction_id IS NULL
          AND bank_settled_at IS NULL)
      ),
      CONSTRAINT rinovyx_deposit_ledger_transfer_fields_shape_check CHECK (
        (event_type IN ('payment_reported', 'deposit_verified')
          AND destination_account_ref IS NOT NULL
          AND transfer_reference IS NOT NULL)
        OR
        (event_type NOT IN ('payment_reported', 'deposit_verified')
          AND destination_account_ref IS NULL
          AND transfer_reference IS NULL)
      )
    );

    CREATE UNIQUE INDEX rinovyx_deposit_bank_transaction_unique
      ON public.rinovyx_deposit_ledger_events (bank_transaction_id)
      WHERE bank_transaction_id IS NOT NULL;
    CREATE INDEX rinovyx_deposit_ledger_order_history_idx
      ON public.rinovyx_deposit_ledger_events (tenant_id, order_id, occurred_at, event_id);

    CREATE FUNCTION public.validate_rinovyx_deposit_ledger_event()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      expected_amount bigint;
      declaration_row record;
      verified_at timestamptz;
      seller_accepted_at timestamptz;
      delivered_at timestamptz;
      initiated_amount bigint;
      completed_amount bigint;
      matching_refund record;
      expected_share bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Deposit ledger tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT deposit_minor_units INTO expected_amount
        FROM public.rinovyx_deposit_order_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Deposit ledger event requires an immutable order deposit snapshot' USING ERRCODE = '23514';
      END IF;

      IF NEW.event_type IN ('payment_reported', 'deposit_verified', 'reconciliation_exception') THEN
        SELECT amount_minor_units, destination_account_ref, transfer_reference
          INTO declaration_row
          FROM public.rinovyx_deposit_payment_declarations
         WHERE declaration_id = NEW.declaration_id
           AND tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Deposit ledger declaration does not belong to this order' USING ERRCODE = '23514';
        END IF;
        IF NEW.event_type IN ('payment_reported', 'deposit_verified')
           AND NEW.amount_minor_units <> declaration_row.amount_minor_units THEN
          RAISE EXCEPTION 'Deposit ledger amount differs from declared amount' USING ERRCODE = '23514';
        END IF;
      END IF;

      IF NEW.event_type = 'payment_reported' THEN
        IF NEW.amount_minor_units <> expected_amount
           OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
                       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                         AND event_type = 'deposit_verified') THEN
          RAISE EXCEPTION 'Payment report is inconsistent with the deposit snapshot' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'deposit_verified' THEN
        IF NEW.amount_minor_units <> expected_amount
           OR NEW.bank_transaction_id IS NULL
           OR NEW.destination_account_ref IS DISTINCT FROM declaration_row.destination_account_ref
           OR upper(regexp_replace(NEW.transfer_reference, '[[:space:]-]', '', 'g'))
              IS DISTINCT FROM upper(regexp_replace(declaration_row.transfer_reference, '[[:space:]-]', '', 'g'))
           OR NOT EXISTS (
             SELECT 1 FROM public.rinovyx_deposit_ledger_events
              WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                AND declaration_id = NEW.declaration_id AND event_type = 'payment_reported'
           ) THEN
          RAISE EXCEPTION 'Bank-observed transfer does not reconcile to the buyer declaration' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'seller_accepted' THEN
        SELECT occurred_at INTO verified_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'deposit_verified';
        IF NOT FOUND OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'seller_rejected'
        ) THEN
          RAISE EXCEPTION 'Seller acceptance requires a verified deposit and an open order' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'seller_rejected' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'deposit_verified'
        ) OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type IN ('seller_accepted', 'seller_rejected')
        ) THEN
          RAISE EXCEPTION 'Seller rejection requires a verified, not-yet-accepted order' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'delivered' THEN
        SELECT occurred_at INTO seller_accepted_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'seller_accepted';
        IF NOT FOUND OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'delivered'
        ) THEN
          RAISE EXCEPTION 'Delivery requires seller acceptance and may be recorded only once' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'refund_initiated' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'deposit_verified'
        ) OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_initiated'
             AND refund_reference = NEW.refund_reference
        ) THEN
          RAISE EXCEPTION 'Refund requires a verified deposit and a new refund reference' USING ERRCODE = '23514';
        END IF;
        SELECT COALESCE(sum(amount_minor_units), 0) INTO initiated_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_initiated';
        SELECT COALESCE(sum(amount_minor_units), 0) INTO completed_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_completed';
        IF NEW.amount_minor_units::numeric >
           expected_amount::numeric - initiated_amount::numeric THEN
          RAISE EXCEPTION 'Refund amount exceeds the remaining deposit balance' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'refund_completed' THEN
        SELECT amount_minor_units INTO initiated_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_initiated'
           AND refund_reference = NEW.refund_reference;
        IF NOT FOUND OR initiated_amount <> NEW.amount_minor_units
           OR EXISTS (
             SELECT 1 FROM public.rinovyx_deposit_ledger_events
              WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                AND event_type = 'refund_completed'
                AND refund_reference = NEW.refund_reference
           ) THEN
          RAISE EXCEPTION 'Refund completion must match one pending refund exactly' USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.event_type = 'platform_share_recognized' THEN
        SELECT occurred_at INTO delivered_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'delivered';
        IF NOT FOUND OR EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'platform_share_recognized'
        ) THEN
          RAISE EXCEPTION 'Platform share recognition requires delivery and is single-use' USING ERRCODE = '23514';
        END IF;
        SELECT COALESCE(sum(amount_minor_units), 0) INTO completed_amount
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_completed';
        expected_share := expected_amount - completed_amount;
        IF expected_share < 1 OR NEW.amount_minor_units <> expected_share THEN
          RAISE EXCEPTION 'Platform share must equal the delivered deposit less completed refunds' USING ERRCODE = '23514';
        END IF;
      END IF;

      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_deposit_ledger_event_validate
      BEFORE INSERT ON public.rinovyx_deposit_ledger_events
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_deposit_ledger_event();

    CREATE FUNCTION public.reject_rinovyx_deposit_ledger_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX deposit ledger events are append-only' USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_deposit_ledger_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_ledger_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_ledger_event_mutation();

    ALTER TABLE public.rinovyx_deposit_order_snapshots ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_order_snapshots FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_order_snapshots_tenant_scope
      ON public.rinovyx_deposit_order_snapshots
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_deposit_order_item_snapshots ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_order_item_snapshots FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_item_snapshots_tenant_scope
      ON public.rinovyx_deposit_order_item_snapshots
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_deposit_payment_declarations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_payment_declarations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_declarations_tenant_scope
      ON public.rinovyx_deposit_payment_declarations
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_deposit_ledger_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_deposit_ledger_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_deposit_ledger_events_tenant_scope
      ON public.rinovyx_deposit_ledger_events
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_deposit_order_snapshots FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_deposit_order_item_snapshots FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_deposit_payment_declarations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_deposit_ledger_events FROM PUBLIC;

    GRANT SELECT, INSERT ON public.rinovyx_deposit_order_snapshots TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_deposit_order_item_snapshots TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_deposit_payment_declarations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_deposit_ledger_events TO infinyx_app;

    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_order_snapshots FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_order_item_snapshots FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_payment_declarations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_deposit_ledger_events FROM infinyx_app;

    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_order_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_snapshot_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_payment_declaration() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_ledger_event() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_ledger_event_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 108 is forward-only to preserve deposit and refund financial evidence.');
};
