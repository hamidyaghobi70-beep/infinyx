import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/179_rinovyx_buyer_growth_preferences_and_saved_searches.cjs", import.meta.url), "utf8"
);

describe("RINOVYX buyer growth preferences and saved searches migration", () => {
  it("creates private buyer preference, explicit interest and saved-search tables", () => {
    expect(migration).toContain("rinovyx_buyer_growth_preferences");
    expect(migration).toContain("rinovyx_buyer_interest_categories");
    expect(migration).toContain("rinovyx_buyer_saved_searches");
    expect(migration).toContain("personalization_enabled boolean NOT NULL DEFAULT false");
    expect(migration).toContain("PRIMARY KEY (buyer_user_id,category_code)");
    expect(migration).toContain("COALESCE(category_code,'')");
    expect(migration).toContain("length(normalized_query) BETWEEN 2 AND 120");
  });

  it("forces buyer isolation and denies direct application table access", () => {
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("current_setting('app.user_id',true)");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).toContain("TO infinyx_rinovyx_buyer_engagement_executor");
    expect(migration).toContain("GRANT UPDATE (personalization_enabled,version,updated_at)");
    expect(migration).not.toContain("GRANT SELECT,INSERT,UPDATE,DELETE ON public.rinovyx_buyer_growth_preferences");
  });

  it("uses fixed-search-path security-definer functions with authenticated server identity", () => {
    expect(migration).toContain("SET search_path = pg_catalog, public SET row_security = off");
    expect(migration).toContain("rinovyx_buyer_engagement_actor()");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_growth_preferences() TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_set_buyer_growth_preferences(boolean,text[]) TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_saved_searches(integer) TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_save_buyer_search(text,text) TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_delete_buyer_saved_search(uuid) TO infinyx_app");
  });

  it("validates category codes, normalizes searches and caps each buyer at fifty saved searches", () => {
    expect(migration).toContain("cardinality(categories) > 8");
    expect(migration).toContain("array_position(categories,NULL)");
    expect(migration).toContain(String.raw`regexp_replace(btrim(requested_query),'\s+',' ','g')`);
    expect(migration).toContain("saved_count >= 50");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("ON CONFLICT DO NOTHING");
  });

  it("does not enable behavioral tracking, notifications, or external marketing", () => {
    expect(migration).not.toMatch(/page_view|product_viewed|notification_provider|send_message|email|sms|instagram|gateway|psp|bank/iu);
  });

  it("is forward-only because buyer-owned preference and search records must remain auditable", () => {
    expect(migration).toContain("Migration 179 is forward-only");
  });
});
