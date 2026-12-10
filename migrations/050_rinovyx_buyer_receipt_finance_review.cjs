exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION public.guard_rinovyx_buyer_checkout_snapshot()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF (NEW.tenant_id, NEW.order_id, NEW.buyer_access_token_hash, NEW.buyer_access_expires_at, NEW.buyer_name,
          NEW.buyer_phone, NEW.buyer_email, NEW.disclosure_version,
          NEW.disclosure_content_sha256, NEW.order_summary, NEW.order_summary_sha256,
          NEW.acknowledged_at, NEW.payment_instruction_id, NEW.payment_instruction_version)
         IS DISTINCT FROM
         (OLD.tenant_id, OLD.order_id, OLD.buyer_access_token_hash, OLD.buyer_access_expires_at, OLD.buyer_name,
          OLD.buyer_phone, OLD.buyer_email, OLD.disclosure_version,
          OLD.disclosure_content_sha256, OLD.order_summary, OLD.order_summary_sha256,
          OLD.acknowledged_at, OLD.payment_instruction_id, OLD.payment_instruction_version) THEN
        RAISE EXCEPTION 'Buyer checkout terms and acknowledgement snapshot are immutable';
      END IF;
      IF OLD.buyer_access_revoked_at IS NOT NULL
         AND NEW.buyer_access_revoked_at IS DISTINCT FROM OLD.buyer_access_revoked_at THEN
        RAISE EXCEPTION 'Buyer access revocation is immutable';
      END IF;
      IF NOT (
        (OLD.payment_status = 'awaiting_payment' AND NEW.payment_status IN ('receipt_submitted','rejected'))
        OR (OLD.payment_status = 'receipt_submitted' AND NEW.payment_status IN ('under_finance_review','rejected'))
        OR (OLD.payment_status = 'under_finance_review' AND NEW.payment_status IN ('verified','rejected','disputed'))
        OR (OLD.payment_status = 'disputed' AND NEW.payment_status IN ('verified','rejected','reversed'))
        OR (OLD.payment_status = 'verified' AND NEW.payment_status = 'reversed')
        OR (OLD.payment_status = 'rejected' AND NEW.payment_status = 'awaiting_payment')
        OR OLD.payment_status = NEW.payment_status
      ) THEN
        RAISE EXCEPTION 'Invalid buyer payment state transition';
      END IF;
      RETURN NEW;
    END;
    $function$;


    GRANT SELECT ON public.rinovyx_buyer_payment_receipts,
      public.rinovyx_buyer_payment_review_events TO infinyx_rinovyx_buyer_executor;

    CREATE OR REPLACE FUNCTION public.rinovyx_buyer_checkout_status(p_token_hash bytea)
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
        'receipt', (
          SELECT jsonb_build_object(
            'status', r.review_state,
            'submittedAt', r.submitted_at,
            'rejectionReason', rejection.explanation
          )
          FROM public.rinovyx_buyer_payment_receipts r
          LEFT JOIN LATERAL (
            SELECT event.explanation
              FROM public.rinovyx_buyer_payment_review_events event
             WHERE event.tenant_id=r.tenant_id
               AND event.receipt_id=r.receipt_id
               AND event.action='rejected'
             ORDER BY event.occurred_at DESC
             LIMIT 1
          ) rejection ON true
          WHERE r.tenant_id=c.tenant_id AND r.checkout_id=c.checkout_id
          ORDER BY r.submitted_at DESC
          LIMIT 1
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
      OWNER TO infinyx_rinovyx_buyer_executor;

    GRANT UPDATE (review_state) ON public.rinovyx_buyer_payment_receipts
      TO infinyx_platform_finance_executor;
    GRANT UPDATE (payment_status, updated_at) ON public.rinovyx_buyer_checkouts
      TO infinyx_platform_finance_executor;
    GRANT INSERT ON public.rinovyx_buyer_payment_review_events
      TO infinyx_platform_finance_executor;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
      queue_correlation_id uuid := gen_random_uuid();
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;

      SELECT COALESCE(jsonb_agg(item ORDER BY submitted_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'receiptId', r.receipt_id,
            'checkoutId', c.checkout_id,
            'tenantId', r.tenant_id,
            'orderId', c.order_id,
            'buyerName', c.buyer_name,
            'buyerPhone', c.buyer_phone,
            'orderSummary', c.order_summary,
            'paymentStatus', c.payment_status,
            'beneficiaryName', i.beneficiary_name,
            'iban', i.iban,
            'bankName', i.bank_name,
            'mimeType', r.detected_mime,
            'byteSize', r.byte_size,
            'submittedAt', r.submitted_at,
            'reviewState', r.review_state
          ) AS item, r.submitted_at
          FROM public.rinovyx_buyer_payment_receipts r
          JOIN public.rinovyx_buyer_checkouts c
            ON c.tenant_id=r.tenant_id AND c.checkout_id=r.checkout_id
          JOIN public.rinovyx_seller_payment_instructions i
            ON i.tenant_id=c.tenant_id
           AND i.payment_instruction_id=c.payment_instruction_id
           AND i.version=c.payment_instruction_version
          WHERE r.upload_state='clean'
            AND r.review_state IN ('submitted','under_review')
          ORDER BY r.submitted_at ASC
          LIMIT 500
        ) pending;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      SELECT gen_random_uuid(),'privileged.action','succeeded',queue_correlation_id,
             p_actor_user_id,r.tenant_id,'platform.finance.buyer_receipt_queue',
             r.receipt_id::text,'evidence_queue_read',clock_timestamp()
        FROM public.rinovyx_buyer_payment_receipts r
        JOIN public.rinovyx_buyer_checkouts c
          ON c.tenant_id=r.tenant_id AND c.checkout_id=r.checkout_id
       WHERE r.upload_state='clean'
         AND r.review_state IN ('submitted','under_review')
       ORDER BY r.submitted_at ASC
       LIMIT 500;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid
    ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;

      SELECT jsonb_build_object(
        'objectKey', object_key, 'mimeType', detected_mime, 'byteSize', byte_size
      ) INTO result
        FROM public.rinovyx_buyer_payment_receipts
       WHERE receipt_id=p_receipt_id AND upload_state='clean'
         AND review_state IN ('submitted','under_review','verified','disputed','reversed');
      IF result IS NULL THEN RETURN NULL; END IF;

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      SELECT gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
             p_actor_user_id,tenant_id,'platform.finance.buyer_receipt_content',
             p_receipt_id::text,'evidence_access',clock_timestamp()
        FROM public.rinovyx_buyer_payment_receipts WHERE receipt_id=p_receipt_id;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid,
      p_decision text, p_reason text DEFAULT NULL, p_correlation_id uuid DEFAULT NULL
    ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
      now_at timestamptz := clock_timestamp();
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_correlation_id IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT r.receipt_id, r.tenant_id, r.checkout_id, r.review_state,
             r.upload_state, r.object_key, c.payment_status
        INTO target
        FROM public.rinovyx_buyer_payment_receipts r
        JOIN public.rinovyx_buyer_checkouts c
          ON c.tenant_id=r.tenant_id AND c.checkout_id=r.checkout_id
       WHERE r.receipt_id=p_receipt_id
       FOR UPDATE OF r,c;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.upload_state <> 'clean'
         OR target.review_state NOT IN ('submitted','under_review')
         OR target.payment_status NOT IN ('receipt_submitted','under_finance_review') THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.review_state);
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=target.tenant_id
           AND membership.user_id=p_actor_user_id::text
           AND membership.status IN ('active','suspended')
      ) THEN
        RETURN jsonb_build_object('kind','actor_conflict');
      END IF;

      IF p_decision='verify' THEN
        IF target.review_state='submitted' THEN
          UPDATE public.rinovyx_buyer_payment_receipts
             SET review_state='under_review' WHERE receipt_id=p_receipt_id;
          INSERT INTO public.rinovyx_buyer_payment_review_events
            (review_event_id,tenant_id,checkout_id,receipt_id,actor_user_id,actor_kind,action,
             reason_code,explanation,evidence_reference,correlation_id,occurred_at)
          VALUES
            (gen_random_uuid(),target.tenant_id,target.checkout_id,p_receipt_id,
             p_actor_user_id,'platform','review_started',NULL,NULL,target.object_key,
             p_correlation_id,now_at);
        END IF;
        UPDATE public.rinovyx_buyer_payment_receipts
           SET review_state='verified' WHERE receipt_id=p_receipt_id;
        UPDATE public.rinovyx_buyer_checkouts
           SET payment_status='under_finance_review', updated_at=now_at
         WHERE checkout_id=target.checkout_id AND payment_status='receipt_submitted';
        UPDATE public.rinovyx_buyer_checkouts
           SET payment_status='verified', updated_at=now_at
         WHERE checkout_id=target.checkout_id AND payment_status='under_finance_review';
      ELSE
        UPDATE public.rinovyx_buyer_payment_receipts
           SET review_state='rejected' WHERE receipt_id=p_receipt_id;
        UPDATE public.rinovyx_buyer_checkouts
           SET payment_status='rejected', updated_at=now_at
         WHERE checkout_id=target.checkout_id
           AND payment_status IN ('receipt_submitted','under_finance_review');
        INSERT INTO public.rinovyx_buyer_payment_review_events
          (review_event_id,tenant_id,checkout_id,receipt_id,actor_user_id,actor_kind,action,
           reason_code,explanation,evidence_reference,correlation_id,occurred_at)
        VALUES
          (gen_random_uuid(),target.tenant_id,target.checkout_id,p_receipt_id,
           p_actor_user_id,'platform','rejected','finance_rejected',btrim(p_reason),
           target.object_key,p_correlation_id,now_at);
      END IF;

      IF p_decision='verify' THEN
        INSERT INTO public.rinovyx_buyer_payment_review_events
          (review_event_id,tenant_id,checkout_id,receipt_id,actor_user_id,actor_kind,action,
           reason_code,evidence_reference,correlation_id,occurred_at)
        VALUES
          (gen_random_uuid(),target.tenant_id,target.checkout_id,p_receipt_id,
           p_actor_user_id,'platform','verified','finance_verified',target.object_key,
           p_correlation_id,now_at);
      END IF;

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',p_correlation_id,
         p_actor_user_id,target.tenant_id,'platform.finance.buyer_receipt',
         p_receipt_id::text,p_decision,now_at);
      RETURN jsonb_build_object('kind',p_decision,'paymentStatus',
        CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid,uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid)
      OWNER TO infinyx_platform_finance_executor;

    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid) TO infinyx_app;

    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid) FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 050 is forward-only; buyer payment evidence and finance decisions must not be destructively rolled back.');
};
