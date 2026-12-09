/**
 * Supabase implementation of the helpers network store. Server-only: it is
 * built with the service-role client and every table it touches is closed to
 * the public by row-level security. Errors carry the operation name only.
 */
import type { AlertPatch, AlertStatus, Helper, HelperPatch, HelpersStore, Need, NeedAlert, NeedPatch, NewHelper, NewNeed } from "./store.ts";
import type { Urgency } from "./parse.ts";

type Row = Record<string, unknown>;
interface Result { data: Row | Row[] | null; error: { message: string; code?: string } | null }
export interface HelpersQuery extends PromiseLike<Result> {
  select(columns?: string): HelpersQuery;
  insert(values: Row | Row[]): HelpersQuery;
  update(values: Row): HelpersQuery;
  eq(column: string, value: unknown): HelpersQuery;
  neq(column: string, value: unknown): HelpersQuery;
  in(column: string, values: readonly unknown[]): HelpersQuery;
  ilike(column: string, pattern: string): HelpersQuery;
  gte(column: string, value: string): HelpersQuery;
  gt(column: string, value: string): HelpersQuery;
  lte(column: string, value: string): HelpersQuery;
  is(column: string, value: null): HelpersQuery;
  order(column: string, options?: { ascending?: boolean }): HelpersQuery;
  limit(count: number): HelpersQuery;
  maybeSingle(): PromiseLike<Result>;
}
export interface HelpersDbClient { from(table: string): HelpersQuery }

class HelpersStoreError extends Error {
  constructor(operation: string, error: { message: string; code?: string }) {
    super(`${operation} failed${error.code ? ` (${error.code})` : ""}.`);
    this.name = "HelpersStoreError";
  }
}

function rows(result: Result, operation: string): Row[] {
  if (result.error) throw new HelpersStoreError(operation, result.error);
  if (!result.data) return [];
  return Array.isArray(result.data) ? result.data : [result.data];
}
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" ? value : Number(value) || 0);
const isDuplicate = (result: Result) => result.error?.code === "23505";
/** Escapes LIKE wildcards so a town name matches itself only. */
const exact = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const HELPER_COLUMNS = "id,whatsapp_identity_id,display_name,service_id,service_label,city,areas,intro,status,verified,jobs_done,rating_sum,rating_count,alerts_received,alerts_answered,last_alerted_at,created_at";
const NEED_COLUMNS = "id,code,requester_identity_id,service_id,service_label,city,area,detail,urgency,status,alerted_count,chosen_helper_id,chosen_at,followup_due_at,followup_sent_at,outcome,rating,expires_at,created_at";
const ALERT_COLUMNS = "id,need_id,helper_id,status,channel,sent_at,responded_at";

function toHelper(row: Row): Helper {
  return {
    id: String(row.id), identityId: String(row.whatsapp_identity_id), displayName: str(row.display_name), serviceId: String(row.service_id), serviceLabel: String(row.service_label),
    city: String(row.city), areas: Array.isArray(row.areas) ? row.areas.map(String) : [], intro: str(row.intro), status: row.status as Helper["status"], verified: row.verified === true,
    jobsDone: num(row.jobs_done), ratingSum: num(row.rating_sum), ratingCount: num(row.rating_count), alertsReceived: num(row.alerts_received), alertsAnswered: num(row.alerts_answered),
    lastAlertedAt: str(row.last_alerted_at), createdAt: String(row.created_at),
  };
}
function toNeed(row: Row): Need {
  return {
    id: String(row.id), code: String(row.code), requesterIdentityId: String(row.requester_identity_id), serviceId: String(row.service_id), serviceLabel: String(row.service_label),
    city: String(row.city), area: str(row.area), detail: str(row.detail), urgency: (row.urgency ?? "flexible") as Urgency, status: row.status as Need["status"], alertedCount: num(row.alerted_count),
    chosenHelperId: str(row.chosen_helper_id), chosenAt: str(row.chosen_at), followupDueAt: str(row.followup_due_at), followupSentAt: str(row.followup_sent_at),
    outcome: (str(row.outcome) as Need["outcome"]) ?? null, rating: row.rating == null ? null : num(row.rating), expiresAt: String(row.expires_at), createdAt: String(row.created_at),
  };
}
function toAlert(row: Row): NeedAlert {
  return { id: String(row.id), needId: String(row.need_id), helperId: String(row.helper_id), status: row.status as AlertStatus, channel: (str(row.channel) as NeedAlert["channel"]) ?? null, sentAt: String(row.sent_at), respondedAt: str(row.responded_at) };
}
function helperPatch(patch: HelperPatch): Row {
  const map: Record<string, string> = { status: "status", displayName: "display_name", jobsDone: "jobs_done", ratingSum: "rating_sum", ratingCount: "rating_count", alertsReceived: "alerts_received", alertsAnswered: "alerts_answered", lastAlertedAt: "last_alerted_at", areas: "areas", city: "city" };
  const row: Row = { updated_at: new Date().toISOString() };
  for (const [key, value] of Object.entries(patch)) if (map[key]) row[map[key]] = value;
  return row;
}
function needPatch(patch: NeedPatch): Row {
  const map: Record<string, string> = { status: "status", alertedCount: "alerted_count", chosenHelperId: "chosen_helper_id", chosenAt: "chosen_at", followupDueAt: "followup_due_at", followupSentAt: "followup_sent_at", outcome: "outcome", rating: "rating", closedAt: "closed_at" };
  const row: Row = {};
  for (const [key, value] of Object.entries(patch)) if (map[key]) row[map[key]] = value;
  return row;
}

