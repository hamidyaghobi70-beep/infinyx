exports.shorthands = undefined;

/**
 * A storefront order with a RINOVYX deposit snapshot cannot be confirmed by
 * the seller until the deposit is independently verified. Such orders must
 * never enter the legacy post-sale commission assessment path.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.require_verified_deposit_before_storefront_confirmation()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF NEW.status = 'confirmed'
         AND OLD.status IS DISTINCT FROM NEW.status
         AND EXISTS (
           SELECT 1
             FROM public.rinovyx_deposit_order_snapshots snapshot
            WHERE snapshot.tenant_id = NEW.tenant_id
              AND snapshot.order_id = NEW.order_id
         )
         AND (
           EXISTS (
             SELECT 1
               FROM public.rinovyx_deposit_ledger_events rejected
              WHERE rejected.tenant_id = NEW.tenant_id
                AND rejected.order_id = NEW.order_id
                AND rejected.event_type = 'seller_rejected'
           )
           OR (
             SELECT event.event_type
               FROM public.rinovyx_deposit_ledger_events event
              WHERE event.tenant_id = NEW.tenant_id
                AND event.order_id = NEW.order_id
                AND event.event_type IN (
                  'payment_reported', 'deposit_verified', 'reconciliation_exception',
                  'refund_initiated', 'refund_completed', 'seller_rejected'
                )
              ORDER BY event.created_at DESC, event.event_id DESC
              LIMIT 1
           ) IS DISTINCT FROM 'deposit_verified'
         ) THEN
        RAISE EXCEPTION 'RINOVYX deposit must be independently verified before seller confirmation'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.require_verified_deposit_before_storefront_confirmation()
      FROM PUBLIC, infinyx_app;

    CREATE TRIGGER rinovyx_require_verified_deposit_before_confirmation
      BEFORE UPDATE OF status ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION public.require_verified_deposit_before_storefront_confirmation();

    CREATE FUNCTION public.reject_legacy_commission_for_deposit_order()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF EXISTS (
        SELECT 1
          FROM public.rinovyx_deposit_order_snapshots snapshot
         WHERE snapshot.tenant_id = NEW.tenant_id
           AND snapshot.order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'RINOVYX deposit is the agreed platform share; no second commission may be assessed'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.reject_legacy_commission_for_deposit_order()
      FROM PUBLIC, infinyx_app;

    CREATE TRIGGER rinovyx_reject_legacy_commission_for_deposit_order
      BEFORE INSERT ON public.rinovyx_commission_assessments
      FOR EACH ROW
      EXECUTE FUNCTION public.reject_legacy_commission_for_deposit_order();

    COMMENT ON FUNCTION public.require_verified_deposit_before_storefront_confirmation()
      IS 'Prevents seller confirmation of a deposit order before an independently verified bank deposit event exists.';
    COMMENT ON FUNCTION public.reject_legacy_commission_for_deposit_order()
      IS 'Prevents a second legacy commission assessment when the deposit snapshot already represents the platform share.';
  `);
};

exports.down = () => {
  throw new Error('Migration 111 is forward-only to preserve deposit payment and commission safeguards.');
};
