exports.shorthands = undefined;

/**
 * Adds atomic capture for the RINOVYX buyer fee checkout split.
 * Wallet credit is redeemed only against the fee; the manually verified cash
 * remainder is posted to a separate platform-global cash-clearing journal.
 * This migration does not enable HTTP mutations or connect to a bank/PSP.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_fee_checkouts') IS NULL
     OR to_regclass('public.rinovyx_buyer_fee_checkout_events') IS NULL
     OR to_regclass('public.rinovyx_buyer_fee_cash_declarations') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_reservations') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_reservation_events') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallets') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR to_regclass('public.rinovyx_buyer_order_account_links') IS NULL
     OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
     OR to_regclass('public.rinovyx_platform_wallet_accounts') IS NULL
     OR to_regclass('public.rinovyx_platform_wallet_journal_batches') IS NULL
     OR to_regclass('public.rinovyx_platform_wallet_journal_lines') IS NULL
     OR to_regprocedure('public.rinovyx_post_platform_wallet_journal(uuid,text,text,text,bigint,text)') IS NULL
     OR to_regprocedure('public.rinovyx_release_expired_buyer_wallet_reservations(integer)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_fee_checkout_executor')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_wallet_executor')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app') THEN
    RAISE EXCEPTION 'RINOVYX fee checkout capture prerequisites are missing';
  END IF;
  IF to_regclass('public.rinovyx_platform_fee_cash_journal_batches') IS NOT NULL
     OR to_regclass('public.rinovyx_platform_fee_cash_journal_lines') IS NOT NULL
     OR to_regprocedure('public.rinovyx_capture_buyer_fee_checkout(uuid)') IS NOT NULL
     OR to_regprocedure('public.rinovyx_post_platform_fee_cash_journal(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'RINOVYX fee checkout capture objects already exist';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_platform_wallet_accounts
     WHERE account_code='PLATFORM_FEE_CASH_CLEARING'
  ) THEN
    RAISE EXCEPTION 'RINOVYX cash-clearing account already exists; refusing unknown account state';
  END IF;
END;
$preflight$;

ALTER TABLE public.rinovyx_platform_wallet_accounts
  DROP CONSTRAINT rinovyx_platform_wallet_accounts_account_type_check;
ALTER TABLE public.rinovyx_platform_wallet_accounts
  ADD CONSTRAINT rinovyx_platform_wallet_accounts_account_type_check
  CHECK (account_type IN ('asset','liability','expense','revenue','contra_revenue'));

INSERT INTO public.rinovyx_platform_wallet_accounts(
  account_code,account_name,account_type,normal_balance,currency_code
) VALUES (
  'PLATFORM_FEE_CASH_CLEARING','RINOVYX manually verified platform-fee cash clearing',
  'asset','debit','IRR'
);

CREATE TABLE public.rinovyx_platform_fee_cash_journal_batches (
  batch_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_event_id uuid NOT NULL UNIQUE
    REFERENCES public.rinovyx_buyer_fee_checkout_events(event_id) ON DELETE RESTRICT,
  checkout_id uuid NOT NULL UNIQUE,
  tenant_id text NOT NULL,
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL,
  amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
  currency_code varchar(3) NOT NULL CHECK (currency_code='IRR'),
  policy_version varchar(64) NOT NULL
    CHECK (policy_version='buyer-fee-checkout-v1'),
  source_reference varchar(160) NOT NULL
    CHECK (length(btrim(source_reference)) BETWEEN 1 AND 160),
  idempotency_key varchar(128) NOT NULL UNIQUE
    CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (checkout_id,tenant_id,order_id,buyer_user_id)
    REFERENCES public.rinovyx_buyer_fee_checkouts
      (checkout_id,tenant_id,order_id,buyer_user_id) ON DELETE RESTRICT
);

CREATE TABLE public.rinovyx_platform_fee_cash_journal_lines (
  line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.rinovyx_platform_fee_cash_journal_batches(batch_id) ON DELETE RESTRICT,
  account_code varchar(40) NOT NULL
    REFERENCES public.rinovyx_platform_wallet_accounts(account_code) ON DELETE RESTRICT,
  side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
  amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
  currency_code varchar(3) NOT NULL CHECK (currency_code='IRR'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rinovyx_platform_fee_cash_journal_account_side
    CHECK (
      (account_code='PLATFORM_FEE_CASH_CLEARING' AND side='debit')
      OR (account_code='PLATFORM_FEE_REVENUE' AND side='credit')
    )
);

CREATE INDEX rinovyx_platform_fee_cash_journal_lines_batch_idx
  ON public.rinovyx_platform_fee_cash_journal_lines(batch_id,side);

ALTER TABLE public.rinovyx_platform_fee_cash_journal_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_platform_fee_cash_journal_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_platform_fee_cash_journal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_platform_fee_cash_journal_lines FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.rinovyx_platform_fee_cash_journal_batches,
  public.rinovyx_platform_fee_cash_journal_lines
  FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor;

GRANT SELECT,INSERT ON public.rinovyx_platform_fee_cash_journal_batches,
  public.rinovyx_platform_fee_cash_journal_lines
  TO infinyx_rinovyx_fee_checkout_executor;

-- Withhold all declaration/review mutations and the platform queue from the
-- application role until the complete capture/refund/seller-confirmation slice
-- is reviewed and explicitly enabled in a later migration.
GRANT infinyx_rinovyx_fee_checkout_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text)
  FROM infinyx_app;
REVOKE ALL ON FUNCTION public.platform_list_buyer_fee_cash_declarations(integer)
  FROM infinyx_app;
REVOKE ALL ON FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text)
  FROM infinyx_app;
RESET ROLE;

GRANT INSERT ON public.rinovyx_buyer_wallet_ledger_entries
  TO infinyx_rinovyx_fee_checkout_executor;
GRANT SELECT (source_type,source_reference,idempotency_key)
  ON public.rinovyx_buyer_wallet_ledger_entries
  TO infinyx_rinovyx_fee_checkout_executor;
GRANT SELECT (fee_quote_minor_units,currency_code,currency_minor_unit_exponent,quote_digest)
  ON public.rinovyx_buyer_wallet_reservations
  TO infinyx_rinovyx_fee_checkout_executor;
GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_wallet_executor;
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
GRANT EXECUTE ON FUNCTION public.rinovyx_post_platform_wallet_journal(uuid,text,text,text,bigint,text)
  TO infinyx_rinovyx_fee_checkout_executor;
RESET ROLE;
GRANT UPDATE (state,completed_at,updated_at)
  ON public.rinovyx_buyer_fee_checkouts TO infinyx_rinovyx_fee_checkout_executor;
GRANT SELECT (reservation_id)
  ON public.rinovyx_buyer_fee_checkouts TO infinyx_rinovyx_wallet_executor;

-- Fee-checkout reservations are expired only by the checkout-aware worker,
-- which locks the checkout before the reservation. The generic reservation
-- worker must never release a reservation attached to a cash declaration or
-- verified cash remainder while finance reconciliation is in progress.
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;

CREATE OR REPLACE FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(
  requested_limit integer DEFAULT 100
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  reservation_row record;
  now_at timestamptz:=clock_timestamp();
  processed_count integer:=0;
BEGIN
  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid wallet reservation expiry batch size'
      USING ERRCODE='22023';
  END IF;
  FOR reservation_row IN
    SELECT reservation.reservation_id,reservation.buyer_user_id,reservation.amount_minor_units
      FROM public.rinovyx_buyer_wallet_reservations reservation
     WHERE reservation.status='reserved' AND reservation.expires_at<=now_at
       AND NOT EXISTS (
         SELECT 1 FROM public.rinovyx_buyer_fee_checkouts checkout
          WHERE checkout.reservation_id=reservation.reservation_id
       )
     ORDER BY reservation.expires_at,reservation.reservation_id
     LIMIT requested_limit
     FOR UPDATE OF reservation SKIP LOCKED
  LOOP
    UPDATE public.rinovyx_buyer_wallet_reservations
       SET status='released',resolved_at=now_at
     WHERE reservation_id=reservation_row.reservation_id
       AND buyer_user_id=reservation_row.buyer_user_id AND status='reserved';
    IF FOUND THEN
      INSERT INTO public.rinovyx_buyer_wallet_reservation_events(
        event_id,buyer_user_id,reservation_id,event_type,amount_minor_units,idempotency_key,occurred_at
      ) VALUES (
        gen_random_uuid(),reservation_row.buyer_user_id,reservation_row.reservation_id,
        'released',reservation_row.amount_minor_units,
        'wallet-reservation-expiry:'||reservation_row.reservation_id::text,now_at
      );
      UPDATE public.rinovyx_buyer_wallets
         SET version=version+1,updated_at=now_at
       WHERE buyer_user_id=reservation_row.buyer_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet account missing for expired reservation'
          USING ERRCODE='23514';
      END IF;
      processed_count:=processed_count+1;
    END IF;
  END LOOP;
  RETURN processed_count;
END;
$function$;
ALTER FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer)
  OWNER TO infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer)
  FROM PUBLIC,infinyx_app;
GRANT EXECUTE ON FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer)
  TO rinovyx_financial_worker;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_wallet_executor;
REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;

CREATE FUNCTION public.reject_rinovyx_platform_fee_cash_journal_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $function$
BEGIN
  RAISE EXCEPTION 'RINOVYX platform fee cash journal is append-only'
    USING ERRCODE='23514';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_rinovyx_platform_fee_cash_journal_mutation()
  FROM PUBLIC,infinyx_app;

CREATE TRIGGER rinovyx_platform_fee_cash_journal_batch_immutable
  BEFORE UPDATE OR DELETE ON public.rinovyx_platform_fee_cash_journal_batches
  FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_platform_fee_cash_journal_mutation();
CREATE TRIGGER rinovyx_platform_fee_cash_journal_line_immutable
  BEFORE UPDATE OR DELETE ON public.rinovyx_platform_fee_cash_journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_platform_fee_cash_journal_mutation();

CREATE FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  target_batch uuid;
  expected_amount bigint;
  debit_total numeric;
  credit_total numeric;
  line_count integer;
  account_count integer;
BEGIN
  target_batch := NEW.batch_id;
  SELECT amount_minor_units INTO expected_amount
    FROM public.rinovyx_platform_fee_cash_journal_batches
   WHERE batch_id=target_batch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Platform fee cash journal batch is missing'
      USING ERRCODE='23514';
  END IF;
  SELECT count(*),
         count(*) FILTER (WHERE account_code='PLATFORM_FEE_CASH_CLEARING' AND side='debit'),
         COALESCE(sum(amount_minor_units) FILTER (WHERE side='debit'),0),
         COALESCE(sum(amount_minor_units) FILTER (WHERE side='credit'),0)
    INTO line_count,account_count,debit_total,credit_total
    FROM public.rinovyx_platform_fee_cash_journal_lines
   WHERE batch_id=target_batch AND currency_code='IRR';
  IF line_count<>2 OR account_count<>1 OR debit_total<>expected_amount
     OR credit_total<>expected_amount
     OR NOT EXISTS (
       SELECT 1 FROM public.rinovyx_platform_fee_cash_journal_lines
        WHERE batch_id=target_batch AND account_code='PLATFORM_FEE_REVENUE'
          AND side='credit' AND amount_minor_units=expected_amount
          AND currency_code='IRR'
     ) THEN
    RAISE EXCEPTION 'Platform fee cash journal must balance exactly to the verified cash remainder'
      USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$function$;
ALTER FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance()
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance()
  FROM PUBLIC,infinyx_app;
GRANT EXECUTE ON FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance() TO SESSION_USER;
RESET ROLE;

CREATE CONSTRAINT TRIGGER rinovyx_platform_fee_cash_journal_batch_balanced
  AFTER INSERT ON public.rinovyx_platform_fee_cash_journal_batches
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance();
CREATE CONSTRAINT TRIGGER rinovyx_platform_fee_cash_journal_line_balanced
  AFTER INSERT ON public.rinovyx_platform_fee_cash_journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance();
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE EXECUTE ON FUNCTION public.validate_rinovyx_platform_fee_cash_journal_balance() FROM SESSION_USER;
RESET ROLE;

CREATE FUNCTION public.validate_rinovyx_platform_fee_cash_journal_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  checkout_row record;
  event_row record;
BEGIN
  SELECT checkout_id,tenant_id,order_id,buyer_user_id,cash_remainder_minor_units,
         currency_code,policy_version,state
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE checkout_id=NEW.checkout_id;
  SELECT checkout_id,event_type,next_state,actor_type,actor_user_id
    INTO event_row
    FROM public.rinovyx_buyer_fee_checkout_events
   WHERE event_id=NEW.source_event_id;
  IF NOT FOUND OR event_row.checkout_id IS DISTINCT FROM NEW.checkout_id
     OR event_row.event_type IS DISTINCT FROM 'completed'
     OR event_row.next_state IS DISTINCT FROM 'completed'
     OR event_row.actor_type IS DISTINCT FROM 'buyer'
     OR event_row.actor_user_id IS DISTINCT FROM NEW.buyer_user_id
     OR checkout_row.state IS DISTINCT FROM 'completed'
     OR checkout_row.tenant_id IS DISTINCT FROM NEW.tenant_id
     OR checkout_row.order_id IS DISTINCT FROM NEW.order_id
     OR checkout_row.buyer_user_id IS DISTINCT FROM NEW.buyer_user_id
     OR checkout_row.cash_remainder_minor_units IS DISTINCT FROM NEW.amount_minor_units
     OR checkout_row.currency_code IS DISTINCT FROM NEW.currency_code
     OR checkout_row.policy_version IS DISTINCT FROM NEW.policy_version
     OR NEW.source_reference IS DISTINCT FROM 'fee-checkout:'||NEW.checkout_id::text
     OR NEW.idempotency_key IS DISTINCT FROM 'fee-checkout-cash-capture:'||NEW.checkout_id::text THEN
    RAISE EXCEPTION 'Platform fee cash journal does not match the completed immutable checkout'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;
ALTER FUNCTION public.validate_rinovyx_platform_fee_cash_journal_source()
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.validate_rinovyx_platform_fee_cash_journal_source()
  FROM PUBLIC,infinyx_app;
GRANT EXECUTE ON FUNCTION public.validate_rinovyx_platform_fee_cash_journal_source() TO SESSION_USER;
RESET ROLE;
CREATE TRIGGER rinovyx_platform_fee_cash_journal_source_valid
  BEFORE INSERT ON public.rinovyx_platform_fee_cash_journal_batches
  FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_fee_cash_journal_source();
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE EXECUTE ON FUNCTION public.validate_rinovyx_platform_fee_cash_journal_source() FROM SESSION_USER;
RESET ROLE;

CREATE FUNCTION public.rinovyx_post_platform_fee_cash_journal(
  requested_checkout_id uuid,
  requested_source_event_id uuid
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  checkout_row record;
  existing_row record;
  batch_key uuid;
BEGIN
  SELECT checkout_id,tenant_id,order_id,buyer_user_id,cash_remainder_minor_units,
         currency_code,policy_version,state
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE checkout_id=requested_checkout_id
   FOR UPDATE;
  IF NOT FOUND OR checkout_row.cash_remainder_minor_units<=0
     OR checkout_row.state<>'completed' THEN
    RAISE EXCEPTION 'Cash journal requires a completed checkout with a positive cash remainder'
      USING ERRCODE='23514';
  END IF;

  SELECT batch_id,source_event_id,amount_minor_units,policy_version
    INTO existing_row
    FROM public.rinovyx_platform_fee_cash_journal_batches
   WHERE checkout_id=requested_checkout_id;
  IF FOUND THEN
    IF existing_row.source_event_id=requested_source_event_id
       AND existing_row.amount_minor_units=checkout_row.cash_remainder_minor_units
       AND existing_row.policy_version=checkout_row.policy_version THEN
      RETURN existing_row.batch_id;
    END IF;
    RAISE EXCEPTION 'Fee cash journal idempotency conflict' USING ERRCODE='23505';
  END IF;

  INSERT INTO public.rinovyx_platform_fee_cash_journal_batches(
    source_event_id,checkout_id,tenant_id,order_id,buyer_user_id,amount_minor_units,
    currency_code,policy_version,source_reference,idempotency_key
  ) VALUES (
    requested_source_event_id,checkout_row.checkout_id,checkout_row.tenant_id,
    checkout_row.order_id,checkout_row.buyer_user_id,checkout_row.cash_remainder_minor_units,
    checkout_row.currency_code,checkout_row.policy_version,
    'fee-checkout:'||checkout_row.checkout_id::text,
    'fee-checkout-cash-capture:'||checkout_row.checkout_id::text
  ) RETURNING batch_id INTO batch_key;

  INSERT INTO public.rinovyx_platform_fee_cash_journal_lines(
    batch_id,account_code,side,amount_minor_units,currency_code
  ) VALUES
    (batch_key,'PLATFORM_FEE_CASH_CLEARING','debit',checkout_row.cash_remainder_minor_units,'IRR'),
    (batch_key,'PLATFORM_FEE_REVENUE','credit',checkout_row.cash_remainder_minor_units,'IRR');
  RETURN batch_key;
END;
$function$;

ALTER FUNCTION public.rinovyx_post_platform_fee_cash_journal(uuid,uuid)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.rinovyx_post_platform_fee_cash_journal(uuid,uuid)
  FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor;
RESET ROLE;

CREATE FUNCTION public.validate_rinovyx_fee_checkout_completion()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  wallet_count integer;
  wallet_amount numeric;
  cash_count integer;
  cash_amount numeric;
BEGIN
  IF NEW.state<>'completed' THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rinovyx_buyer_fee_checkout_events
     WHERE checkout_id=NEW.checkout_id AND event_type='completed'
       AND next_state='completed' AND actor_type='buyer'
       AND actor_user_id=NEW.buyer_user_id
  ) THEN
    RAISE EXCEPTION 'Completed fee checkout is missing its buyer completion event'
      USING ERRCODE='23514';
  END IF;
  SELECT count(*),COALESCE(sum(amount_minor_units),0)
    INTO wallet_count,wallet_amount
    FROM public.rinovyx_buyer_wallet_ledger_entries
   WHERE buyer_user_id=NEW.buyer_user_id
     AND entry_type='credit_redeemed'
     AND source_type='wallet_redemption'
     AND source_reference='fee-checkout:'||NEW.checkout_id::text
     AND idempotency_key='fee-checkout-wallet-capture:'||NEW.checkout_id::text;
  IF (NEW.wallet_credit_minor_units>0 AND
      (wallet_count<>1 OR wallet_amount<>NEW.wallet_credit_minor_units))
     OR (NEW.wallet_credit_minor_units=0 AND wallet_count<>0) THEN
    RAISE EXCEPTION 'Completed fee checkout is missing its exact wallet redemption'
      USING ERRCODE='23514';
  END IF;

  SELECT count(*),COALESCE(sum(amount_minor_units),0)
    INTO cash_count,cash_amount
    FROM public.rinovyx_platform_fee_cash_journal_batches
   WHERE checkout_id=NEW.checkout_id;
  IF (NEW.cash_remainder_minor_units>0 AND
      (cash_count<>1 OR cash_amount<>NEW.cash_remainder_minor_units))
     OR (NEW.cash_remainder_minor_units=0 AND cash_count<>0) THEN
    RAISE EXCEPTION 'Completed fee checkout is missing its exact cash journal'
      USING ERRCODE='23514';
  END IF;
  IF NEW.wallet_credit_minor_units+NEW.cash_remainder_minor_units<>NEW.gross_fee_minor_units THEN
    RAISE EXCEPTION 'Completed fee checkout split does not reconcile to gross fee'
      USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$function$;
ALTER FUNCTION public.validate_rinovyx_fee_checkout_completion()
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.validate_rinovyx_fee_checkout_completion()
  FROM PUBLIC,infinyx_app;
GRANT EXECUTE ON FUNCTION public.validate_rinovyx_fee_checkout_completion() TO SESSION_USER;
RESET ROLE;
CREATE CONSTRAINT TRIGGER rinovyx_fee_checkout_completion_financial_link
  AFTER UPDATE ON public.rinovyx_buyer_fee_checkouts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_rinovyx_fee_checkout_completion();
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE EXECUTE ON FUNCTION public.validate_rinovyx_fee_checkout_completion() FROM SESSION_USER;
RESET ROLE;

CREATE FUNCTION public.rinovyx_capture_buyer_fee_checkout(requested_checkout_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  actor uuid;
  checkout_row record;
  order_row record;
  reservation_row record;
  wallet_row record;
  declaration_row record;
  wallet_entry_id uuid;
  wallet_journal_batch_id uuid;
  cash_journal_batch_id uuid;
  completed_event_id uuid;
  now_at timestamptz:=clock_timestamp();
BEGIN
  BEGIN
    actor:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE='42501';
  END;
  IF actor IS NULL OR requested_checkout_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated buyer and checkout are required' USING ERRCODE='42501';
  END IF;

  SELECT tenant_id,order_id,buyer_user_id
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE checkout_id=requested_checkout_id;
  IF NOT FOUND OR checkout_row.buyer_user_id IS DISTINCT FROM actor THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;

  SELECT status,cancelled_at,order_origin
    INTO order_row
    FROM public.orders
   WHERE tenant_id=checkout_row.tenant_id AND order_id=checkout_row.order_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','order_not_found');
  END IF;
  -- Keep the global lock order consistent with checkout creation: order first,
  -- then checkout. Completed replays must be idempotent even after seller
  -- confirmation changes the order out of draft.
  SELECT * INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE checkout_id=requested_checkout_id
   FOR UPDATE;
  IF NOT FOUND OR checkout_row.buyer_user_id IS DISTINCT FROM actor THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;
  IF checkout_row.state='completed' THEN
    RETURN jsonb_build_object(
      'kind','already_completed','checkoutId',checkout_row.checkout_id,
      'grossFeeMinorUnits',checkout_row.gross_fee_minor_units::text,
      'walletCreditMinorUnits',checkout_row.wallet_credit_minor_units::text,
      'cashRemainderMinorUnits',checkout_row.cash_remainder_minor_units::text
    );
  END IF;
  IF order_row.order_origin IS DISTINCT FROM 'storefront'
     OR order_row.status IS DISTINCT FROM 'draft'
     OR order_row.cancelled_at IS NOT NULL THEN
    RETURN jsonb_build_object('kind','order_not_eligible');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_deposit_ledger_events event
     WHERE event.tenant_id=checkout_row.tenant_id
       AND event.order_id=checkout_row.order_id
       AND event.event_type='deposit_verified'
  ) THEN
    RETURN jsonb_build_object('kind','already_paid');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rinovyx_buyer_order_account_links
     WHERE tenant_id=checkout_row.tenant_id AND order_id=checkout_row.order_id
       AND buyer_user_id=actor
  ) THEN
    RAISE EXCEPTION 'Fee checkout is not linked to the authenticated buyer'
      USING ERRCODE='42501';
  END IF;

  IF checkout_row.cash_remainder_minor_units>0 THEN
    IF checkout_row.state<>'cash_fee_verified' THEN
      RETURN jsonb_build_object('kind','cash_fee_not_verified');
    END IF;
    SELECT declaration_id,amount_minor_units,status
      INTO declaration_row
      FROM public.rinovyx_buyer_fee_cash_declarations
     WHERE checkout_id=checkout_row.checkout_id AND status='verified'
     FOR UPDATE;
    IF NOT FOUND OR declaration_row.amount_minor_units<>checkout_row.cash_remainder_minor_units THEN
      RAISE EXCEPTION 'Verified cash declaration does not reconcile to checkout remainder'
        USING ERRCODE='23514';
    END IF;
  ELSE
    IF checkout_row.state<>'wallet_reserved' OR checkout_row.expires_at<=now_at THEN
      RETURN jsonb_build_object('kind','checkout_not_capturable');
    END IF;
  END IF;

  IF checkout_row.wallet_credit_minor_units>0 THEN
    IF checkout_row.reservation_id IS NULL THEN
      RAISE EXCEPTION 'Wallet-funded checkout is missing its reservation'
        USING ERRCODE='23514';
    END IF;
    SELECT reservation_id,buyer_user_id,order_id,amount_minor_units,
           fee_quote_minor_units,currency_code,currency_minor_unit_exponent,
           quote_digest,status,expires_at
      INTO reservation_row
      FROM public.rinovyx_buyer_wallet_reservations
     WHERE reservation_id=checkout_row.reservation_id
       AND buyer_user_id=actor
     FOR UPDATE;
    IF NOT FOUND OR reservation_row.status<>'reserved'
       OR reservation_row.order_id<>checkout_row.order_id
       OR reservation_row.amount_minor_units<>checkout_row.wallet_credit_minor_units
       OR reservation_row.fee_quote_minor_units<>checkout_row.gross_fee_minor_units
       OR reservation_row.currency_code<>checkout_row.currency_code
       OR reservation_row.currency_minor_unit_exponent<>checkout_row.currency_minor_unit_exponent
       OR reservation_row.quote_digest IS DISTINCT FROM checkout_row.quote_digest
       OR (checkout_row.cash_remainder_minor_units=0 AND reservation_row.expires_at<=now_at) THEN
      RAISE EXCEPTION 'Buyer wallet reservation does not match the immutable fee checkout'
        USING ERRCODE='23514';
    END IF;

    SELECT buyer_user_id,status,currency_code,currency_minor_unit_exponent
      INTO wallet_row
      FROM public.rinovyx_buyer_wallets
     WHERE buyer_user_id=actor
     FOR UPDATE;
    IF NOT FOUND OR wallet_row.status<>'active'
       OR wallet_row.currency_code<>'IRR'
       OR wallet_row.currency_minor_unit_exponent<>0 THEN
      RAISE EXCEPTION 'Buyer wallet is not available for fee checkout capture'
        USING ERRCODE='23514';
    END IF;

    wallet_entry_id:=gen_random_uuid();
    wallet_journal_batch_id:=public.rinovyx_post_platform_wallet_journal(
      wallet_entry_id,'credit_redeem',
      'fee-checkout:'||checkout_row.checkout_id::text,
      'fee-checkout-wallet-capture:'||checkout_row.checkout_id::text,
      checkout_row.wallet_credit_minor_units,
      checkout_row.policy_version
    );
    INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
      entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
      currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
      policy_version,actor_user_id,journal_batch_id
    ) VALUES (
      wallet_entry_id,actor,'credit_redeemed',checkout_row.wallet_credit_minor_units,
      'IRR',0,'wallet_redemption','fee-checkout:'||checkout_row.checkout_id::text,
      'fee-checkout-wallet-capture:'||checkout_row.checkout_id::text,
      checkout_row.policy_version,actor,wallet_journal_batch_id
    );

    UPDATE public.rinovyx_buyer_wallet_reservations
       SET status='captured',resolved_at=now_at
     WHERE reservation_id=checkout_row.reservation_id
       AND buyer_user_id=actor AND status='reserved';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Wallet reservation capture raced with another resolver'
        USING ERRCODE='23514';
    END IF;
    INSERT INTO public.rinovyx_buyer_wallet_reservation_events(
      event_id,buyer_user_id,reservation_id,event_type,amount_minor_units,idempotency_key,occurred_at
    ) VALUES (
      gen_random_uuid(),actor,checkout_row.reservation_id,'captured',
      checkout_row.wallet_credit_minor_units,
      'fee-checkout-wallet-captured:'||checkout_row.checkout_id::text,now_at
    );
    UPDATE public.rinovyx_buyer_wallets
       SET version=version+1,updated_at=now_at
     WHERE buyer_user_id=actor AND status='active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Buyer wallet disappeared during fee checkout capture'
        USING ERRCODE='23514';
    END IF;
  ELSE
    IF checkout_row.reservation_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cash-only checkout unexpectedly contains a wallet reservation'
        USING ERRCODE='23514';
    END IF;
  END IF;

  completed_event_id:=gen_random_uuid();
  UPDATE public.rinovyx_buyer_fee_checkouts
     SET state='completed',completed_at=now_at,updated_at=now_at
   WHERE checkout_id=checkout_row.checkout_id
     AND state IN ('wallet_reserved','cash_fee_verified');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fee checkout state changed during capture'
      USING ERRCODE='23514';
  END IF;
  INSERT INTO public.rinovyx_buyer_fee_checkout_events(
    event_id,checkout_id,tenant_id,order_id,buyer_user_id,event_type,
    previous_state,next_state,idempotency_key,actor_type,actor_user_id,
    source_reference,occurred_at
  ) VALUES (
    completed_event_id,checkout_row.checkout_id,checkout_row.tenant_id,
    checkout_row.order_id,actor,'completed',checkout_row.state,'completed',
    'fee-checkout-completed:'||checkout_row.checkout_id::text,
    'buyer',actor,checkout_row.checkout_id::text,now_at
  );

  IF checkout_row.cash_remainder_minor_units>0 THEN
    cash_journal_batch_id:=public.rinovyx_post_platform_fee_cash_journal(
      checkout_row.checkout_id,completed_event_id
    );
  END IF;

  RETURN jsonb_build_object(
    'kind','completed','checkoutId',checkout_row.checkout_id,
    'grossFeeMinorUnits',checkout_row.gross_fee_minor_units::text,
    'walletCreditMinorUnits',checkout_row.wallet_credit_minor_units::text,
    'cashRemainderMinorUnits',checkout_row.cash_remainder_minor_units::text,
    'walletJournalBatchId',wallet_journal_batch_id,
    'cashJournalBatchId',cash_journal_batch_id
  );
END;
$function$;

ALTER FUNCTION public.rinovyx_capture_buyer_fee_checkout(uuid)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.rinovyx_capture_buyer_fee_checkout(uuid)
  FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor;
RESET ROLE;
-- Do not grant application EXECUTE until refunds and seller-confirmation
-- integration pass the complete vertical slice.

COMMENT ON TABLE public.rinovyx_platform_fee_cash_journal_batches IS
  'Platform-global double-entry cash-clearing journal for the manually verified cash remainder of a buyer fee checkout; not a bank integration.';
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
COMMENT ON FUNCTION public.rinovyx_capture_buyer_fee_checkout(uuid) IS
  'Atomic capture primitive: redeems only reserved internal fee credit, journals only the verified cash remainder, and completes only when both split components reconcile exactly to the gross platform fee. Application EXECUTE remains withheld until legal refunds and seller confirmation are integrated.';
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_fee_checkout_executor;
REVOKE SET OPTION FOR infinyx_rinovyx_fee_checkout_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 184 is forward-only to preserve completed fee checkout and platform accounting evidence.');
};
