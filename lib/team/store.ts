/** The small lookups the live WhatsApp bot needs from the chief of staff, kept apart so the webhook stays light. */

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export interface ChiefDb {
  rpc: Rpc;
  from(table: string): {
    select(columns: string): { eq(column: string, value: unknown): { limit(count: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> }; order(column: string, options: { ascending: boolean }): { limit(count: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> } };
    insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
  };
}

/** The founders' WhatsApp numbers, kept in benita_settings under founder_whatsapp ("2637..., 2637..."). */
export async function founderNumbers(db: ChiefDb): Promise<string[]> {
  const found = await db.from("benita_settings").select("value").eq("key", "founder_whatsapp").limit(1);
  const value = (found.data?.[0] as { value?: unknown } | undefined)?.value;
  return typeof value === "string" ? value.split(/[,;\s]+/).map((number) => number.replace(/\D/g, "")).filter((number) => number.length >= 9) : [];
}

/** The latest briefing, for a founder who types "brief" on WhatsApp. */
export async function latestBriefing(db: ChiefDb): Promise<string | null> {
  const latest = await db.from("connect_chief_briefings").select("text,created_at").order("created_at", { ascending: false }).limit(1);
  const row = latest.data?.[0] as { text?: unknown } | undefined;
  return typeof row?.text === "string" ? row.text : null;
}
