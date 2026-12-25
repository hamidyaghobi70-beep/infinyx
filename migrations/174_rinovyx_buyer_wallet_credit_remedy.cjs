exports.shorthands = undefined;

exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_wallet_credit_approvals') IS NOT NULL
     OR to_regclass('public.rinovyx_buyer_wallet_remedy_elections') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_wallet_credit_approval_executor') THEN
    RAISE EXCEPTION 'Buyer wallet credit remedy objects already exist; refusing unknown schema';
  END IF;
  IF to_regclass('public.rinovyx_buyer_order_account_links') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NULL
     OR to_regclass('public.rinovyx_platform_wallet_journal_batches') IS NULL
     OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
     OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
     OR to_regclass('public.rinovyx_public_order_cases') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_wallet_executor') THEN
    RAISE EXCEPTION 'Buyer wallet credit remedy prerequisites are missing';
  END IF;
END;
$preflight$;

CREATE ROLE infinyx_platform_wallet_credit_approval_executor
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_wallet_credit_approval_executor;

CREATE TABLE public.rinovyx_buyer_wallet_credit_approvals (
  approval_id uuid PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(btrim(tenant_id)) BETWEEN 1 AND 128),
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  case_id uuid NOT NULL,
  source_deposit_event_id uuid NOT NULL UNIQUE REFERENCES public.rinovyx_deposit_ledger_events(event_id) ON DELETE RESTRICT,
  amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
  currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
  policy_version varchar(64) NOT NULL CHECK (policy_version = 'buyer-fee-credit-v1'),
  approval_reason varchar(500) NOT NULL CHECK (length(btrim(approval_reason)) BETWEEN 8 AND 500 AND approval_reason !~ '[[:cntrl:]]'),
  approved_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{32,128}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, order_id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, order_id) REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, case_id) REFERENCES public.rinovyx_public_order_cases(tenant_id, case_id) ON DELETE RESTRICT
);

CREATE TABLE public.rinovyx_buyer_wallet_remedy_elections (
  election_id uuid PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(btrim(tenant_id)) BETWEEN 1 AND 128),
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  approval_id uuid NOT NULL UNIQUE REFERENCES public.rinovyx_buyer_wallet_credit_approvals(approval_id) ON DELETE RESTRICT,
  remedy_choice varchar(24) NOT NULL CHECK (remedy_choice = 'wallet_credit'),
  amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
  currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
  policy_version varchar(64) NOT NULL CHECK (policy_version = 'buyer-fee-credit-v1'),
  idempotency_key varchar(128) NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, order_id),
  UNIQUE (buyer_user_id, idempotency_key),
  FOREIGN KEY (tenant_id, order_id) REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
);

ALTER TABLE public.rinovyx_buyer_wallet_credit_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_wallet_credit_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_wallet_credit_approval_tenant_scope
  ON public.rinovyx_buyer_wallet_credit_approvals
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
ALTER TABLE public.rinovyx_buyer_wallet_remedy_elections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_wallet_remedy_elections FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_wallet_credit_election_buyer_scope
  ON public.rinovyx_buyer_wallet_remedy_elections
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));

REVOKE ALL ON public.rinovyx_buyer_wallet_credit_approvals,
  public.rinovyx_buyer_wallet_remedy_elections FROM PUBLIC, infinyx_app;
GRANT SELECT, INSERT ON public.rinovyx_buyer_wallet_credit_approvals
  TO infinyx_platform_wallet_credit_approval_executor;
GRANT SELECT, INSERT ON public.rinovyx_buyer_wallet_remedy_elections
  TO infinyx_rinovyx_wallet_executor;
GRANT SELECT ON public.rinovyx_buyer_wallet_credit_approvals,
  public.rinovyx_buyer_wallet_remedy_elections,
  public.rinovyx_buyer_order_account_links, public.orders,
  public.rinovyx_deposit_order_snapshots, public.rinovyx_deposit_ledger_events
  TO infinyx_rinovyx_wallet_executor;
GRANT UPDATE (order_id) ON public.orders TO infinyx_rinovyx_wallet_executor;
GRANT UPDATE (version, updated_at) ON public.rinovyx_buyer_wallets
  TO infinyx_rinovyx_wallet_executor;
GRANT SELECT ON public.rinovyx_buyer_order_account_links, public.orders,
  public.rinovyx_public_order_cases, public.rinovyx_deposit_order_snapshots,
  public.rinovyx_deposit_ledger_events, public.platform_staff_accounts,
  public.user_account_security, public.platform_staff_role_assignments,
  public.platform_role_permissions
  TO infinyx_platform_wallet_credit_approval_executor;
GRANT UPDATE (order_id) ON public.orders
  TO infinyx_platform_wallet_credit_approval_executor;

