exports.shorthands = undefined;

/**
 * Canonical acquisition provenance foundation.
 *
 * Legacy CRM source values are seller-entered assertions, not proof. All
 * existing and newly-created records therefore start as unknown until a
 * future narrowly-scoped trusted attribution writer is introduced.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.customers
      ADD COLUMN acquisition_class varchar(32) NOT NULL DEFAULT 'unknown',
      ADD COLUMN acquisition_channel varchar(32),
      ADD COLUMN acquisition_evidence_id uuid,
      ADD COLUMN acquisition_recorded_at timestamptz,
      ADD COLUMN acquisition_actor varchar(32) NOT NULL DEFAULT 'unverified';

    ALTER TABLE public.customers
      ADD CONSTRAINT customers_acquisition_class_check
        CHECK (acquisition_class IN ('seller_owned_channel','rinovyx_agent','rinovyx_platform','unknown')),
      ADD CONSTRAINT customers_acquisition_channel_check
        CHECK (acquisition_channel IS NULL OR acquisition_channel IN
          ('instagram','facebook','website','referral','advertising','offline','direct','other')),
      ADD CONSTRAINT customers_acquisition_actor_check
        CHECK (acquisition_actor IN ('seller','rinovyx_agent','rinovyx_platform','unverified'));

    CREATE INDEX customers_tenant_acquisition_idx
      ON public.customers (tenant_id, acquisition_class, created_at DESC)
      WHERE archived_at IS NULL;

    ALTER TABLE public.orders
      ADD COLUMN acquisition_class_snapshot varchar(32) NOT NULL DEFAULT 'unknown',
      ADD COLUMN acquisition_channel_snapshot varchar(32),
      ADD COLUMN acquisition_evidence_id_snapshot uuid,
      ADD COLUMN acquisition_recorded_at_snapshot timestamptz,
      ADD COLUMN acquisition_actor_snapshot varchar(32) NOT NULL DEFAULT 'unverified';

    ALTER TABLE public.orders
      ADD CONSTRAINT orders_acquisition_class_snapshot_check
        CHECK (acquisition_class_snapshot IN ('seller_owned_channel','rinovyx_agent','rinovyx_platform','unknown')),
      ADD CONSTRAINT orders_acquisition_channel_snapshot_check
        CHECK (acquisition_channel_snapshot IS NULL OR acquisition_channel_snapshot IN
          ('instagram','facebook','website','referral','advertising','offline','direct','other')),
      ADD CONSTRAINT orders_acquisition_actor_snapshot_check
        CHECK (acquisition_actor_snapshot IN ('seller','rinovyx_agent','rinovyx_platform','unverified'));

    CREATE FUNCTION public.rinovyx_guard_customer_acquisition_provenance()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        -- Never trust values supplied by seller/customer API payloads.
        NEW.acquisition_class := 'unknown';
        NEW.acquisition_channel := NULL;
        NEW.acquisition_evidence_id := NULL;
        NEW.acquisition_recorded_at := NULL;
        NEW.acquisition_actor := 'unverified';
      ELSIF ROW(NEW.acquisition_class, NEW.acquisition_channel,
                NEW.acquisition_evidence_id, NEW.acquisition_recorded_at,
                NEW.acquisition_actor)
            IS DISTINCT FROM
            ROW(OLD.acquisition_class, OLD.acquisition_channel,
                OLD.acquisition_evidence_id, OLD.acquisition_recorded_at,
                OLD.acquisition_actor) THEN
        IF current_user = session_user THEN
          RAISE EXCEPTION 'Customer acquisition provenance is immutable outside trusted attribution workflow'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_customer_acquisition_provenance_guard
      BEFORE INSERT OR UPDATE ON public.customers
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_guard_customer_acquisition_provenance();

    CREATE FUNCTION public.rinovyx_record_seller_campaign_acquisition(
      requested_tenant_id text,
      requested_customer_id uuid,
      requested_campaign_id uuid
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE campaign_channel varchar(32);
    BEGIN
      IF requested_tenant_id IS NULL OR requested_customer_id IS NULL OR requested_campaign_id IS NULL THEN
        RETURN false;
      END IF;

      SELECT campaign.channel INTO campaign_channel
        FROM public.marketing_campaigns campaign
        JOIN public.customers customer
          ON customer.tenant_id = campaign.tenant_id
         AND customer.campaign_id = campaign.campaign_id
       WHERE campaign.tenant_id = requested_tenant_id
         AND campaign.campaign_id = requested_campaign_id
         AND customer.customer_id = requested_customer_id
         AND campaign.status = 'active'
         AND (campaign.starts_at IS NULL OR campaign.starts_at <= clock_timestamp())
         AND (campaign.ends_at IS NULL OR campaign.ends_at > clock_timestamp())
       FOR SHARE OF campaign, customer;

      IF campaign_channel IS NULL THEN RETURN false; END IF;

      UPDATE public.customers
         SET acquisition_class = 'seller_owned_channel',
             acquisition_channel = campaign_channel,
             acquisition_evidence_id = requested_campaign_id,
             acquisition_recorded_at = clock_timestamp(),
             acquisition_actor = 'seller',
             updated_at = clock_timestamp()
       WHERE tenant_id = requested_tenant_id
         AND customer_id = requested_customer_id
         AND campaign_id = requested_campaign_id;

      RETURN FOUND;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_snapshot_order_acquisition_provenance()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE customer_row record;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        NEW.acquisition_class_snapshot := 'unknown';
        NEW.acquisition_channel_snapshot := NULL;
        NEW.acquisition_evidence_id_snapshot := NULL;
        NEW.acquisition_recorded_at_snapshot := NULL;
        NEW.acquisition_actor_snapshot := 'unverified';
        IF NEW.customer_id IS NOT NULL THEN
          SELECT acquisition_class, acquisition_channel, acquisition_evidence_id,
                 acquisition_recorded_at, acquisition_actor
            INTO customer_row
            FROM public.customers
           WHERE tenant_id = NEW.tenant_id AND customer_id = NEW.customer_id;
          IF FOUND THEN
            NEW.acquisition_class_snapshot := customer_row.acquisition_class;
            NEW.acquisition_channel_snapshot := customer_row.acquisition_channel;
            NEW.acquisition_evidence_id_snapshot := customer_row.acquisition_evidence_id;
            NEW.acquisition_recorded_at_snapshot := customer_row.acquisition_recorded_at;
            NEW.acquisition_actor_snapshot := customer_row.acquisition_actor;
          END IF;
        END IF;
      ELSIF ROW(NEW.acquisition_class_snapshot, NEW.acquisition_channel_snapshot,
                NEW.acquisition_evidence_id_snapshot, NEW.acquisition_recorded_at_snapshot,
                NEW.acquisition_actor_snapshot)
            IS DISTINCT FROM
            ROW(OLD.acquisition_class_snapshot, OLD.acquisition_channel_snapshot,
                OLD.acquisition_evidence_id_snapshot, OLD.acquisition_recorded_at_snapshot,
                OLD.acquisition_actor_snapshot) THEN
        RAISE EXCEPTION 'Order acquisition provenance snapshot is immutable'
          USING ERRCODE = '23514';
      ELSIF OLD.status = 'draft' AND NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
        -- Rebind only while draft; the final order snapshot freezes on confirmation.
        NEW.acquisition_class_snapshot := 'unknown';
        NEW.acquisition_channel_snapshot := NULL;
        NEW.acquisition_evidence_id_snapshot := NULL;
        NEW.acquisition_recorded_at_snapshot := NULL;
        NEW.acquisition_actor_snapshot := 'unverified';
        IF NEW.customer_id IS NOT NULL THEN
          SELECT acquisition_class, acquisition_channel, acquisition_evidence_id,
                 acquisition_recorded_at, acquisition_actor
            INTO customer_row
            FROM public.customers
           WHERE tenant_id = NEW.tenant_id AND customer_id = NEW.customer_id;
          IF FOUND THEN
            NEW.acquisition_class_snapshot := customer_row.acquisition_class;
            NEW.acquisition_channel_snapshot := customer_row.acquisition_channel;
            NEW.acquisition_evidence_id_snapshot := customer_row.acquisition_evidence_id;
            NEW.acquisition_recorded_at_snapshot := customer_row.acquisition_recorded_at;
            NEW.acquisition_actor_snapshot := customer_row.acquisition_actor;
          END IF;
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_order_acquisition_provenance_snapshot
      BEFORE INSERT OR UPDATE ON public.orders
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_snapshot_order_acquisition_provenance();

    REVOKE ALL ON FUNCTION public.rinovyx_guard_customer_acquisition_provenance() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_snapshot_order_acquisition_provenance() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 076 is forward-only to preserve acquisition provenance and order snapshots.');
};
