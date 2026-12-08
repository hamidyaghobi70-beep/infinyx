exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE rinovyx_product_categories (
      slug varchar(64) PRIMARY KEY,
      label_fa varchar(120) NOT NULL,
      parent_slug varchar(64),
      listing_type varchar(24) NOT NULL DEFAULT 'physical',
      sort_order integer NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      CONSTRAINT rinovyx_product_categories_parent_fk
        FOREIGN KEY (parent_slug) REFERENCES rinovyx_product_categories(slug),
      CONSTRAINT rinovyx_product_categories_listing_type
        CHECK (listing_type IN ('physical', 'digital', 'service', 'custom')),
      CONSTRAINT rinovyx_product_categories_label_nonempty
        CHECK (char_length(btrim(label_fa)) BETWEEN 1 AND 120)
    );

    INSERT INTO rinovyx_product_categories (slug, label_fa, parent_slug, listing_type, sort_order) VALUES
    ('apparel', 'پوشاک، کیف و کفش', NULL, 'physical', 10),
    ('jewelry-accessories', 'زیورآلات، اکسسوری و محصولات تزئینی', NULL, 'physical', 20),
    ('handicrafts-art', 'صنایع‌دستی، هنری و محصولات دست‌ساز', NULL, 'physical', 30),
    ('beauty-personal-care', 'لوازم آرایشی، بهداشتی و مراقبت شخصی', NULL, 'physical', 40),
    ('home-kitchen-decor', 'خانه، آشپزخانه و دکوراسیون', NULL, 'physical', 50),
    ('toys-kids', 'اسباب‌بازی و محصولات کودک', NULL, 'physical', 60),
    ('books-stationery', 'کتاب، لوازم‌التحریر و محصولات فرهنگی', NULL, 'physical', 70),
    ('food-grocery', 'مواد غذایی و خوراکی‌های خانگی', NULL, 'physical', 80),
    ('tools-equipment-parts', 'ابزار، تجهیزات و قطعات', NULL, 'physical', 90),
    ('mobile-computer-accessories', 'لوازم جانبی موبایل و کامپیوتر', NULL, 'physical', 100),
    ('consumer-electronics', 'موبایل، لپ‌تاپ و کالای دیجیتال گران‌قیمت', NULL, 'physical', 110),
    ('sports-leisure', 'لوازم ورزشی و سرگرمی', NULL, 'physical', 120),
    ('custom-gifts', 'محصولات سفارشی و هدیه', NULL, 'custom', 130),
    ('automotive-motorcycle', 'خودرو و موتورسیکلت', NULL, 'physical', 140),
    ('home-appliances', 'لوازم خانگی برقی', NULL, 'physical', 150),
    ('furniture-bedding', 'مبلمان و کالای خواب', NULL, 'physical', 160),
    ('building-decoration', 'ساختمان و دکوراسیون', NULL, 'physical', 170),
    ('flowers-plants', 'گل و گیاه', NULL, 'physical', 180),
    ('pets', 'حیوانات خانگی', NULL, 'physical', 190),
    ('agriculture', 'محصولات کشاورزی', NULL, 'physical', 200),
    ('medical-equipment', 'تجهیزات پزشکی', NULL, 'physical', 210),
    ('office-equipment', 'تجهیزات اداری', NULL, 'physical', 220),
    ('music-arts', 'موسیقی و هنر', NULL, 'physical', 230),
    ('games-entertainment', 'بازی و سرگرمی', NULL, 'physical', 240),
    ('fragrance', 'عطر و محصولات خوشبوکننده', NULL, 'physical', 250),
    ('digital-goods', 'محصولات دیجیتال', NULL, 'digital', 260),
    ('services', 'خدمات', NULL, 'service', 270),
    ('travel-outdoor', 'سفر و تفریح', NULL, 'physical', 280),
    ('other', 'سایر محصولات', NULL, 'physical', 999);

    ALTER TABLE products ADD COLUMN category_slug varchar(64);
    UPDATE products SET category_slug = 'other';
    ALTER TABLE products ALTER COLUMN category_slug SET NOT NULL;
    ALTER TABLE products ALTER COLUMN category_slug SET DEFAULT 'other';
    ALTER TABLE products ADD CONSTRAINT products_category_fk
      FOREIGN KEY (category_slug) REFERENCES rinovyx_product_categories(slug);
    CREATE INDEX products_tenant_category_active_idx
      ON products (tenant_id, category_slug) WHERE archived_at IS NULL;

    ALTER TABLE rinovyx_product_categories ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_product_categories FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_product_categories_read ON rinovyx_product_categories
      FOR SELECT USING (is_active = true);
    GRANT SELECT ON rinovyx_product_categories TO infinyx_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX products_tenant_category_active_idx;
    ALTER TABLE products DROP CONSTRAINT products_category_fk, DROP COLUMN category_slug;
    DROP TABLE rinovyx_product_categories;
  `);
};