CREATE FUNCTION public.reject_rinovyx_wallet_credit_remedy_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $function$
BEGIN
  RAISE EXCEPTION 'Buyer wallet credit approvals and remedy elections are immutable'
    USING ERRCODE = '23514';
END;
$function$;
CREATE TRIGGER rinovyx_wallet_credit_approval_immutable
  BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_credit_approvals
  FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_wallet_credit_remedy_mutation();
CREATE TRIGGER rinovyx_wallet_credit_election_immutable
  BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_remedy_elections
  FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_wallet_credit_remedy_mutation();

CREATE FUNCTION public.platform_approve_buyer_wallet_credit(
  p_actor_user_id uuid, p_tenant_id text, p_order_id uuid, p_case_id uuid,
  p_approval_reason text, p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE
  buyer_id uuid; case_state text; snapshot_row record; deposit_event record;
  existing_row record; created_id uuid;
BEGIN
  IF p_actor_user_id IS NULL
     OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
     OR p_tenant_id IS NULL OR length(btrim(p_tenant_id)) NOT BETWEEN 1 AND 128
     OR p_order_id IS NULL OR p_case_id IS NULL
     OR p_approval_reason IS NULL OR length(btrim(p_approval_reason)) NOT BETWEEN 8 AND 500
     OR p_approval_reason ~ '[[:cntrl:]]'
     OR p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{32,128}$'
     OR NOT EXISTS (
       SELECT 1 FROM public.platform_staff_accounts s
       JOIN public.user_account_security a ON a.user_id = s.user_id
       JOIN public.platform_staff_role_assignments r ON r.user_id = s.user_id AND r.revoked_at IS NULL
       JOIN public.platform_role_permissions p ON p.role_key = r.role_key
       WHERE s.user_id = p_actor_user_id AND s.status = 'active' AND a.status = 'active'
         AND p.permission_key = 'platform.finance.refund.complete'
     ) THEN
    RAISE EXCEPTION 'Buyer wallet credit approval denied or invalid' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('app.tenant_id', p_tenant_id, true);
  PERFORM 1 FROM public.orders
   WHERE tenant_id = p_tenant_id AND order_id = p_order_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet credit order not found' USING ERRCODE = '42501';
  END IF;
  SELECT buyer_user_id INTO buyer_id
    FROM public.rinovyx_buyer_order_account_links
   WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet credit requires an order claimed by its authenticated buyer' USING ERRCODE = '23514';
  END IF;
  SELECT state INTO case_state FROM public.rinovyx_public_order_cases
   WHERE tenant_id = p_tenant_id AND case_id = p_case_id AND order_id = p_order_id
     AND state IN ('open','responded');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer wallet credit requires an active buyer order case' USING ERRCODE = '23514';
  END IF;
  SELECT deposit_minor_units, currency_code INTO snapshot_row
    FROM public.rinovyx_deposit_order_snapshots
   WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
  IF NOT FOUND OR snapshot_row.currency_code <> 'IRR' THEN
    RAISE EXCEPTION 'Buyer wallet credit requires an IRR fee snapshot' USING ERRCODE = '23514';
  END IF;
  SELECT event_id, amount_minor_units INTO deposit_event
    FROM public.rinovyx_deposit_ledger_events
   WHERE tenant_id = p_tenant_id AND order_id = p_order_id
     AND event_type = 'deposit_verified';
  IF NOT FOUND OR deposit_event.amount_minor_units <> snapshot_row.deposit_minor_units
     OR NOT EXISTS (
       SELECT 1 FROM public.rinovyx_deposit_ledger_events
        WHERE tenant_id = p_tenant_id AND order_id = p_order_id
          AND event_type = 'platform_share_recognized'
          AND amount_minor_units = snapshot_row.deposit_minor_units
     ) THEN
    RAISE EXCEPTION 'Buyer wallet credit requires the exact fee to have been recognized' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id
       AND event_type IN ('refund_initiated','refund_completed')
  ) THEN
    RAISE EXCEPTION 'Cash refund is already in progress or completed for this order' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO existing_row FROM public.rinovyx_buyer_wallet_credit_approvals
   WHERE tenant_id = p_tenant_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF existing_row.order_id = p_order_id AND existing_row.case_id = p_case_id
       AND existing_row.buyer_user_id = buyer_id
       AND existing_row.source_deposit_event_id = deposit_event.event_id
       AND existing_row.amount_minor_units = snapshot_row.deposit_minor_units
       AND existing_row.approval_reason = btrim(p_approval_reason) THEN
      RETURN jsonb_build_object('kind','already_approved','approvalId',existing_row.approval_id,
        'amountMinorUnits',existing_row.amount_minor_units::text);
    END IF;
    RAISE EXCEPTION 'Buyer wallet credit approval idempotency key reused for different data' USING ERRCODE = '23505';
  END IF;
  SELECT * INTO existing_row FROM public.rinovyx_buyer_wallet_credit_approvals
   WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
  IF FOUND THEN
    RAISE EXCEPTION 'A buyer wallet credit approval already exists for this order' USING ERRCODE = '23505';
  END IF;
  created_id := gen_random_uuid();
  INSERT INTO public.rinovyx_buyer_wallet_credit_approvals(
    approval_id,tenant_id,order_id,buyer_user_id,case_id,source_deposit_event_id,
    amount_minor_units,currency_code,policy_version,approval_reason,approved_by_user_id,idempotency_key
  ) VALUES (
    created_id,p_tenant_id,p_order_id,buyer_id,p_case_id,deposit_event.event_id,
    snapshot_row.deposit_minor_units,'IRR','buyer-fee-credit-v1',btrim(p_approval_reason),
    p_actor_user_id,p_idempotency_key
  );
  RETURN jsonb_build_object('kind','approved','approvalId',created_id,
    'amountMinorUnits',snapshot_row.deposit_minor_units::text);