export class SupabaseHelpersStore implements HelpersStore {
  private readonly db: HelpersDbClient;
  constructor(db: HelpersDbClient) { this.db = db; }

  async saveHelper(input: NewHelper): Promise<{ helper: Helper; created: boolean }> {
    const existing = rows(await this.db.from("connect_helpers").select(HELPER_COLUMNS).eq("whatsapp_identity_id", input.identityId).eq("service_id", input.serviceId).limit(1), "Read helper")[0];
    if (existing) {
      const patch: Row = { city: input.city, areas: input.areas, status: "active", updated_at: new Date().toISOString() };
      if (input.displayName) patch.display_name = input.displayName;
      if (input.intro) patch.intro = input.intro;
      const updated = rows(await this.db.from("connect_helpers").update(patch).eq("id", existing.id).select(HELPER_COLUMNS), "Update helper")[0];
      return { helper: toHelper(updated ?? existing), created: false };
    }
    const inserted = await this.db.from("connect_helpers").insert({
      whatsapp_identity_id: input.identityId, display_name: input.displayName, service_id: input.serviceId, service_label: input.serviceLabel, city: input.city,
      areas: input.areas, intro: input.intro, source_message_id: input.sourceMessageId,
    }).select(HELPER_COLUMNS);
    if (isDuplicate(inserted)) return await this.saveHelper(input);
    return { helper: toHelper(rows(inserted, "Save helper")[0]), created: true };
  }

