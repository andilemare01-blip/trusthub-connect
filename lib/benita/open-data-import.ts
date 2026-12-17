/**
 * Benita's open-data import: business lists published under an open licence (Overture Maps, CDLA-Permissive-2.0)
 * are loaded into knowledge_records as POTENTIAL / unverified, so search shows them as "Found online, check before
 * paying" until reviews and owners lift them. A record already imported is never overwritten.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";

export const OPEN_DATASETS = {
  "overture-harare-2026-12": { file: "data/benita/overture-harare-2026-12.json.gz", sourceKey: "overture" },
} as const;
export type OpenDataset = keyof typeof OPEN_DATASETS;

type Row = Record<string, unknown>;
interface ImportDb {
  from(table: string): {
    select(columns: string): { eq(column: string, value: unknown): { limit(count: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> } };
    upsert(rows: Row[], options: { onConflict: string; ignoreDuplicates: boolean }): PromiseLike<{ error: { message: string } | null }>;
  };
}

export function readDataset(name: OpenDataset, root = process.cwd()): Row[] {
  const buffer = readFileSync(path.join(root, OPEN_DATASETS[name].file));
  return JSON.parse(gunzipSync(buffer).toString("utf8")) as Row[];
}

/** Loads one slice of a dataset (from `offset`, up to `count` rows), so a run never outlasts the function's time limit. */
export async function importOpenData(db: ImportDb, name: OpenDataset, offset = 0, count = 5000): Promise<{ total: number; sent: number; next: number | null }> {
  const found = await db.from("knowledge_sources").select("id").eq("source_key", OPEN_DATASETS[name].sourceKey).limit(1);
  const sourceId = (found.data?.[0] as { id?: string } | undefined)?.id;
  if (!sourceId) throw new Error("Open data source is not registered.");
  const rows = readDataset(name);
  const slice = rows.slice(offset, offset + count);
  for (let start = 0; start < slice.length; start += 500) {
    const batch = slice.slice(start, start + 500).map((row) => ({ ...row, source_id: sourceId }));
    const result = await db.from("knowledge_records").upsert(batch, { onConflict: "source_id,source_record_id", ignoreDuplicates: true });
    if (result.error) throw new Error(`Import failed at row ${offset + start}: ${result.error.message.slice(0, 120)}`);
  }
  const next = offset + slice.length;
  return { total: rows.length, sent: slice.length, next: next < rows.length ? next : null };
}
