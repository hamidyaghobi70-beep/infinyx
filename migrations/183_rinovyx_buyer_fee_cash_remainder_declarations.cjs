exports.shorthands = undefined;

/**
 * Adds a separate, buyer-bound manual collection workflow for the immutable
 * cash remainder of an internal-credit fee checkout. It never writes legacy
 * deposit events, wallet ledger entries, or revenue journals.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_fee_checkouts') IS NULL
     OR to_regclass('public.rinovyx_buyer_fee_checkout_events') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'infinyx_rinovyx_fee_checkout_executor'
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'infinyx_app'
     )
     OR to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'RINOVYX fee cash-remainder prerequisites are missing';
  END IF;
  IF to_regclass('public.rinovyx_buyer_fee_cash_declarations') IS NOT NULL
     OR to_regclass('public.rinovyx_buyer_fee_cash_declaration_events') IS NOT NULL
     OR to_regprocedure('public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text,bytea,text)') IS NOT NULL
     OR to_regprocedure('public.platform_review_buyer_fee_cash_declaration(uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'RINOVYX fee cash-remainder objects already exist';
  END IF;
END;
$preflight$;

CREATE TABLE public.rinovyx_buyer_fee_cash_declarations (
  declaration_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES public.rinovyx_buyer_fee_checkouts(checkout_id) ON DELETE RESTRICT,
  tenant_id text NOT NULL,
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  attempt_number integer NOT NULL CHECK (attempt_number BETWEEN 1 AND 100),
  amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
  currency_code varchar(3) NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
  currency_minor_unit_exponent smallint NOT NULL DEFAULT 0 CHECK (currency_minor_unit_exponent = 0),
  transfer_reference varchar(160),
  evidence_reference varchar(512),
  evidence_sha256 bytea,
  idempotency_key varchar(128) NOT NULL
    CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{32,128}$'),
  status varchar(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','rejected')),
  declared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewed_at timestamptz,
  reviewer_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  rejection_reason varchar(500),
  review_reason varchar(500),
  CONSTRAINT rinovyx_fee_cash_declaration_evidence_pair
    CHECK ((evidence_reference IS NULL AND evidence_sha256 IS NULL)
        OR (evidence_reference IS NOT NULL AND evidence_sha256 IS NOT NULL
            AND octet_length(evidence_sha256) = 32)),
  CONSTRAINT rinovyx_fee_cash_declaration_reference_required
    CHECK (NULLIF(btrim(transfer_reference),'') IS NOT NULL OR evidence_reference IS NOT NULL),
  CONSTRAINT rinovyx_fee_cash_declaration_reference_safe
    CHECK (evidence_reference IS NULL OR
      (length(btrim(evidence_reference)) BETWEEN 1 AND 512
       AND evidence_reference !~* '^https?://'
       AND evidence_reference !~ '[[:cntrl:]]')),
  CONSTRAINT rinovyx_fee_cash_declaration_transfer_reference_safe
    CHECK (transfer_reference IS NULL OR
      (length(btrim(transfer_reference)) BETWEEN 1 AND 160
       AND transfer_reference !~ '[[:cntrl:]]')),
  CONSTRAINT rinovyx_fee_cash_declaration_review_shape
    CHECK (
      (status='pending' AND reviewed_at IS NULL AND reviewer_user_id IS NULL AND rejection_reason IS NULL AND review_reason IS NULL)
      OR (status='verified' AND reviewed_at IS NOT NULL AND reviewer_user_id IS NOT NULL
          AND rejection_reason IS NULL AND review_reason IS NOT NULL AND length(btrim(review_reason)) BETWEEN 1 AND 500)
      OR (status='rejected' AND reviewed_at IS NOT NULL AND reviewer_user_id IS NOT NULL
          AND rejection_reason IS NOT NULL AND review_reason IS NOT NULL
          AND length(btrim(rejection_reason)) BETWEEN 1 AND 500
          AND length(btrim(review_reason)) BETWEEN 1 AND 500)
    ),
  CONSTRAINT rinovyx_fee_cash_declaration_attempt_unique UNIQUE (checkout_id,attempt_number),
  CONSTRAINT rinovyx_fee_cash_declaration_idempotency_unique UNIQUE (checkout_id,idempotency_key),
  CONSTRAINT rinovyx_fee_cash_declaration_identity_unique UNIQUE
    (declaration_id,checkout_id,tenant_id,order_id,buyer_user_id),
  FOREIGN KEY (checkout_id,tenant_id,order_id,buyer_user_id)
    REFERENCES public.rinovyx_buyer_fee_checkouts(checkout_id,tenant_id,order_id,buyer_user_id)
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX rinovyx_fee_cash_one_unresolved_declaration
  ON public.rinovyx_buyer_fee_cash_declarations(checkout_id)
  WHERE status IN ('pending','verified');
CREATE INDEX rinovyx_fee_cash_declaration_review_queue
  ON public.rinovyx_buyer_fee_cash_declarations(declared_at,declaration_id)
  WHERE status='pending';

CREATE TABLE public.rinovyx_buyer_fee_cash_declaration_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  declaration_id uuid NOT NULL,
  checkout_id uuid NOT NULL,
  tenant_id text NOT NULL,
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL,
  event_type varchar(16) NOT NULL CHECK (event_type IN ('declared','verified','rejected')),
  previous_status varchar(16),
  next_status varchar(16) NOT NULL CHECK (next_status IN ('pending','verified','rejected')),
  actor_type varchar(16) NOT NULL CHECK (actor_type IN ('buyer','finance')),
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  reason_code varchar(64),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (declaration_id,checkout_id,tenant_id,order_id,buyer_user_id)
    REFERENCES public.rinovyx_buyer_fee_cash_declarations
      (declaration_id,checkout_id,tenant_id,order_id,buyer_user_id) ON DELETE RESTRICT,
  CONSTRAINT rinovyx_fee_cash_declaration_event_idempotency_unique
    UNIQUE (declaration_id,idempotency_key)
);

CREATE INDEX rinovyx_fee_cash_declaration_events_history
  ON public.rinovyx_buyer_fee_cash_declaration_events(declaration_id,occurred_at,event_id);

ALTER TABLE public.rinovyx_buyer_fee_cash_declarations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_fee_cash_declarations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_fee_cash_declaration_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_fee_cash_declaration_events FORCE ROW LEVEL SECURITY;

CREATE POLICY rinovyx_fee_cash_declarations_buyer_scope
  ON public.rinovyx_buyer_fee_cash_declarations
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id',true),''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id',true),''));
CREATE POLICY rinovyx_fee_cash_declaration_events_buyer_scope
  ON public.rinovyx_buyer_fee_cash_declaration_events
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id',true),''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id',true),''));

REVOKE ALL ON public.rinovyx_buyer_fee_cash_declarations,
  public.rinovyx_buyer_fee_cash_declaration_events
  FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor;

GRANT SELECT,INSERT,UPDATE ON public.rinovyx_buyer_fee_cash_declarations
  TO infinyx_rinovyx_fee_checkout_executor;
GRANT SELECT,INSERT ON public.rinovyx_buyer_fee_cash_declaration_events
  TO infinyx_rinovyx_fee_checkout_executor;
GRANT EXECUTE ON FUNCTION public.platform_check_permission(uuid,text)
  TO infinyx_rinovyx_fee_checkout_executor;

CREATE FUNCTION public.reject_rinovyx_fee_cash_declaration_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public
AS $function$
BEGIN
  RAISE EXCEPTION 'RINOVYX fee cash declaration events are append-only'
    USING ERRCODE='23514';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_rinovyx_fee_cash_declaration_event_mutation() FROM PUBLIC,infinyx_app;
CREATE TRIGGER rinovyx_fee_cash_declaration_events_immutable
  BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_fee_cash_declaration_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_fee_cash_declaration_event_mutation();

CREATE FUNCTION public.guard_rinovyx_fee_cash_declaration_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public
AS $function$
BEGIN
  IF NEW.declaration_id IS DISTINCT FROM OLD.declaration_id
     OR NEW.checkout_id IS DISTINCT FROM OLD.checkout_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id
     OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number
     OR NEW.amount_minor_units IS DISTINCT FROM OLD.amount_minor_units
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.currency_minor_unit_exponent IS DISTINCT FROM OLD.currency_minor_unit_exponent
     OR NEW.transfer_reference IS DISTINCT FROM OLD.transfer_reference
     OR NEW.evidence_reference IS DISTINCT FROM OLD.evidence_reference
     OR NEW.evidence_sha256 IS DISTINCT FROM OLD.evidence_sha256
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.declared_at IS DISTINCT FROM OLD.declared_at THEN
    RAISE EXCEPTION 'RINOVYX fee cash declaration evidence is immutable'
      USING ERRCODE='23514';
  END IF;
  IF OLD.status <> 'pending' OR NEW.status NOT IN ('verified','rejected') THEN
    RAISE EXCEPTION 'RINOVYX fee cash declaration review transition is invalid'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_rinovyx_fee_cash_declaration_identity() FROM PUBLIC,infinyx_app;
CREATE TRIGGER rinovyx_fee_cash_declaration_identity_immutable
  BEFORE UPDATE ON public.rinovyx_buyer_fee_cash_declarations
  FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_fee_cash_declaration_identity();

CREATE FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(
  requested_checkout_id uuid,
  requested_transfer_reference text,
  requested_evidence_reference text,
  requested_evidence_sha256 bytea,
  requested_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  actor uuid;
  checkout_row record;
  declaration_row record;
  next_attempt integer;
  now_at timestamptz := clock_timestamp();
BEGIN
  BEGIN
    actor := NULLIF(current_setting('app.user_id',true),'')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE='42501';
  END;
  IF actor IS NULL OR requested_checkout_id IS NULL
     OR requested_idempotency_key IS NULL
     OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{32,128}$'
     OR (requested_transfer_reference IS NULL AND requested_evidence_reference IS NULL)
     OR (requested_transfer_reference IS NOT NULL AND
         (length(btrim(requested_transfer_reference)) NOT BETWEEN 1 AND 160
          OR requested_transfer_reference ~ '[[:cntrl:]]'))
     OR (requested_evidence_reference IS NOT NULL AND
         (length(btrim(requested_evidence_reference)) NOT BETWEEN 1 AND 512
          OR requested_evidence_reference ~* '^https?://'
          OR requested_evidence_reference ~ '[[:cntrl:]]'))
     OR ((requested_evidence_reference IS NULL) <> (requested_evidence_sha256 IS NULL))
     OR (requested_evidence_sha256 IS NOT NULL AND octet_length(requested_evidence_sha256) <> 32) THEN
    RAISE EXCEPTION 'Invalid buyer fee cash declaration' USING ERRCODE='22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(actor::text||':'||requested_checkout_id::text,0)
  );
  SELECT checkout_id,tenant_id,order_id,buyer_user_id,cash_remainder_minor_units,
         currency_code,currency_minor_unit_exponent,state,expires_at
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE checkout_id=requested_checkout_id AND buyer_user_id=actor
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;
  IF checkout_row.cash_remainder_minor_units=0 THEN
    RETURN jsonb_build_object('kind','not_required');
  END IF;
  IF checkout_row.state NOT IN ('created','wallet_reserved')
     OR checkout_row.expires_at<=now_at THEN
    RETURN jsonb_build_object('kind','not_declarable');
  END IF;

  SELECT declaration_id,status,idempotency_key,amount_minor_units,
         transfer_reference,evidence_reference,evidence_sha256
    INTO declaration_row
    FROM public.rinovyx_buyer_fee_cash_declarations
   WHERE checkout_id=requested_checkout_id AND idempotency_key=requested_idempotency_key
   FOR UPDATE;
  IF FOUND THEN
    IF declaration_row.amount_minor_units IS DISTINCT FROM checkout_row.cash_remainder_minor_units
       OR declaration_row.transfer_reference IS DISTINCT FROM requested_transfer_reference
       OR declaration_row.evidence_reference IS DISTINCT FROM requested_evidence_reference
       OR declaration_row.evidence_sha256 IS DISTINCT FROM requested_evidence_sha256 THEN
      RAISE EXCEPTION 'Cash declaration idempotency conflict' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('kind','existing','declarationId',declaration_row.declaration_id,
      'status',declaration_row.status,'amountMinorUnits',declaration_row.amount_minor_units::text);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.rinovyx_buyer_fee_cash_declarations
     WHERE checkout_id=requested_checkout_id AND status IN ('pending','verified')
  ) THEN
    RETURN jsonb_build_object('kind','declaration_active');
  END IF;

  SELECT COALESCE(max(attempt_number),0)+1 INTO next_attempt
    FROM public.rinovyx_buyer_fee_cash_declarations
   WHERE checkout_id=requested_checkout_id;
  IF next_attempt>100 THEN
    RAISE EXCEPTION 'Cash declaration attempt limit reached' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.rinovyx_buyer_fee_cash_declarations(
    checkout_id,tenant_id,order_id,buyer_user_id,attempt_number,amount_minor_units,
    currency_code,currency_minor_unit_exponent,transfer_reference,evidence_reference,
    evidence_sha256,idempotency_key,declared_at
  ) VALUES (
    checkout_row.checkout_id,checkout_row.tenant_id,checkout_row.order_id,actor,
    next_attempt,checkout_row.cash_remainder_minor_units,checkout_row.currency_code,
    checkout_row.currency_minor_unit_exponent,requested_transfer_reference,
    requested_evidence_reference,requested_evidence_sha256,requested_idempotency_key,now_at
  ) RETURNING declaration_id,status INTO declaration_row;

  UPDATE public.rinovyx_buyer_fee_checkouts
     SET state='cash_fee_declared',updated_at=now_at
   WHERE checkout_id=requested_checkout_id;
  INSERT INTO public.rinovyx_buyer_fee_checkout_events(
    checkout_id,tenant_id,order_id,buyer_user_id,event_type,previous_state,next_state,
    idempotency_key,actor_type,actor_user_id,source_reference,occurred_at
  ) VALUES (
    checkout_row.checkout_id,checkout_row.tenant_id,checkout_row.order_id,actor,
    'cash_fee_declared',checkout_row.state,'cash_fee_declared',
    'fee-cash-declared:'||declaration_row.declaration_id::text,'buyer',actor,
    declaration_row.declaration_id::text,now_at
  );
  INSERT INTO public.rinovyx_buyer_fee_cash_declaration_events(
    declaration_id,checkout_id,tenant_id,order_id,buyer_user_id,event_type,
    previous_status,next_status,actor_type,actor_user_id,idempotency_key,occurred_at
  ) VALUES (
    declaration_row.declaration_id,checkout_row.checkout_id,checkout_row.tenant_id,
    checkout_row.order_id,actor,'declared',NULL,'pending','buyer',actor,
    'fee-cash-declared:'||declaration_row.declaration_id::text,now_at
  );
  RETURN jsonb_build_object('kind','declared','declarationId',declaration_row.declaration_id,
    'amountMinorUnits',checkout_row.cash_remainder_minor_units::text,'currencyCode','IRR',
    'attemptNumber',next_attempt,'status','pending');
END;
$function$;

CREATE FUNCTION public.platform_list_buyer_fee_cash_declarations(requested_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  result jsonb;
  actor uuid;
  permission_result text;
BEGIN
  BEGIN
    actor := NULLIF(current_setting('app.user_id',true),'')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated finance principal required' USING ERRCODE='42501';
  END;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authenticated finance principal required' USING ERRCODE='42501';
  END IF;
  SELECT public.platform_check_permission(actor,'platform.finance.payment.read') INTO permission_result;
  IF permission_result IS DISTINCT FROM 'allowed' THEN
    RAISE EXCEPTION 'Platform finance read permission required' USING ERRCODE='42501';
  END IF;
  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid fee cash declaration queue limit' USING ERRCODE='22023';
  END IF;
  result := COALESCE((
    SELECT jsonb_agg(to_jsonb(queue_row) ORDER BY queue_row.declared_at,queue_row.declaration_id)
      FROM (
        SELECT declaration_id,checkout_id,order_id,buyer_user_id,attempt_number,
               amount_minor_units::text AS amount_minor_units,currency_code,
               transfer_reference,evidence_reference,encode(evidence_sha256,'hex') AS evidence_sha256,
               status,declared_at
          FROM public.rinovyx_buyer_fee_cash_declarations
         WHERE status='pending'
         ORDER BY declared_at,declaration_id
         LIMIT requested_limit
      ) queue_row
  ),'[]'::jsonb);
  RETURN result;
END;
$function$;

CREATE FUNCTION public.platform_review_buyer_fee_cash_declaration(
  requested_declaration_id uuid,
  requested_decision text,
  requested_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  actor uuid;
  permission_result text;
  declaration_row record;
  checkout_row record;
  next_checkout_state text;
  now_at timestamptz := clock_timestamp();
BEGIN
  BEGIN
    actor := NULLIF(current_setting('app.user_id',true),'')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated finance principal required' USING ERRCODE='42501';
  END;
  IF actor IS NULL OR requested_declaration_id IS NULL
     OR (requested_decision IS NULL OR requested_decision NOT IN ('verify','reject'))
     OR requested_reason IS NULL OR length(btrim(requested_reason)) NOT BETWEEN 1 AND 500
     OR requested_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid fee cash declaration review' USING ERRCODE='22023';
  END IF;
  SELECT public.platform_check_permission(
    actor,
    CASE WHEN requested_decision='verify'
      THEN 'platform.finance.payment.verify'
      ELSE 'platform.finance.payment.reject' END
  ) INTO permission_result;
  IF permission_result IS DISTINCT FROM 'allowed' THEN
    RAISE EXCEPTION 'Platform finance review permission required' USING ERRCODE='42501';
  END IF;

  SELECT checkout_id INTO checkout_row
    FROM public.rinovyx_buyer_fee_cash_declarations
   WHERE declaration_id=requested_declaration_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;
  SELECT checkout_id,tenant_id,order_id,buyer_user_id,state,reservation_id,
         cash_remainder_minor_units
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE checkout_id=checkout_row.checkout_id
   FOR UPDATE;
  SELECT declaration_id,checkout_id,tenant_id,order_id,buyer_user_id,amount_minor_units,
         status,idempotency_key
    INTO declaration_row
    FROM public.rinovyx_buyer_fee_cash_declarations
   WHERE declaration_id=requested_declaration_id
   FOR UPDATE;
  IF checkout_row.buyer_user_id IS DISTINCT FROM declaration_row.buyer_user_id
     OR checkout_row.tenant_id IS DISTINCT FROM declaration_row.tenant_id
     OR checkout_row.order_id IS DISTINCT FROM declaration_row.order_id
     OR checkout_row.cash_remainder_minor_units IS DISTINCT FROM declaration_row.amount_minor_units THEN
    RAISE EXCEPTION 'Fee cash declaration no longer matches immutable checkout' USING ERRCODE='23514';
  END IF;
  IF declaration_row.status='verified' AND requested_decision='verify' THEN
    RETURN jsonb_build_object('kind','already_verified','declarationId',requested_declaration_id);
  END IF;
  IF declaration_row.status<>'pending' OR checkout_row.state<>'cash_fee_declared' THEN
    RETURN jsonb_build_object('kind','not_verifiable');
  END IF;
  IF actor=declaration_row.buyer_user_id THEN
    RAISE EXCEPTION 'Buyer cannot review own fee cash declaration' USING ERRCODE='42501';
  END IF;

  IF requested_decision='verify' THEN
    UPDATE public.rinovyx_buyer_fee_cash_declarations
       SET status='verified',reviewed_at=now_at,reviewer_user_id=actor,review_reason=btrim(requested_reason)
     WHERE declaration_id=requested_declaration_id AND status='pending';
    next_checkout_state := 'cash_fee_verified';
  ELSE
    UPDATE public.rinovyx_buyer_fee_cash_declarations
       SET status='rejected',reviewed_at=now_at,reviewer_user_id=actor,
           rejection_reason=btrim(requested_reason),review_reason=btrim(requested_reason)
     WHERE declaration_id=requested_declaration_id AND status='pending';
    next_checkout_state := CASE WHEN checkout_row.reservation_id IS NULL THEN 'created' ELSE 'wallet_reserved' END;
  END IF;

  UPDATE public.rinovyx_buyer_fee_checkouts
     SET state=next_checkout_state,updated_at=now_at
   WHERE checkout_id=checkout_row.checkout_id;
  INSERT INTO public.rinovyx_buyer_fee_checkout_events(
    checkout_id,tenant_id,order_id,buyer_user_id,event_type,previous_state,next_state,
    idempotency_key,actor_type,actor_user_id,source_reference,occurred_at
  ) VALUES (
    checkout_row.checkout_id,checkout_row.tenant_id,checkout_row.order_id,
    checkout_row.buyer_user_id,
    CASE WHEN requested_decision='verify' THEN 'cash_fee_verified' ELSE 'exception' END,
    'cash_fee_declared',next_checkout_state,
    'fee-cash-review:'||requested_declaration_id::text||':'||requested_decision,
    'finance',actor,requested_declaration_id::text,now_at
  );
  INSERT INTO public.rinovyx_buyer_fee_cash_declaration_events(
    declaration_id,checkout_id,tenant_id,order_id,buyer_user_id,event_type,
    previous_status,next_status,actor_type,actor_user_id,idempotency_key,reason_code,occurred_at
  ) VALUES (
    requested_declaration_id,checkout_row.checkout_id,checkout_row.tenant_id,
    checkout_row.order_id,checkout_row.buyer_user_id,
    CASE WHEN requested_decision='verify' THEN 'verified' ELSE 'rejected' END,
    'pending',CASE WHEN requested_decision='verify' THEN 'verified' ELSE 'rejected' END,
    'finance',actor,
    'fee-cash-review:'||requested_declaration_id::text||':'||requested_decision,
    CASE WHEN requested_decision='reject' THEN 'finance_rejected' ELSE 'finance_verified' END,now_at
  );
  RETURN jsonb_build_object(
    'kind',CASE WHEN requested_decision='verify' THEN 'verified' ELSE 'rejected' END,
    'declarationId',requested_declaration_id,'checkoutId',checkout_row.checkout_id,
    'checkoutState',next_checkout_state
  );
END;
$function$;

ALTER FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text,bytea,text)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
ALTER FUNCTION public.platform_list_buyer_fee_cash_declarations(integer)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
ALTER FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;

REVOKE ALL ON FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text,bytea,text)
  FROM PUBLIC,infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.platform_list_buyer_fee_cash_declarations(integer)
  FROM PUBLIC,infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text)
  FROM PUBLIC,infinyx_rinovyx_wallet_executor;

-- Functions are callable only through authenticated API handlers. The buyer
-- mutation route and finance review routes remain feature-gated until capture,
-- split accounting, refunds and seller-confirmation integration are complete.
GRANT EXECUTE ON FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text,bytea,text)
  TO infinyx_app;
GRANT EXECUTE ON FUNCTION public.platform_list_buyer_fee_cash_declarations(integer)
  TO infinyx_app;
GRANT EXECUTE ON FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text)
  TO infinyx_app;

COMMENT ON TABLE public.rinovyx_buyer_fee_cash_declarations IS
  'Separate buyer declaration and manual finance review of only the immutable cash remainder of a RINOVYX fee checkout; never a wallet or external bank integration.';
COMMENT ON FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text,bytea,text) IS
  'Records buyer-reported payment evidence for the server-snapshotted fee cash remainder only; never trusts a client amount or writes deposit_verified.';
COMMENT ON FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text) IS
  'Platform finance review command called only after API permission and fresh-MFA checks; verifies or rejects only the fee cash remainder and never writes legacy deposit events or revenue journals.';
`);

exports.down = () => {
  throw new Error('Migration 183 is forward-only to preserve fee cash declaration and finance review evidence.');
};
