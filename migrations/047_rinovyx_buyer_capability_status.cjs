exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_buyer_checkout_status(p_token_hash bytea)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
        RETURN NULL;
      END IF;
      SELECT jsonb_build_object(
        'checkoutId', c.checkout_id,
        'status', c.payment_status,
        'expiresAt', c.buyer_access_expires_at,
        'orderSummary', c.order_summary,
        'disclosureVersion', c.disclosure_version,
        'paymentInstruction', jsonb_build_object(
          'beneficiaryName', i.beneficiary_name,
          'iban', i.iban,
          'bankName', i.bank_name,
          'version', i.version
        ),
        'createdAt', c.created_at
      )
      INTO result
      FROM public.rinovyx_buyer_checkouts c
      JOIN public.rinovyx_seller_payment_instructions i
        ON i.tenant_id=c.tenant_id
       AND i.payment_instruction_id=c.payment_instruction_id
       AND i.version=c.payment_instruction_version
      WHERE c.buyer_access_token_hash=p_token_hash
        AND c.buyer_access_revoked_at IS NULL
        AND c.buyer_access_expires_at > clock_timestamp()
      LIMIT 1;
      RETURN result;
    END;
    $function$;

    ALTER FUNCTION public.rinovyx_buyer_checkout_status(bytea)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.rinovyx_buyer_checkout_status(bytea) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_buyer_checkout_status(bytea) FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 047 is forward-only; buyer access and financial history must not be destructively rolled back.');
};
