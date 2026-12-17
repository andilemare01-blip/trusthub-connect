import assert from "node:assert/strict";
import test from "node:test";
import { importOpenData, readDataset } from "../lib/benita/open-data-import.ts";

test("the Overture Harare file holds unverified businesses with phone numbers and a licence", () => {
  const rows = readDataset("overture-harare-2026-12");
  assert.ok(rows.length > 9000);
  for (const row of rows.slice(0, 200)) {
    assert.equal(row.provenance_state, "POTENTIAL", "found online, never shown as verified");
    assert.equal(row.verification_status, "unverified");
    assert.match(String(row.phone), /^\+263\d{7,9}$/);
    assert.match(String(row.source_license), /CDLA-Permissive-2\.0/);
  }
  assert.ok(rows.some((row) => row.subcategory === "car repair" && row.city === "Harare"), "mechanics in Harare");
});

test("the import sends slices of 500, never overwrites, and says where to carry on", async () => {
  const sent: { rows: number; options: unknown }[] = [];
  const db = {
    from: (table: string) => ({
      select: () => ({ eq: () => ({ limit: async () => ({ data: table === "knowledge_sources" ? [{ id: "src-1" }] : [], error: null }) }) }),
      upsert: async (rows: Record<string, unknown>[], options: unknown) => { sent.push({ rows: rows.length, options }); assert.equal(rows[0].source_id, "src-1"); return { error: null }; },
    }),
  };
  const first = await importOpenData(db, "overture-harare-2026-12", 0, 1200);
  assert.deepEqual(sent.map((call) => call.rows), [500, 500, 200]);
  assert.deepEqual(sent[0].options, { onConflict: "source_id,source_record_id", ignoreDuplicates: true });
  assert.equal(first.next, 1200);
  const last = await importOpenData(db, "overture-harare-2026-12", first.total - 10, 5000);
  assert.equal(last.next, null);
});
