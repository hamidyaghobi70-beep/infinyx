exports.shorthands = undefined;

/**
 * Seller-invite conversion attribution.
 * Stores only the referrer, referred tenant and link evidence; no reward or payout.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE UNIQUE INDEX rinovyx_seller_invite_code_global_unique
      ON public.rinovyx_growth_links (link_code)
      WHERE link_kind = 'seller_invite' AND channel = 'seller_referral';

    CREATE TABLE public.rinovyx_seller_referral_conversions (
      conversion_id uuid PRIMARY KEY,
      referrer_tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      referred_tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      link_id uuid NOT NULL,
      referrer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      referred_owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      converted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_seller_referral_not_self CHECK (
        referrer_user_id <> referred_owner_user_id AND referrer_tenant_id <> referred_tenant_id
      ),
      CONSTRAINT rinovyx_seller_referral_referred_unique UNIQUE (referred_tenant_id),
      CONSTRAINT rinovyx_seller_referral_link_fk
        FOREIGN KEY (referrer_tenant_id, link_id)
        REFERENCES public.rinovyx_growth_links(tenant_id, link_id) ON DELETE RESTRICT
    );

    CREATE INDEX rinovyx_seller_referral_referrer_history_idx
      ON public.rinovyx_seller_referral_conversions (referrer_tenant_id, converted_at DESC);

    CREATE FUNCTION public.reject_rinovyx_seller_referral_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX seller referral conversions are append-only'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_seller_referral_conversions_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_seller_referral_conversions
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_seller_referral_mutation();

    ALTER TABLE public.rinovyx_seller_referral_conversions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_seller_referral_conversions FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_seller_referral_referrer_scope
      ON public.rinovyx_seller_referral_conversions
      USING (referrer_tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (referrer_tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_seller_referral_conversions FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_seller_referral_conversions TO infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_referral_mutation() FROM PUBLIC;

    CREATE FUNCTION public.rinovyx_record_seller_referral_signup(
      requested_code varchar,
      requested_referred_tenant_id text,
      requested_referred_owner_user_id uuid
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      referral record;
      inserted_count integer;
    BEGIN
      IF requested_code IS NULL OR requested_code !~ '^[A-F0-9]{16,24}$'
         OR requested_referred_tenant_id IS NULL
         OR requested_referred_owner_user_id IS NULL THEN
        RETURN false;
      END IF;

      SELECT link.link_id, link.tenant_id, link.referrer_user_id
        INTO referral
        FROM public.rinovyx_growth_links link
        JOIN public.tenants store ON store.id = link.tenant_id
       WHERE link.link_code = requested_code
         AND link.link_kind = 'seller_invite'
         AND link.channel = 'seller_referral'
         AND link.referrer_user_id IS NOT NULL
         AND link.disabled_at IS NULL
         AND (link.expires_at IS NULL OR link.expires_at > clock_timestamp())
         AND store.storefront_status = 'published'
       LIMIT 1;

      IF NOT FOUND OR referral.referrer_user_id = requested_referred_owner_user_id
         OR referral.tenant_id = requested_referred_tenant_id THEN
        RETURN false;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id = requested_referred_tenant_id
           AND membership.internal_user_id = requested_referred_owner_user_id
           AND membership.role = 'owner'
           AND membership.status = 'active'
      ) THEN
        RETURN false;
      END IF;

      INSERT INTO public.rinovyx_seller_referral_conversions
        (conversion_id, referrer_tenant_id, referred_tenant_id, link_id,
         referrer_user_id, referred_owner_user_id)
      VALUES
        (gen_random_uuid(), referral.tenant_id, requested_referred_tenant_id,
         referral.link_id, referral.referrer_user_id, requested_referred_owner_user_id)
      ON CONFLICT (referred_tenant_id) DO NOTHING;

      GET DIAGNOSTICS inserted_count = ROW_COUNT;
      RETURN inserted_count = 1;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_record_seller_referral_signup(varchar, text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_referral_signup(varchar, text, uuid) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 063 is forward-only to preserve seller referral attribution evidence.');
};
