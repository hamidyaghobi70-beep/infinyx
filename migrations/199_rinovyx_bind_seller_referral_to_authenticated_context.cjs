exports.shorthands = undefined;

/**
 * Bind seller-referral attribution to the authenticated tenant-creation
 * transaction. The original function validated the supplied owner against
 * membership, but did not bind that owner and tenant to the caller context.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_record_seller_referral_signup(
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
    context_user_id uuid;
    context_tenant_id text;
  BEGIN
    BEGIN
      context_user_id := NULLIF(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN false;
    END;
    context_tenant_id := NULLIF(current_setting('app.tenant_id', true), '');

    IF requested_code IS NULL OR requested_code !~ '^[A-F0-9]{16,24}$'
       OR requested_referred_tenant_id IS NULL
       OR requested_referred_owner_user_id IS NULL
       OR context_user_id IS DISTINCT FROM requested_referred_owner_user_id
       OR context_tenant_id IS DISTINCT FROM requested_referred_tenant_id THEN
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

exports.down = () => {
  throw new Error('Migration 199 is forward-only to preserve authenticated seller referral attribution.');
};
