exports.shorthands = undefined;

/**
 * Correct direct-call refund idempotency under concurrent PostgreSQL transactions.
 * Preserve migration 135 history: replace the function in a forward-only migration.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_complete_manual_refund(uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_refund_order_executor') THEN
      RAISE EXCEPTION 'Manual refund completion function is missing';
    END IF;
  END;
  $preflight$;

  GRANT infinyx_platform_refund_order_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_platform_refund_order_executor;
  SET LOCAL ROLE infinyx_platform_refund_order_executor;

  CREATE OR REPLACE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,p_evidence_review_id uuid,p_tenant_id text,p_order_id uuid,
    p_refund_reference text,p_object_key text,p_content_type text,p_size_bytes integer,
    p_sha256 text,p_bank_transaction_id text,p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,p_transfer_reference text,p_amount_minor_units bigint,
    p_currency_code text,p_review_reason text,p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public SET row_security = off
  AS $function$
  DECLARE snapshot_row record; initiated_amount bigint; existing_row record;
          confirmed_beneficiary text; completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key !~ ('^refund-evidence/'||p_evidence_review_id::text||'/[a-f0-9]{64}$')
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880 OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp()+interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^(masked|bankref):[A-Za-z0-9._-]{4,96}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{32,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts s
         JOIN public.user_account_security a ON a.user_id=s.user_id
         JOIN public.platform_staff_role_assignments r ON r.user_id=s.user_id AND r.revoked_at IS NULL
         JOIN public.platform_role_permissions p ON p.role_key=r.role_key
         WHERE s.user_id=p_actor_user_id AND s.status='active' AND a.status='active'
           AND p.permission_key='platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    -- Serialize direct database callers by order first, then by tenant-scoped
    -- idempotency key. This makes retries observe the committed first attempt.
    PERFORM 1 FROM public.orders
     WHERE tenant_id=p_tenant_id AND order_id=p_order_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_tenant_id || ':' || p_idempotency_key, 0)
    );

    SELECT * INTO existing_row FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id=p_tenant_id AND idempotency_key=p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id=p_evidence_review_id AND existing_row.order_id=p_order_id
         AND existing_row.refund_reference=p_refund_reference AND existing_row.object_key=p_object_key
         AND existing_row.content_type=p_content_type AND existing_row.size_bytes=p_size_bytes
         AND existing_row.sha256=p_sha256 AND existing_row.bank_transaction_id=p_bank_transaction_id
         AND existing_row.bank_settled_at=p_bank_settled_at
         AND existing_row.beneficiary_account_ref=p_beneficiary_account_ref
         AND existing_row.transfer_reference=p_transfer_reference
         AND existing_row.amount_minor_units=p_amount_minor_units
         AND existing_row.currency_code=p_currency_code
         AND existing_row.review_reason=btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund completion idempotency key reused for different data' USING ERRCODE = '23505';
    END IF;

    PERFORM set_config('app.tenant_id',p_tenant_id,true);
    SELECT deposit_minor_units,currency_code INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id=p_tenant_id AND order_id=p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code IS DISTINCT FROM p_currency_code
       OR snapshot_row.deposit_minor_units IS DISTINCT FROM p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;
    SELECT amount_minor_units INTO initiated_amount FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id=p_tenant_id AND order_id=p_order_id
       AND event_type='refund_initiated' AND refund_reference=p_refund_reference;
    IF NOT FOUND OR initiated_amount IS DISTINCT FROM p_amount_minor_units OR EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id=p_tenant_id AND order_id=p_order_id
         AND event_type='refund_completed' AND refund_reference=p_refund_reference
    ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;
    SELECT beneficiary_account_ref INTO confirmed_beneficiary
      FROM public.rinovyx_refund_beneficiary_confirmations
     WHERE tenant_id=p_tenant_id AND order_id=p_order_id AND refund_reference=p_refund_reference;
    IF NOT FOUND OR confirmed_beneficiary IS DISTINCT FROM p_beneficiary_account_ref THEN
      RETURN jsonb_build_object('kind','refund_beneficiary_unconfirmed');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews(
      evidence_review_id,tenant_id,order_id,refund_reference,object_key,content_type,
      size_bytes,sha256,bank_transaction_id,bank_settled_at,beneficiary_account_ref,
      transfer_reference,amount_minor_units,currency_code,reviewer_user_id,review_reason,idempotency_key
    ) VALUES (
      p_evidence_review_id,p_tenant_id,p_order_id,p_refund_reference,p_object_key,p_content_type,
      p_size_bytes,p_sha256,p_bank_transaction_id,p_bank_settled_at,p_beneficiary_account_ref,
      p_transfer_reference,p_amount_minor_units,p_currency_code,p_actor_user_id,btrim(p_review_reason),p_idempotency_key
    );
    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events(
      event_id,tenant_id,order_id,event_type,idempotency_key,refund_reference,
      amount_minor_units,actor_type,actor_user_id,occurred_at
    ) VALUES (
      completed_event_id,p_tenant_id,p_order_id,'refund_completed',
      'manual-refund-completed:'||p_evidence_review_id::text,p_refund_reference,
      p_amount_minor_units,'admin',p_actor_user_id,clock_timestamp()
    );
    INSERT INTO public.security_audit_events(
      event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
      resource_type,resource_id,reason_code,occurred_at
    ) VALUES (
      gen_random_uuid(),'privileged.action','succeeded',p_evidence_review_id,p_actor_user_id,
      p_tenant_id,'rinovyx.refund',p_refund_reference,
      'manual_refund_completed_after_bank_evidence_review',clock_timestamp()
    );
    RETURN jsonb_build_object('kind','completed','evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id);
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text) TO infinyx_app;

  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_refund_order_executor;
  REVOKE SET OPTION FOR infinyx_platform_refund_order_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 139 is forward-only to preserve refund idempotency semantics.');
};
