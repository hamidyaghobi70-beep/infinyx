exports.shorthands = undefined;

/**
 * Enforces recipient-side evidence review before a manual refund can enter
 * the append-only deposit ledger. No bank transfer is initiated here.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NOT NULL THEN
      RAISE EXCEPTION 'Refund evidence review table already exists; refusing unknown schema';
    END IF;
    IF to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
       OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
       OR to_regclass('public.rinovyx_financial_journal_batches') IS NULL
       OR to_regclass('public.platform_role_permissions') IS NULL
       OR to_regclass('public.security_audit_events') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_platform_finance_executor') THEN
      RAISE EXCEPTION 'Required finance ledger, accounting, authorization or executor role is missing';
    END IF;
  END;
  $preflight$;

  INSERT INTO public.platform_roles(role_key, description)
  VALUES ('platform_finance_refund_operator', 'Authorized manual refund evidence review and completion')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.platform_role_permissions(role_key, permission_key)
  VALUES ('platform_finance_refund_operator', 'platform.finance.refund.complete')
  ON CONFLICT DO NOTHING;

  CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
    p_actor_user_id uuid,
    p_permission text,
    p_reason_code text
  ) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_permission NOT IN (
         'platform.finance.settlement.read',
         'platform.finance.payment.read',
         'platform.finance.payment.verify',
         'platform.finance.payment.reject',
         'platform.finance.refund.complete',
         'platform.access.manage',
         'platform.security.audit.read',
         'platform.customer.case.read',
         'platform.purchase.notification.read'
       )
       OR p_reason_code NOT IN ('account_inactive', 'permission_missing', 'policy_rejected') THEN
      RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'authorization.denied', 'denied', gen_random_uuid(),
       p_actor_user_id, NULL, 'platform.authorization',
       p_permission, p_reason_code, clock_timestamp());
  END;
  $function$;

  CREATE TABLE public.rinovyx_refund_beneficiary_confirmations (
    confirmation_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_record_manual_refund_beneficiary(
    p_actor_user_id uuid,
    p_confirmation_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_beneficiary_account_ref text,
    p_confirmation_method text,
    p_buyer_confirmation_ref text,
    p_confirmation_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_confirmation_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    beneficiary_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    SELECT beneficiary_account_ref INTO beneficiary_row
      FROM public.rinovyx_refund_beneficiary_confirmations
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR beneficiary_row.beneficiary_account_ref IS DISTINCT FROM p_beneficiary_account_ref THEN
      RETURN jsonb_build_object('kind','refund_beneficiary_unconfirmed');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_record_manual_refund_beneficiary(uuid,uuid,text,uuid,text,text,text,text,text,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_record_manual_refund_beneficiary(uuid,uuid,text,uuid,text,text,text,text,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_record_manual_refund_beneficiary(uuid,uuid,text,uuid,text,text,text,text,text,text) TO infinyx_app;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON TABLE public.rinovyx_refund_beneficiary_confirmations IS
    'Append-only buyer refund destination confirmation captured by an authorized finance operator from a verified customer channel.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_method varchar(32) NOT NULL
      CHECK (confirmation_method IN ('authenticated_portal','verified_support_call','verified_email')),
    buyer_confirmation_ref varchar(128) NOT NULL
      CHECK (buyer_confirmation_ref ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_reason varchar(500) NOT NULL
      CHECK (length(btrim(confirmation_reason)) BETWEEN 8 AND 500),
    confirmed_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, refund_reference),
    UNIQUE (tenant_id, idempotency_key)
  );

  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_beneficiary_confirmations FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_beneficiary_confirmations TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund beneficiary confirmations are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_beneficiary_confirmation_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_beneficiary_confirmations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation();

  CREATE TABLE public.rinovyx_refund_bank_evidence_reviews (
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};

       OR p_beneficiary_account_ref IS NULL OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_method varchar(32) NOT NULL
      CHECK (confirmation_method IN ('authenticated_portal','verified_support_call','verified_email')),
    buyer_confirmation_ref varchar(128) NOT NULL
      CHECK (buyer_confirmation_ref ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_reason varchar(500) NOT NULL
      CHECK (length(btrim(confirmation_reason)) BETWEEN 8 AND 500),
    confirmed_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, refund_reference),
    UNIQUE (tenant_id, idempotency_key)
  );

  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_beneficiary_confirmations FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_beneficiary_confirmations TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund beneficiary confirmations are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_beneficiary_confirmation_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_beneficiary_confirmations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation();

  CREATE TABLE public.rinovyx_refund_bank_evidence_reviews (
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};

       OR p_confirmation_method NOT IN ('authenticated_portal','verified_support_call','verified_email')
       OR p_buyer_confirmation_ref IS NULL OR p_buyer_confirmation_ref !~ '^[A-Za-z0-9._:-]{8,128}
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_method varchar(32) NOT NULL
      CHECK (confirmation_method IN ('authenticated_portal','verified_support_call','verified_email')),
    buyer_confirmation_ref varchar(128) NOT NULL
      CHECK (buyer_confirmation_ref ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_reason varchar(500) NOT NULL
      CHECK (length(btrim(confirmation_reason)) BETWEEN 8 AND 500),
    confirmed_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, refund_reference),
    UNIQUE (tenant_id, idempotency_key)
  );

  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_beneficiary_confirmations FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_beneficiary_confirmations TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund beneficiary confirmations are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_beneficiary_confirmation_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_beneficiary_confirmations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation();

  CREATE TABLE public.rinovyx_refund_bank_evidence_reviews (
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};

       OR p_confirmation_reason IS NULL OR length(btrim(p_confirmation_reason)) NOT BETWEEN 8 AND 500
       OR p_confirmation_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_method varchar(32) NOT NULL
      CHECK (confirmation_method IN ('authenticated_portal','verified_support_call','verified_email')),
    buyer_confirmation_ref varchar(128) NOT NULL
      CHECK (buyer_confirmation_ref ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_reason varchar(500) NOT NULL
      CHECK (length(btrim(confirmation_reason)) BETWEEN 8 AND 500),
    confirmed_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, refund_reference),
    UNIQUE (tenant_id, idempotency_key)
  );

  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_beneficiary_confirmations FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_beneficiary_confirmations TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund beneficiary confirmations are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_beneficiary_confirmation_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_beneficiary_confirmations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation();

  CREATE TABLE public.rinovyx_refund_bank_evidence_reviews (
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};

       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund beneficiary confirmation denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_beneficiary_confirmations
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.confirmation_id = p_confirmation_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.confirmation_method = p_confirmation_method
         AND existing_row.buyer_confirmation_ref = p_buyer_confirmation_ref
         AND existing_row.confirmation_reason = btrim(p_confirmation_reason) THEN
        RETURN jsonb_build_object('kind','already_confirmed','confirmationId',existing_row.confirmation_id);
      END IF;
      RAISE EXCEPTION 'Refund beneficiary idempotency key was reused for different data'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    SELECT amount_minor_units INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated' AND refund_reference = p_refund_reference;
    IF NOT FOUND OR snapshot_row.deposit_minor_units IS DISTINCT FROM initiated_row.amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed' AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_beneficiary_confirmations (
      confirmation_id, tenant_id, order_id, refund_reference, beneficiary_account_ref,
      confirmation_method, buyer_confirmation_ref, confirmation_reason,
      confirmed_by_user_id, idempotency_key
    ) VALUES (
      p_confirmation_id, p_tenant_id, p_order_id, p_refund_reference, p_beneficiary_account_ref,
      p_confirmation_method, p_buyer_confirmation_ref, btrim(p_confirmation_reason),
      p_actor_user_id, p_idempotency_key
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_confirmation_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund.beneficiary', p_refund_reference,
       'manual_refund_beneficiary_confirmed', clock_timestamp());

    RETURN jsonb_build_object('kind','confirmed','confirmationId',p_confirmation_id);
  END;
  $function$;

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_method varchar(32) NOT NULL
      CHECK (confirmation_method IN ('authenticated_portal','verified_support_call','verified_email')),
    buyer_confirmation_ref varchar(128) NOT NULL
      CHECK (buyer_confirmation_ref ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmation_reason varchar(500) NOT NULL
      CHECK (length(btrim(confirmation_reason)) BETWEEN 8 AND 500),
    confirmed_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, refund_reference),
    UNIQUE (tenant_id, idempotency_key)
  );

  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_beneficiary_confirmations FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_beneficiary_confirmations FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_beneficiary_confirmations TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund beneficiary confirmations are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_beneficiary_confirmation_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_beneficiary_confirmations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_beneficiary_confirmation_mutation();

  CREATE TABLE public.rinovyx_refund_bank_evidence_reviews (
    evidence_review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    refund_reference varchar(96) NOT NULL
      CHECK (refund_reference ~ '^[A-Za-z0-9._:-]{4,96}$'),
    object_key varchar(512) NOT NULL
      CHECK (object_key ~ '^refund-evidence/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
    content_type varchar(64) NOT NULL
      CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    bank_transaction_id varchar(128) NOT NULL
      CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
    bank_settled_at timestamptz NOT NULL
      CHECK (bank_settled_at <= clock_timestamp() + interval '5 minutes'),
    beneficiary_account_ref varchar(128) NOT NULL
      CHECK (beneficiary_account_ref ~ '^[A-Za-z0-9._:-]{4,128}$'),
    transfer_reference varchar(128) NOT NULL
      CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    review_reason varchar(500) NOT NULL CHECK (length(btrim(review_reason)) BETWEEN 8 AND 500),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_refund_evidence_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_refund_evidence_idempotency_unique
      UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT rinovyx_refund_evidence_refund_unique
      UNIQUE (tenant_id, order_id, refund_reference),
    CONSTRAINT rinovyx_refund_evidence_bank_transaction_unique
      UNIQUE (bank_transaction_id)
  );

  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_bank_evidence_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_bank_evidence_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_refund_bank_evidence_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_financial_journal_batches,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events,
    public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX refund bank evidence review records are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_evidence_review_mutation();

  CREATE FUNCTION public.require_rinovyx_refund_bank_evidence_review()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type = 'refund_completed' AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_refund_bank_evidence_reviews evidence
       WHERE evidence.tenant_id = NEW.tenant_id
         AND evidence.order_id = NEW.order_id
         AND evidence.refund_reference = NEW.refund_reference
         AND evidence.amount_minor_units = NEW.amount_minor_units
    ) THEN
      RAISE EXCEPTION 'Refund completion requires independently reviewed recipient-side bank evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_refund_bank_evidence_review();

  CREATE FUNCTION public.platform_complete_manual_refund(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_tenant_id text,
    p_order_id uuid,
    p_refund_reference text,
    p_object_key text,
    p_content_type text,
    p_size_bytes integer,
    p_sha256 text,
    p_bank_transaction_id text,
    p_bank_settled_at timestamptz,
    p_beneficiary_account_ref text,
    p_transfer_reference text,
    p_amount_minor_units bigint,
    p_currency_code text,
    p_review_reason text,
    p_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    initiated_row record;
    existing_row record;
    completed_event_id uuid;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_tenant_id IS NULL OR length(p_tenant_id) NOT BETWEEN 1 AND 128
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR p_object_key IS NULL OR p_object_key !~ ('^refund-evidence/' || p_evidence_review_id::text || '/[0-9a-f-]{36}
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.content_type = p_content_type
         AND existing_row.size_bytes = p_size_bytes
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.bank_settled_at = p_bank_settled_at
         AND existing_row.beneficiary_account_ref = p_beneficiary_account_ref
         AND existing_row.transfer_reference = p_transfer_reference
         AND existing_row.amount_minor_units = p_amount_minor_units
         AND existing_row.currency_code = p_currency_code
         AND existing_row.review_reason = btrim(p_review_reason) THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
)
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_bank_transaction_id !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_bank_settled_at IS NULL OR p_bank_settled_at > clock_timestamp() + interval '5 minutes'
       OR p_beneficiary_account_ref !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_transfer_reference !~ '^[A-Za-z0-9._:-]{4,128}$'
       OR p_amount_minor_units IS NULL OR p_amount_minor_units < 1
       OR p_currency_code !~ '^[A-Z]{3}$'
       OR p_review_reason IS NULL OR length(btrim(p_review_reason)) NOT BETWEEN 8 AND 500
       OR p_review_reason ~ '[[:cntrl:]]'
       OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.refund.complete'
       ) THEN
      RAISE EXCEPTION 'Manual refund completion denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO existing_row
      FROM public.rinovyx_refund_bank_evidence_reviews
     WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF existing_row.evidence_review_id = p_evidence_review_id
         AND existing_row.order_id = p_order_id
         AND existing_row.refund_reference = p_refund_reference
         AND existing_row.object_key = p_object_key
         AND existing_row.sha256 = p_sha256
         AND existing_row.bank_transaction_id = p_bank_transaction_id
         AND existing_row.amount_minor_units = p_amount_minor_units THEN
        RETURN jsonb_build_object('kind','already_completed','evidenceReviewId',existing_row.evidence_review_id);
      END IF;
      RAISE EXCEPTION 'Refund idempotency key was already used for a different evidence payload'
        USING ERRCODE = '23505';
    END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
    PERFORM set_config('app.tenant_id', p_tenant_id, true);

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
    IF NOT FOUND OR snapshot_row.currency_code <> p_currency_code
       OR snapshot_row.deposit_minor_units <> p_amount_minor_units THEN
      RETURN jsonb_build_object('kind','refund_not_eligible');
    END IF;

    SELECT amount_minor_units
      INTO initiated_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type = 'refund_initiated'
       AND refund_reference = p_refund_reference;
    IF NOT FOUND OR initiated_row.amount_minor_units <> p_amount_minor_units
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events
          WHERE tenant_id = p_tenant_id AND order_id = p_order_id
            AND event_type = 'refund_completed'
            AND refund_reference = p_refund_reference
       ) THEN
      RETURN jsonb_build_object('kind','refund_not_pending');
    END IF;

    INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
      evidence_review_id, tenant_id, order_id, refund_reference, object_key,
      content_type, size_bytes, sha256, bank_transaction_id, bank_settled_at,
      beneficiary_account_ref, transfer_reference, amount_minor_units,
      currency_code, reviewer_user_id, review_reason, idempotency_key
    ) VALUES (
      p_evidence_review_id, p_tenant_id, p_order_id, p_refund_reference, p_object_key,
      p_content_type, p_size_bytes, p_sha256, p_bank_transaction_id, p_bank_settled_at,
      p_beneficiary_account_ref, p_transfer_reference, p_amount_minor_units,
      p_currency_code, p_actor_user_id, btrim(p_review_reason), p_idempotency_key
    );

    completed_event_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      refund_reference, amount_minor_units, actor_type, actor_user_id, occurred_at
    ) VALUES (
      completed_event_id, p_tenant_id, p_order_id, 'refund_completed',
      'manual-refund-completed:' || p_evidence_review_id::text,
      p_refund_reference, p_amount_minor_units, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', p_evidence_review_id,
       p_actor_user_id, p_tenant_id, 'rinovyx.refund', p_refund_reference,
       'manual_refund_completed_after_bank_evidence_review', clock_timestamp());

    RETURN jsonb_build_object(
      'kind','completed',
      'evidenceReviewId',p_evidence_review_id,
      'ledgerEventId',completed_event_id
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_finance_executor;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_refund_evidence_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_refund_bank_evidence_reviews IS
    'Append-only record of independently reviewed recipient-side bank evidence. Object bytes remain in private object storage.';
  COMMENT ON FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) IS
    'Records human-verified bank evidence and the matching full-deposit refund_completed ledger event atomically. Does not initiate a bank transfer.';
`);

exports.down = () => {
  throw new Error('Migration 135 is forward-only to preserve refund evidence and accounting history.');
};
