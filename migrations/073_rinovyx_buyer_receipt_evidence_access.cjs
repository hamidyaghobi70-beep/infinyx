exports.shorthands = undefined;

/**
 * Buyer-token-scoped read access to private receipt evidence.
 * The function returns only evidence for the order bound to the unexpired
 * buyer confirmation token. The object key is consumed server-side only.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_get_buyer_receipt_evidence(
      requested_token_hash bytea,
      requested_evidence_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE evidence_result jsonb;
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
         OR requested_evidence_id IS NULL THEN
        RETURN NULL;
      END IF;

      SELECT jsonb_build_object(
        'evidenceId', evidence.evidence_id,
        'objectKey', evidence.object_key,
        'status', evidence.evidence_status,
        'contentType', evidence.content_type,
        'byteSize', evidence.byte_size,
        'submittedAt', evidence.submitted_at,
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'eventType', history.event_type,
            'occurredAt', history.occurred_at
          ) ORDER BY history.occurred_at ASC, history.event_id ASC)
          FROM public.rinovyx_private_buyer_receipt_evidence_history history
          WHERE history.evidence_id = evidence.evidence_id
            AND history.tenant_id = evidence.tenant_id
            AND history.order_id = evidence.order_id
        ), '[]'::jsonb)
      )
      INTO evidence_result
      FROM public.rinovyx_public_order_receipt_confirmations confirmation
      JOIN public.orders orders
        ON orders.tenant_id = confirmation.tenant_id
       AND orders.order_id = confirmation.order_id
      JOIN public.rinovyx_private_buyer_receipt_evidence evidence
        ON evidence.tenant_id = orders.tenant_id
       AND evidence.order_id = orders.order_id
      WHERE confirmation.token_hash = requested_token_hash
        AND confirmation.expires_at > clock_timestamp()
        AND orders.order_origin = 'storefront'
        AND evidence.evidence_id = requested_evidence_id;

      RETURN evidence_result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_receipt_evidence(bytea, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_receipt_evidence(bytea, uuid) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 073 is forward-only to preserve buyer receipt evidence access history.');
};
