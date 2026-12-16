exports.shorthands = undefined;

/**
 * Moves storefront-submitted buyer contact data out of the seller-visible
 * customers table. Seller APIs keep only a non-identifying placeholder.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_private_buyer_contacts (
      customer_id uuid PRIMARY KEY
        REFERENCES public.customers(customer_id) ON DELETE CASCADE,
      tenant_id text NOT NULL
        REFERENCES public.tenants(id) ON DELETE CASCADE,
      buyer_name varchar(160) NOT NULL,
      buyer_email varchar(254),
      buyer_phone varchar(32),
      buyer_notes varchar(1000),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_private_buyer_contact_name_shape
        CHECK (buyer_name = btrim(buyer_name) AND char_length(buyer_name) BETWEEN 1 AND 160),
      CONSTRAINT rinovyx_private_buyer_contact_email_shape
        CHECK (buyer_email IS NULL OR (buyer_email = btrim(buyer_email) AND char_length(buyer_email) BETWEEN 3 AND 254)),
      CONSTRAINT rinovyx_private_buyer_contact_phone_shape
        CHECK (buyer_phone IS NULL OR (buyer_phone = btrim(buyer_phone) AND char_length(buyer_phone) BETWEEN 1 AND 32)),
      CONSTRAINT rinovyx_private_buyer_contact_notes_shape
        CHECK (buyer_notes IS NULL OR char_length(buyer_notes) <= 1000)
    );

    ALTER TABLE public.rinovyx_private_buyer_contacts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_private_buyer_contacts FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_private_buyer_contacts_tenant_scope
      ON public.rinovyx_private_buyer_contacts
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_private_buyer_contacts FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_private_buyer_contacts FROM infinyx_app;

    CREATE FUNCTION public.rinovyx_capture_private_website_buyer()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF NEW.source = 'website' THEN
        INSERT INTO public.rinovyx_private_buyer_contacts
          (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes)
        VALUES
          (NEW.customer_id, NEW.tenant_id, NEW.name, NEW.email, NEW.phone, NEW.notes)
        ON CONFLICT (customer_id) DO NOTHING;

        UPDATE public.customers
           SET name = 'خریدار خصوصی',
               email = NULL,
               phone = NULL,
               notes = NULL,
               updated_at = clock_timestamp()
         WHERE customer_id = NEW.customer_id
           AND tenant_id = NEW.tenant_id;
      END IF;
      RETURN NULL;
    END;
    $function$;

    CREATE TRIGGER rinovyx_capture_private_website_buyer
      AFTER INSERT ON public.customers
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_capture_private_website_buyer();

    CREATE FUNCTION public.rinovyx_keep_website_buyer_private()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF OLD.source = 'website' THEN
        NEW.name := 'خریدار خصوصی';
        NEW.email := NULL;
        NEW.phone := NULL;
        NEW.notes := NULL;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_keep_website_buyer_private
      BEFORE UPDATE ON public.customers
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_keep_website_buyer_private();

    REVOKE ALL ON FUNCTION public.rinovyx_capture_private_website_buyer() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_keep_website_buyer_private() FROM PUBLIC;

    INSERT INTO public.rinovyx_private_buyer_contacts
      (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes)
    SELECT customer.customer_id, customer.tenant_id, customer.name,
           customer.email, customer.phone, customer.notes
      FROM public.customers customer
     WHERE customer.source = 'website'
    ON CONFLICT (customer_id) DO NOTHING;

    UPDATE public.customers customer
       SET name = 'خریدار خصوصی',
           email = NULL,
           phone = NULL,
           notes = NULL,
           updated_at = clock_timestamp()
     WHERE customer.source = 'website';
  `);
};

exports.down = () => {
  throw new Error('Migration 066 is forward-only to preserve buyer privacy and private contact evidence.');
};