END;
$function$;
GRANT infinyx_platform_wallet_credit_approval_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
ALTER FUNCTION public.platform_approve_buyer_wallet_credit(uuid,text,uuid,uuid,text,text)
  OWNER TO infinyx_platform_wallet_credit_approval_executor;
SET LOCAL ROLE infinyx_platform_wallet_credit_approval_executor;
REVOKE ALL ON FUNCTION public.platform_approve_buyer_wallet_credit(uuid,text,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_approve_buyer_wallet_credit(uuid,text,uuid,uuid,text,text) TO infinyx_app;
RESET ROLE;

CREATE FUNCTION public.rinovyx_list_buyer_wallet_credit_offers()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; offers jsonb;
BEGIN
  actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authenticated buyer context is required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'approvalId',a.approval_id,'orderId',a.order_id,
    'amountMinorUnits',a.amount_minor_units::text,'currencyCode',a.currency_code,
    'policyVersion',a.policy_version,'approvedAt',a.created_at
  ) ORDER BY a.created_at DESC), '[]'::jsonb)
    INTO offers
    FROM (
      SELECT approval.approval_id, approval.order_id, approval.amount_minor_units,
             approval.currency_code, approval.policy_version, approval.created_at
        FROM public.rinovyx_buyer_wallet_credit_approvals approval
       WHERE approval.buyer_user_id = actor
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_buyer_wallet_remedy_elections election
            WHERE election.approval_id = approval.approval_id
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events deposit
            WHERE deposit.tenant_id = approval.tenant_id
              AND deposit.order_id = approval.order_id
              AND deposit.event_type IN ('refund_initiated','refund_completed')
         )
       ORDER BY approval.created_at DESC, approval.approval_id DESC
       LIMIT 50
    ) a;
  RETURN offers;
END;
$function$;
GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_wallet_executor;
ALTER FUNCTION public.rinovyx_list_buyer_wallet_credit_offers() OWNER TO infinyx_rinovyx_wallet_executor;

