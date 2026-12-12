exports.shorthands = undefined;

/**
 * Storefront subdomain identity. Additive only; no DNS, TLS, hosting, publishing
 * or production migration is performed by this source change.
 */
exports.up = pgm => {
  pgm.sql(\`
    ALTER TABLE public.tenants
      ADD COLUMN storefront_slug varchar(40),
      ADD COLUMN storefront_status varchar(16) NOT NULL DEFAULT 'draft',
      ADD COLUMN storefront_published_at timestamptz,
      ADD CONSTRAINT tenants_storefront_slug_shape CHECK (
        storefront_slug IS NULL OR (
          storefront_slug = lower(storefront_slug)
          AND storefront_slug ~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]
          AND storefront_slug NOT IN (
            'www', 'app', 'api', 'admin', 'support', 'mail', 'static', 'cdn', 'status', 'auth'
          )
        )
      ),
      ADD CONSTRAINT tenants_storefront_status_shape CHECK (
        storefront_status IN ('draft', 'published', 'suspended')
      ),
      ADD CONSTRAINT tenants_storefront_publish_consistency CHECK (
        (storefront_status = 'published' AND storefront_slug IS NOT NULL AND storefront_published_at IS NOT NULL)
        OR (storefront_status <> 'published' AND storefront_published_at IS NULL)
      );

    CREATE UNIQUE INDEX tenants_storefront_slug_unique
      ON public.tenants (storefront_slug)
      WHERE storefront_slug IS NOT NULL;

    COMMENT ON COLUMN public.tenants.storefront_slug IS
      'Unique public store label; served as slug.rinovyx.ir after wildcard DNS and TLS are explicitly configured.';
    COMMENT ON COLUMN public.tenants.storefront_status IS
      'Public storefront lifecycle. Draft is private; only published stores are publicly resolvable.';
  \`);
};

exports.down = () => {
  throw new Error('Migration 051 is forward-only to preserve published storefront identity history.');
};

          AND storefront_slug NOT IN (
            'www', 'app', 'api', 'admin', 'support', 'mail', 'static', 'cdn', 'status', 'auth'
          )
        )
      ),
      ADD CONSTRAINT tenants_storefront_status_shape CHECK (
        storefront_status IN ('draft', 'published', 'suspended')
      ),
      ADD CONSTRAINT tenants_storefront_publish_consistency CHECK (
        (storefront_status = 'published' AND storefront_slug IS NOT NULL AND storefront_published_at IS NOT NULL)
        OR (storefront_status <> 'published' AND storefront_published_at IS NULL)
      );

    CREATE UNIQUE INDEX tenants_storefront_slug_unique
      ON public.tenants (storefront_slug)
      WHERE storefront_slug IS NOT NULL;

    COMMENT ON COLUMN public.tenants.storefront_slug IS
      'Unique public store label; served as slug.rinovyx.ir after wildcard DNS and TLS are explicitly configured.';
    COMMENT ON COLUMN public.tenants.storefront_status IS
      'Public storefront lifecycle. Draft is private; only published stores are publicly resolvable.';
  \`);
};

exports.down = () => {
  throw new Error('Migration 051 is forward-only to preserve published storefront identity history.');
};