  async helpersOf(identityId: string): Promise<Helper[]> {
    return rows(await this.db.from("connect_helpers").select(HELPER_COLUMNS).eq("whatsapp_identity_id", identityId).neq("status", "removed").order("created_at").limit(20), "Read helpers").map(toHelper);
  }
  async getHelper(id: string): Promise<Helper | null> {
    const row = rows(await this.db.from("connect_helpers").select(HELPER_COLUMNS).eq("id", id).limit(1), "Read helper")[0];
    return row ? toHelper(row) : null;
  }
  async updateHelper(id: string, patch: HelperPatch): Promise<void> {
    rows(await this.db.from("connect_helpers").update(helperPatch(patch)).eq("id", id), "Update helper");
  }
  async candidates(serviceId: string, city: string): Promise<Helper[]> {
    return rows(await this.db.from("connect_helpers").select(HELPER_COLUMNS).eq("service_id", serviceId).ilike("city", exact(city)).eq("status", "active").limit(200), "Read candidates").map(toHelper);
  }
  async alertCounts(helperIds: string[], sinceIso: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (!helperIds.length) return counts;
    for (const row of rows(await this.db.from("connect_need_alerts").select("helper_id").in("helper_id", helperIds).gte("sent_at", sinceIso).limit(2000), "Count alerts")) {
      const id = String(row.helper_id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }

  async createNeed(input: NewNeed): Promise<{ need: Need; created: boolean }> {
    if (input.sourceMessageId) {
      const existing = rows(await this.db.from("connect_needs").select(NEED_COLUMNS).eq("source_message_id", input.sourceMessageId).limit(1), "Read need")[0];
      if (existing) return { need: toNeed(existing), created: false };
    }
    let code = input.code;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await this.db.from("connect_needs").insert({
        code, requester_identity_id: input.requesterIdentityId, service_id: input.serviceId, service_label: input.serviceLabel, city: input.city, area: input.area,
        detail: input.detail?.slice(0, 500) ?? null, urgency: input.urgency, source_message_id: input.sourceMessageId, expires_at: input.expiresAt,
      }).select(NEED_COLUMNS);
      if (!isDuplicate(result)) return { need: toNeed(rows(result, "Create need")[0]), created: true };
      if (input.sourceMessageId) {
        const existing = rows(await this.db.from("connect_needs").select(NEED_COLUMNS).eq("source_message_id", input.sourceMessageId).limit(1), "Read need")[0];
        if (existing) return { need: toNeed(existing), created: false };
      }
      code = `N${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
    }
    throw new Error("Create need failed: no free code.");
  }
  async getNeed(id: string): Promise<Need | null> {
    const row = rows(await this.db.from("connect_needs").select(NEED_COLUMNS).eq("id", id).limit(1), "Read need")[0];
    return row ? toNeed(row) : null;
  }
  async needByCode(code: string): Promise<Need | null> {
    const row = rows(await this.db.from("connect_needs").select(NEED_COLUMNS).eq("code", code).limit(1), "Read need")[0];
    return row ? toNeed(row) : null;
  }
  async updateNeed(id: string, patch: NeedPatch): Promise<void> {
    rows(await this.db.from("connect_needs").update(needPatch(patch)).eq("id", id), "Update need");
  }
  async openNeeds(serviceId: string, city: string, limit: number): Promise<Need[]> {
    return rows(await this.db.from("connect_needs").select(NEED_COLUMNS).eq("service_id", serviceId).ilike("city", exact(city)).eq("status", "open").gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(limit), "Read open needs").map(toNeed);
  }
  async needsSince(identityId: string, sinceIso: string): Promise<number> {
    return rows(await this.db.from("connect_needs").select("id").eq("requester_identity_id", identityId).gte("created_at", sinceIso).limit(50), "Count needs").length;
  }
  async dueFollowups(nowIso: string, limit: number): Promise<Need[]> {
    return rows(await this.db.from("connect_needs").select(NEED_COLUMNS).eq("status", "matched").is("followup_sent_at", null).lte("followup_due_at", nowIso).limit(limit), "Read follow-ups").map(toNeed);
  }
  async expireNeeds(nowIso: string): Promise<number> {
    return rows(await this.db.from("connect_needs").update({ status: "expired", closed_at: nowIso }).eq("status", "open").lte("expires_at", nowIso).select("id"), "Expire needs").length;
  }

  async recordAlert(needId: string, helperId: string, status: AlertStatus, channel: NeedAlert["channel"]): Promise<NeedAlert | null> {
    const result = await this.db.from("connect_need_alerts").insert({ need_id: needId, helper_id: helperId, status, channel }).select(ALERT_COLUMNS);
    if (isDuplicate(result)) return null;
    return toAlert(rows(result, "Record alert")[0]);
  }
  async getAlert(id: string): Promise<NeedAlert | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const row = rows(await this.db.from("connect_need_alerts").select(ALERT_COLUMNS).eq("id", id).limit(1), "Read alert")[0];
    return row ? toAlert(row) : null;
  }
  async updateAlert(id: string, patch: AlertPatch): Promise<void> {
    const row: Row = {};
    if (patch.status) row.status = patch.status;
    if (patch.respondedAt !== undefined) row.responded_at = patch.respondedAt;
    if (patch.channel !== undefined) row.channel = patch.channel;
    rows(await this.db.from("connect_need_alerts").update(row).eq("id", id), "Update alert");
  }
  async alertsFor(needId: string): Promise<NeedAlert[]> {
    return rows(await this.db.from("connect_need_alerts").select(ALERT_COLUMNS).eq("need_id", needId).order("sent_at").limit(50), "Read alerts").map(toAlert);
  }

  async person(identityId: string): Promise<{ phone: string; name: string | null } | null> {
    const row = rows(await this.db.from("whatsapp_identities").select("phone_number,display_name").eq("id", identityId).limit(1), "Read person")[0];
    return row && str(row.phone_number) ? { phone: String(row.phone_number), name: str(row.display_name) } : null;
  }
  async lastInboundAt(identityId: string): Promise<string | null> {
    const conversations = rows(await this.db.from("conversations").select("id").eq("whatsapp_identity_id", identityId).order("last_message_at", { ascending: false }).limit(5), "Read conversations");
    if (!conversations.length) return null;
    const message = rows(await this.db.from("conversation_messages").select("created_at").in("conversation_id", conversations.map((row) => row.id)).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1), "Read last message")[0];
    return message ? str(message.created_at) : null;
  }
}