CREATE FUNCTION public.rinovyx_elect_buyer_wallet_credit(requested_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE
  actor uuid; tenant text; approval_row record; existing_row record;
  wallet_status text; entry_id uuid; source_ref text; idem text; batch_id uuid;
BEGIN
  actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
  IF actor IS NULL OR requested_order_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated buyer and order are required' USING ERRCODE = '42501';
  END IF;
  SELECT tenant_id INTO tenant FROM public.rinovyx_buyer_order_account_links
   WHERE order_id = requested_order_id AND buyer_user_id = actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order is not linked to the authenticated buyer' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('app.tenant_id', tenant, true);
  PERFORM 1 FROM public.orders WHERE tenant_id = tenant AND order_id = requested_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buyer order not found' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO approval_row FROM public.rinovyx_buyer_wallet_credit_approvals
   WHERE tenant_id = tenant AND order_id = requested_order_id AND buyer_user_id = actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No approved wallet credit offer exists for this order' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO existing_row FROM public.rinovyx_buyer_wallet_remedy_elections
   WHERE tenant_id = tenant AND order_id = requested_order_id;
  IF FOUND THEN
    IF existing_row.buyer_user_id = actor AND existing_row.approval_id = approval_row.approval_id THEN
      RETURN jsonb_build_object('kind','already_elected','amountMinorUnits',existing_row.amount_minor_units::text);
    END IF;
    RAISE EXCEPTION 'A remedy election already exists for this order' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = tenant AND order_id = requested_order_id
       AND event_type IN ('refund_initiated','refund_completed')
  ) THEN
    RAISE EXCEPTION 'Cash refund is already in progress or completed for this order' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = tenant AND order_id = requested_order_id
       AND event_type = 'platform_share_recognized'
       AND amount_minor_units = approval_row.amount_minor_units
  ) THEN
    RAISE EXCEPTION 'The approved platform fee is no longer eligible for wallet credit' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.rinovyx_buyer_wallets(buyer_user_id) VALUES (actor)
    ON CONFLICT (buyer_user_id) DO NOTHING;
  SELECT status INTO wallet_status FROM public.rinovyx_buyer_wallets
   WHERE buyer_user_id = actor FOR UPDATE;
  IF NOT FOUND OR wallet_status <> 'active' THEN
    RAISE EXCEPTION 'Buyer wallet is not active' USING ERRCODE = '23514';
  END IF;
  entry_id := gen_random_uuid();
  source_ref := 'wallet-credit-approval:' || approval_row.approval_id::text;
  idem := 'wallet-credit:' || approval_row.approval_id::text;
  batch_id := public.rinovyx_post_platform_wallet_journal(
    entry_id,'credit_grant',source_ref,idem,approval_row.amount_minor_units,approval_row.policy_version
  );
  INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
    entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
    currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
    policy_version,actor_user_id,journal_batch_id
  ) VALUES (
    entry_id,actor,'credit_granted',approval_row.amount_minor_units,'IRR',0,
    'platform_fee_refund',source_ref,idem,approval_row.policy_version,actor,batch_id
  );
  INSERT INTO public.rinovyx_buyer_wallet_remedy_elections(
    election_id,tenant_id,order_id,buyer_user_id,approval_id,remedy_choice,
    amount_minor_units,currency_code,policy_version,idempotency_key
  ) VALUES (
    gen_random_uuid(),tenant,requested_order_id,actor,approval_row.approval_id,'wallet_credit',
    approval_row.amount_minor_units,'IRR',approval_row.policy_version,idem
  );
  UPDATE public.rinovyx_buyer_wallets
     SET version = version + 1, updated_at = clock_timestamp()
   WHERE buyer_user_id = actor;
  RETURN jsonb_build_object('kind','granted','amountMinorUnits',approval_row.amount_minor_units::text,
    'entryId',entry_id,'approvalId',approval_row.approval_id);
END;
$function$;
ALTER FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid) OWNER TO infinyx_rinovyx_wallet_executor;

CREATE FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
BEGIN
  IF NEW.event_type NOT IN ('refund_initiated','refund_completed') THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.orders
   WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
   FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_buyer_wallet_remedy_elections
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       AND remedy_choice = 'wallet_credit'
  ) THEN
    RAISE EXCEPTION 'Cash refund is blocked because the buyer elected wallet credit for this order'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
ALTER FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit() OWNER TO infinyx_rinovyx_wallet_executor;
CREATE TRIGGER a_rinovyx_wallet_credit_cash_refund_guard
  BEFORE INSERT ON public.rinovyx_deposit_ledger_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit();

REVOKE ALL ON FUNCTION public.reject_rinovyx_wallet_credit_remedy_mutation() FROM PUBLIC;
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.rinovyx_list_buyer_wallet_credit_offers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_wallet_credit_offers() TO infinyx_app;
REVOKE ALL ON FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid) TO infinyx_app;
REVOKE ALL ON FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit() FROM PUBLIC;
COMMENT ON FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid) IS
  'Buyer-initiated, idempotent wallet-credit election; atomically posts contra-revenue/liability journal and immutable wallet ledger credit.';
COMMENT ON FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit() IS
  'Serializes refund event insertion with buyer wallet election and prevents cash refund after wallet credit has been elected.';
RESET ROLE;
COMMENT ON TABLE public.rinovyx_buyer_wallet_credit_approvals IS
  'Append-only platform-finance approvals for a full, already-recognized RINOVYX fee remedy. Approval alone does not grant credit.';
COMMENT ON TABLE public.rinovyx_buyer_wallet_remedy_elections IS
  'Append-only buyer consent to receive an approved eligible RINOVYX fee remedy as non-cash wallet credit; blocks a duplicate cash refund.';
COMMENT ON FUNCTION public.platform_approve_buyer_wallet_credit(uuid,text,uuid,uuid,text,text) IS
  'MFA-gated platform-finance approval for a full verified and immediately recognized fee refund while an eligible buyer case remains open/responded.';
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_wallet_credit_approval_executor;
  REVOKE SET OPTION FOR infinyx_platform_wallet_credit_approval_executor FROM CURRENT_USER;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_wallet_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 174 is forward-only to preserve buyer wallet remedy and accounting evidence.');
};