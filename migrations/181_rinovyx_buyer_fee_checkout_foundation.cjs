exports.shorthands = undefined;

/**
 * Schema-only foundation for the separate buyer platform-fee checkout.
 * No application mutation API, cash declaration, capture, or settlement is
 * enabled by this migration. Those require the independently reviewed
 * split-revenue and legal-refund workflow.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.orders') IS NULL
     OR to_regclass('public.users') IS NULL
     OR to_regclass('public.rinovyx_buyer_order_account_links') IS NULL
     OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallets') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_reservations') IS NULL
     OR to_regclass('public.rinovyx_platform_wallet_journal_batches') IS NULL
     OR to_regclass('public.rinovyx_platform_wallet_journal_lines') IS NULL
     OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'infinyx_rinovyx_wallet_executor'
     ) THEN
    RAISE EXCEPTION 'RINOVYX fee checkout prerequisites are missing';
  END IF;

  IF to_regclass('public.rinovyx_buyer_fee_checkouts') IS NOT NULL
     OR to_regclass('public.rinovyx_buyer_fee_checkout_events') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'infinyx_rinovyx_fee_checkout_executor'
     ) THEN
    RAISE EXCEPTION 'RINOVYX fee checkout objects already exist; refusing unknown definitions';
  END IF;
END;
$preflight$;

CREATE ROLE infinyx_rinovyx_fee_checkout_executor
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO infinyx_rinovyx_fee_checkout_executor;

CREATE TABLE public.rinovyx_buyer_fee_checkouts (
  checkout_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL CHECK (length(btrim(tenant_id)) BETWEEN 1 AND 128),
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,

  gross_fee_minor_units bigint NOT NULL CHECK (gross_fee_minor_units > 0),
  wallet_credit_minor_units bigint NOT NULL DEFAULT 0 CHECK (wallet_credit_minor_units >= 0),
  cash_remainder_minor_units bigint NOT NULL CHECK (cash_remainder_minor_units >= 0),
  currency_code varchar(3) NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
  currency_minor_unit_exponent smallint NOT NULL DEFAULT 0
    CHECK (currency_minor_unit_exponent = 0),

  quote_digest bytea NOT NULL CHECK (octet_length(quote_digest) = 32),
  policy_version varchar(64) NOT NULL
    CHECK (policy_version = 'buyer-fee-checkout-v1'),
  idempotency_key varchar(128) NOT NULL
    CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{32,128}$'),

  state varchar(24) NOT NULL DEFAULT 'created'
    CHECK (state IN (
      'created','wallet_reserved','cash_fee_declared','cash_fee_verified',
      'wallet_captured','completed','cancelled','expired','exception'
    )),
  reservation_id uuid UNIQUE
    REFERENCES public.rinovyx_buyer_wallet_reservations(reservation_id)
    ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT rinovyx_buyer_fee_checkout_amount_split
    CHECK (wallet_credit_minor_units + cash_remainder_minor_units = gross_fee_minor_units),
  CONSTRAINT rinovyx_buyer_fee_checkout_expiry
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '1 hour'),
  CONSTRAINT rinovyx_buyer_fee_checkout_completion_time
    CHECK ((state = 'completed' AND completed_at IS NOT NULL)
        OR (state <> 'completed' AND completed_at IS NULL)),
  CONSTRAINT rinovyx_buyer_fee_checkout_order_identity
    UNIQUE (checkout_id, tenant_id, order_id, buyer_user_id),
  CONSTRAINT rinovyx_buyer_fee_checkout_idempotency_unique
    UNIQUE (buyer_user_id, idempotency_key),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX rinovyx_buyer_fee_checkout_one_active_order
  ON public.rinovyx_buyer_fee_checkouts(buyer_user_id, tenant_id, order_id)
  WHERE state IN (
    'created','wallet_reserved','cash_fee_declared','cash_fee_verified',
    'wallet_captured','exception'
  );
CREATE INDEX rinovyx_buyer_fee_checkouts_order_history
  ON public.rinovyx_buyer_fee_checkouts(tenant_id, order_id, created_at DESC);
CREATE INDEX rinovyx_buyer_fee_checkouts_expiry
  ON public.rinovyx_buyer_fee_checkouts(expires_at, checkout_id)
  WHERE state IN ('created','wallet_reserved','cash_fee_declared','cash_fee_verified');

CREATE TABLE public.rinovyx_buyer_fee_checkout_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL,
  tenant_id text NOT NULL,
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL,
  event_type varchar(32) NOT NULL
    CHECK (event_type IN (
      'created','wallet_reserved','cash_fee_declared','cash_fee_verified',
      'wallet_captured','completed','cancelled','expired','exception'
    )),
  previous_state varchar(24),
  next_state varchar(24) NOT NULL
    CHECK (next_state IN (
      'created','wallet_reserved','cash_fee_declared','cash_fee_verified',
      'wallet_captured','completed','cancelled','expired','exception'
    )),
  idempotency_key varchar(128) NOT NULL
    CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
  actor_type varchar(16) NOT NULL
    CHECK (actor_type IN ('buyer','finance','system')),
  actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  source_reference varchar(160),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),

  FOREIGN KEY (checkout_id, tenant_id, order_id, buyer_user_id)
    REFERENCES public.rinovyx_buyer_fee_checkouts(
      checkout_id, tenant_id, order_id, buyer_user_id
    ) ON DELETE RESTRICT,
  CONSTRAINT rinovyx_buyer_fee_checkout_event_idempotency_unique
    UNIQUE (checkout_id, idempotency_key)
);

CREATE INDEX rinovyx_buyer_fee_checkout_events_history
  ON public.rinovyx_buyer_fee_checkout_events(checkout_id, occurred_at, event_id);

ALTER TABLE public.rinovyx_buyer_fee_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_fee_checkouts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_fee_checkout_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_fee_checkout_events FORCE ROW LEVEL SECURITY;

CREATE POLICY rinovyx_buyer_fee_checkouts_owner_scope
  ON public.rinovyx_buyer_fee_checkouts
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));

CREATE POLICY rinovyx_buyer_fee_checkout_events_owner_scope
  ON public.rinovyx_buyer_fee_checkout_events
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));

REVOKE ALL ON public.rinovyx_buyer_fee_checkouts,
  public.rinovyx_buyer_fee_checkout_events
  FROM PUBLIC, infinyx_app, infinyx_rinovyx_wallet_executor;

-- The dedicated executor receives no table privileges in this foundation
-- migration. Later migrations must grant only the columns required by each
-- reviewed lifecycle function; the application role remains read/write-denied.

CREATE FUNCTION public.reject_rinovyx_buyer_fee_checkout_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $function$
BEGIN
  RAISE EXCEPTION 'RINOVYX buyer fee checkout events are append-only'
    USING ERRCODE = '23514';
END;
$function$;

CREATE TRIGGER rinovyx_buyer_fee_checkout_events_immutable
  BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_fee_checkout_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_buyer_fee_checkout_event_mutation();

CREATE FUNCTION public.guard_rinovyx_buyer_fee_checkout_snapshot()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.checkout_id IS DISTINCT FROM OLD.checkout_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id
     OR NEW.gross_fee_minor_units IS DISTINCT FROM OLD.gross_fee_minor_units
     OR NEW.wallet_credit_minor_units IS DISTINCT FROM OLD.wallet_credit_minor_units
     OR NEW.cash_remainder_minor_units IS DISTINCT FROM OLD.cash_remainder_minor_units
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.currency_minor_unit_exponent IS DISTINCT FROM OLD.currency_minor_unit_exponent
     OR NEW.quote_digest IS DISTINCT FROM OLD.quote_digest
     OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'RINOVYX buyer fee checkout financial snapshot is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER rinovyx_buyer_fee_checkout_snapshot_immutable
  BEFORE UPDATE ON public.rinovyx_buyer_fee_checkouts
  FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_buyer_fee_checkout_snapshot();

REVOKE ALL ON FUNCTION public.reject_rinovyx_buyer_fee_checkout_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_rinovyx_buyer_fee_checkout_snapshot() FROM PUBLIC;

COMMENT ON TABLE public.rinovyx_buyer_fee_checkouts IS
  'Separate immutable buyer platform-fee checkout aggregate. Schema only: no active reserve, capture, cash collection, or settlement API is granted.';
COMMENT ON TABLE public.rinovyx_buyer_fee_checkout_events IS
  'Append-only lifecycle evidence for buyer fee checkout; never stores bank credentials, bank identifiers, PSP data, or external wallet references.';
COMMENT ON COLUMN public.rinovyx_buyer_fee_checkouts.wallet_credit_minor_units IS
  'Internal RINOVYX buyer fee-credit amount only; cannot pay for goods, seller proceeds, shipping, or external services.';
COMMENT ON COLUMN public.rinovyx_buyer_fee_checkouts.cash_remainder_minor_units IS
  'Remaining RINOVYX platform fee amount, governed by a separate manual finance collection workflow outside the wallet boundary.';
`);

exports.down = () => {
  throw new Error('Migration 181 is forward-only to preserve buyer fee checkout identity and immutable lifecycle evidence.');
};
