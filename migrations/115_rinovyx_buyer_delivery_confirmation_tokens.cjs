exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(
  requested_order_id uuid,
  requested_idempotency_key text,
  requested_token_hash bytea
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $function$
DECLARE
  target_tenant_id uuid;
  issued boolean;
BEGIN
  IF requested_order_id IS NULL
     OR requested_idempotency_key IS NULL
     OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
     OR requested_token_hash IS NULL
     OR octet_length(requested_token_hash) <> 32 THEN
    RETURN false;
  END IF;

  SELECT intent.tenant_id
  INTO target_tenant_id
  FROM public.rinovyx_public_storefront_order_intents AS intent
  JOIN public.orders AS order_record
    ON order_record.tenant_id = intent.tenant_id
   AND order_record.order_id = intent.order_id
  WHERE intent.order_id = requested_order_id
    AND intent.idempotency_key = requested_idempotency_key
    AND order_record.order_origin = 'storefront'
  FOR UPDATE OF intent, order_record;

  IF target_tenant_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.rinovyx_public_order_receipt_confirmations (
    tenant_id,
    order_id,
    token_hash,
    expires_at
  )
  VALUES (
    target_tenant_id,
    requested_order_id,
    requested_token_hash,
    clock_timestamp() + interval '180 days'
  )
  ON CONFLICT (tenant_id, order_id)
  DO UPDATE SET
    token_hash = EXCLUDED.token_hash,
    expires_at = EXCLUDED.expires_at
  WHERE public.rinovyx_public_order_receipt_confirmations.confirmed_at IS NULL
  RETURNING true INTO issued;

  IF issued IS NULL THEN
    SELECT confirmation.token_hash = requested_token_hash
    INTO issued
    FROM public.rinovyx_public_order_receipt_confirmations AS confirmation
    WHERE confirmation.tenant_id = target_tenant_id
      AND confirmation.order_id = requested_order_id;
  END IF;

  RETURN COALESCE(issued, false);
END;
$function$;

REVOKE ALL ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid, text, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid, text, bytea) TO infinyx_app;
COMMENT ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid, text, bytea) IS
  'Stores only a SHA-256 digest for an order-bound buyer delivery-confirmation bearer token. Does not confirm delivery or authorize settlement.';
`);

exports.down = pgm => pgm.sql(`
DROP FUNCTION IF EXISTS public.rinovyx_issue_buyer_delivery_confirmation(uuid, text, bytea);
`);
