exports.shorthands = undefined;

/**
 * Bound internal buyer-wallet checkout reservations and safely release
 * abandoned reservations through the isolated financial worker identity.
 * No payment, bank, seller settlement or wallet cash-out operation is added.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_wallet_reservations') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_reservation_events') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallets') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_wallet_executor')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_financial_worker') THEN
    RAISE EXCEPTION 'RINOVYX wallet reservation expiry prerequisites are missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_buyer_wallet_reservations
     WHERE status='reserved' AND resolved_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'RINOVYX wallet reservations contain inconsistent active resolution state';
  END IF;
END;
$preflight$;

ALTER TABLE public.rinovyx_buyer_wallet_reservations
  ADD COLUMN expires_at timestamptz;
UPDATE public.rinovyx_buyer_wallet_reservations
   SET expires_at=created_at + interval '15 minutes'
 WHERE expires_at IS NULL;
ALTER TABLE public.rinovyx_buyer_wallet_reservations
  ALTER COLUMN expires_at SET DEFAULT (clock_timestamp() + interval '15 minutes'),
  ALTER COLUMN expires_at SET NOT NULL,
  ADD CONSTRAINT rinovyx_buyer_wallet_reservation_expiry_window
    CHECK (
      expires_at > created_at
      AND expires_at <= created_at + interval '1 hour'
    );

CREATE UNIQUE INDEX rinovyx_buyer_wallet_one_active_order_reservation
  ON public.rinovyx_buyer_wallet_reservations(buyer_user_id,order_id)
  WHERE status='reserved';

CREATE INDEX rinovyx_buyer_wallet_expired_reservations_idx
  ON public.rinovyx_buyer_wallet_reservations(expires_at,reservation_id)
  WHERE status='reserved';

GRANT UPDATE (status,resolved_at)
  ON public.rinovyx_buyer_wallet_reservations
  TO infinyx_rinovyx_wallet_executor;
GRANT INSERT ON public.rinovyx_buyer_wallet_reservation_events
  TO infinyx_rinovyx_wallet_executor;

GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_wallet_executor;
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
CREATE FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(
  requested_limit integer DEFAULT 100
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE
  reservation_row record;
  now_at timestamptz := clock_timestamp();
  processed_count integer := 0;
BEGIN
  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid wallet reservation expiry batch size'
      USING ERRCODE = '22023';
  END IF;

  FOR reservation_row IN
    SELECT reservation_id,buyer_user_id,amount_minor_units
      FROM public.rinovyx_buyer_wallet_reservations
     WHERE status='reserved' AND expires_at <= now_at
     ORDER BY expires_at,reservation_id
     LIMIT requested_limit
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.rinovyx_buyer_wallet_reservations
       SET status='released',resolved_at=now_at
     WHERE reservation_id=reservation_row.reservation_id
       AND buyer_user_id=reservation_row.buyer_user_id
       AND status='reserved';
    IF FOUND THEN
      INSERT INTO public.rinovyx_buyer_wallet_reservation_events(
        event_id,buyer_user_id,reservation_id,event_type,amount_minor_units,idempotency_key,occurred_at
      ) VALUES (
        gen_random_uuid(),reservation_row.buyer_user_id,reservation_row.reservation_id,
        'released',reservation_row.amount_minor_units,
        'wallet-reservation-expiry:' || reservation_row.reservation_id::text,now_at
      );
      UPDATE public.rinovyx_buyer_wallets
         SET version=version+1,updated_at=now_at
       WHERE buyer_user_id=reservation_row.buyer_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet account missing for expired reservation'
          USING ERRCODE = '23514';
      END IF;
      processed_count := processed_count + 1;
    END IF;
  END LOOP;
  RETURN processed_count;
END;
$function$;

ALTER FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer)
  OWNER TO infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer)
  FROM PUBLIC,infinyx_app;
GRANT USAGE ON SCHEMA public TO rinovyx_financial_worker;
GRANT EXECUTE ON FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer)
  TO rinovyx_financial_worker;

COMMENT ON COLUMN public.rinovyx_buyer_wallet_reservations.expires_at IS
  'Checkout reservation expiry only; the underlying buyer fee credit never expires.';
COMMENT ON FUNCTION public.rinovyx_release_expired_buyer_wallet_reservations(integer) IS
  'Isolated financial-worker operation that releases expired internal wallet reservations with immutable release events; no external payment calls.';
RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_wallet_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 177 is forward-only to preserve wallet reservation and release evidence.');
};
