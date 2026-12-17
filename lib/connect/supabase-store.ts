import type { TrustSummary } from "../trust/summary.ts";
/**
 * Supabase implementation of the Connect store. Server-only: it is built with
 * the service-role client, and every table it writes is closed to the public
 * by row-level security. Errors are thrown with the operation name only, never
 * with row contents or phone numbers.
 */
import type { NewsItem, PersonSummary, TownSignals } from "./store.ts";
import type { AccountLinkResult, AreaPulse, ConnectStore, CreditReason, DirectoryBusiness, IdentityActivity, Listing, ListingQuery, NewBusinessSubmission, NewListing, NewReview, ReviewCard, ReviewItem, ReviewQuery, ScamSummary, SearchLogEntry } from "./store.ts";
import { median, reviewMatches } from "./store.ts";
import { liveFacts } from "./cards.ts";
import { buildDemandReport, type DemandReport } from "../demand/report.ts";
import { listingPrice, refineListings } from "./store.ts";
import { benitaFacts, benitaSearch, type BenitaFact, type BenitaQuery, type BenitaResult, type BenitaRpcClient } from "../benita/index.ts";

type Row = Record<string, unknown>;
interface Result { data: Row | Row[] | null; error: { message: string; code?: string } | null; count?: number | null }
/** The subset of the Supabase query builder this store uses. */
export interface ConnectQuery extends PromiseLike<Result> {
  select(columns?: string, options?: { count?: "exact"; head?: boolean }): ConnectQuery;
  insert(values: Row | Row[]): ConnectQuery;
  update(values: Row): ConnectQuery;
  eq(column: string, value: unknown): ConnectQuery;
  neq(column: string, value: unknown): ConnectQuery;
  in(column: string, values: readonly unknown[]): ConnectQuery;
  ilike(column: string, pattern: string): ConnectQuery;
  gte(column: string, value: string): ConnectQuery;
  not(column: string, operator: string, value: unknown): ConnectQuery;
  or(filters: string): ConnectQuery;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): ConnectQuery;
  limit(count: number): ConnectQuery;
  maybeSingle(): PromiseLike<Result>;
  single(): PromiseLike<Result>;
}
export interface ConnectDbClient {
  from(table: string): ConnectQuery;
  /** Present on the real Supabase client; Benita reads through these database functions. */
  rpc?: BenitaRpcClient["rpc"];
}

const BUSINESS_COLUMNS = "id,name,category,city,area,address,phone,reviews_count";
const LISTING_COLUMNS = "id,intent,category,title,price_text,price_min,city,area,phone,status,created_at,source_url,expires_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTITY = /^\d{1,18}$/;

class ConnectStoreError extends Error {
  readonly code?: string;
  constructor(operation: string, error: { message: string; code?: string }) {
    super(`${operation} failed${error.code ? ` (${error.code})` : ""}.`);
    this.name = "ConnectStoreError";
    this.code = error.code;
  }
}

function rows(result: Result, operation: string): Row[] {
  if (result.error) throw new ConnectStoreError(operation, result.error);
  if (!result.data) return [];
  return Array.isArray(result.data) ? result.data : [result.data];
}
function count(result: Result, operation: string): number {
  if (result.error) throw new ConnectStoreError(operation, result.error);
  return typeof result.count === "number" ? result.count : 0;
}
const isDuplicate = (result: Result) => result.error?.code === "23505";
const text = (value: unknown): string | null => typeof value === "string" ? value : null;
/** Escapes a user-typed term for an ilike pattern. */
const like = (value: string) => value.replace(/[\\%_]/g, "\\$&");
/** Terms placed inside a PostgREST or() filter may not contain its separators. */
const orTerm = (value: string) => value.replace(/[,()*:"\\%_]/g, " ").trim();
function identity(id: string): string {
  if (!IDENTITY.test(id)) throw new Error("Invalid WhatsApp identity id.");
  return id;
}
const since = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

function business(row: Row): DirectoryBusiness {
  return {
    id: String(row.id), name: String(row.name ?? ""), category: text(row.category), city: text(row.city), area: text(row.area),
    phone: text(row.phone), reviewsCount: typeof row.reviews_count === "number" ? row.reviews_count : null, address: text(row.address),
  };
}

function listing(row: Row): Listing {
  return {
    id: String(row.id), intent: String(row.intent) as Listing["intent"], category: String(row.category ?? "general"), title: String(row.title ?? ""),
    priceText: text(row.price_text), city: text(row.city), area: text(row.area), phone: text(row.phone),
    status: String(row.status) as Listing["status"], createdAt: String(row.created_at ?? ""), sourceUrl: text(row.source_url),
  };
}

/** A web listing past its expiry date is no longer offered, even before a clean-up job marks it. */
const live = (row: Row) => typeof row.expires_at !== "string" || Date.parse(row.expires_at) > Date.now();

const PRICE_LABELS: Record<string, string> = { property: "Rent", phones: "Phones", electronics: "Electronics", vehicles: "Vehicles", furniture: "Furniture", jobs: "Wages offered", food: "Food", clothing: "Clothing" };

/** Benita's shared secret, read once per server instance. */
let benitaSecret: string | null = null;

export class SupabaseConnectStore implements ConnectStore {
  private readonly db: ConnectDbClient;

  constructor(db: ConnectDbClient) { this.db = db; }

  async findCard(code: string): Promise<ReviewCard | null> {
    const found = rows(await this.db.from("connect_review_cards").select("id,code,status,business_id").eq("code", code.toUpperCase()).limit(1), "Read review card");
    if (!found[0]) return null;
    const card = found[0];
    const linked = typeof card.business_id === "string" ? await this.getBusiness(card.business_id) : null;
    return { id: String(card.id), code: String(card.code), status: String(card.status) as ReviewCard["status"], business: linked };
  }

  async searchDirectory(name: string, city: string | null, limit: number, anywhere = false): Promise<DirectoryBusiness[]> {
    const run = async (term: string) => {
      let query = this.db.from("businesses").select(BUSINESS_COLUMNS).ilike("name", `%${like(term)}%`);
      if (city) query = query.ilike("city", like(city));
      return rows(await query.order("reviews_count", { ascending: false, nullsFirst: false }).limit(limit), "Search businesses").map(business);
    };
    const exact = await run(name.trim());
    if (exact.length) return exact;
    // "Sunny Bakery Chinhoyi" may be stored as "Sunny Bakeries"; try the longest word on its own.
    const longest = name.split(/\s+/).filter((word) => word.length >= 4).sort((a, b) => b.length - a.length)[0];
    const loose = longest && longest !== name.trim() ? await run(longest) : [];
    if (loose.length || !city || !anywhere) return loose;
    // Not in the town given ("Clevers Hotel, Zvishavane" is in Chiredzi): the same name anywhere, so the person can pick it.
    return await this.searchDirectory(name, null, limit);
  }

  async getBusiness(id: string): Promise<DirectoryBusiness | null> {
    if (!UUID.test(id)) return null;
    const found = rows(await this.db.from("businesses").select(BUSINESS_COLUMNS).eq("id", id).limit(1), "Read business");
    return found[0] ? business(found[0]) : null;
  }

  async saveReminder(reminder: { identityId: string; cardCode: string; businessName: string; dueAt: string }): Promise<void> {
    await this.closeReminder(reminder.identityId, reminder.cardCode);
    const result = await this.db.from("connect_review_reminders").insert({ whatsapp_identity_id: identity(reminder.identityId), card_code: reminder.cardCode, business_name: reminder.businessName, due_at: reminder.dueAt });
    if (result.error) throw new ConnectStoreError("Save reminder", result.error);
  }

  async openReminder(identityId: string): Promise<{ cardCode: string } | null> {
    const found = rows(await this.db.from("connect_review_reminders").select("card_code").eq("whatsapp_identity_id", identity(identityId)).eq("status", "sent")
      .gte("sent_at", new Date(Date.now() - 12 * 3_600_000).toISOString()).order("sent_at", { ascending: false }).limit(1), "Read reminder");
    return found[0] ? { cardCode: String(found[0].card_code) } : null;
  }

  async closeReminder(identityId: string, cardCode: string): Promise<void> {
    const result = await this.db.from("connect_review_reminders").update({ status: "done" }).eq("whatsapp_identity_id", identity(identityId)).eq("card_code", cardCode).in("status", ["scheduled", "sent"]);
    if (result.error) throw new ConnectStoreError("Close reminder", result.error);
  }

  async sourceWebsites(): Promise<{ name: string; website: string }[]> {
    const found = rows(await this.db.from("knowledge_sources").select("name,base_url").eq("benita_enabled", true).limit(50), "Read source websites");
    return found.filter((row) => typeof row.base_url === "string" && row.base_url).map((row) => ({ name: String(row.name), website: String(row.base_url) }));
  }

  async linkAccount(code: string, identityId: string): Promise<AccountLinkResult> {
    const rpc = this.db.rpc;
    if (!rpc) throw new Error("Linking an account needs the Supabase client.");
    const { data, error } = await rpc.call(this.db, "connect_finish_link", { p_code: code, p_identity: identityId });
    if (error) throw new ConnectStoreError("Link account", error);
    const result = (data ?? {}) as { status?: AccountLinkResult["status"]; name?: string | null };
    return { status: result.status ?? "expired", name: result.name ?? null };
  }

  async recordCardOpen(cardId: string): Promise<void> {
    const result = await this.db.from("connect_card_taps").insert({ card_id: cardId, channel: "whatsapp" });
    if (result.error) throw new ConnectStoreError("Record card open", result.error);
  }

  async businessFacts(businessId: string): Promise<string[]> {
    if (!UUID.test(businessId)) return [];
    const facts = await liveFacts(this.db, businessId);
    await Promise.all(facts.map((fact) => this.db.rpc?.("biz_announcement_seen", { p_id: fact.id })));
    return facts.map((fact) => fact.text);
  }

  async lastReview(identityId: string, businessId: string): Promise<{ createdAt: string; rating: number; text: string } | null> {
    if (!UUID.test(businessId)) return null;
    const found = rows(await this.db.from("trusthub_connect_reviews").select("created_at,rating,review_text")
      .eq("whatsapp_identity_id", identity(identityId)).eq("directory_business_id", businessId).neq("status", "rejected")
      .order("created_at", { ascending: false }).limit(1), "Read previous review");
    const latest = found[0];
    return latest ? { createdAt: String(latest.created_at), rating: Number(latest.rating), text: String(latest.review_text ?? "") } : null;
  }

  async searchReviews(query: ReviewQuery): Promise<ReviewItem[]> {
    // Recent reviews first; the filter runs here because the set is small and the match rules must match the in-memory store.
    const [connect, app] = await Promise.all([
      this.db.from("trusthub_connect_reviews")
        .select("id,rating,review_text,status,verified_visit,created_at,directory_business_id")
        .in("status", ["published", "pending"]).order("created_at", { ascending: false }).limit(300),
      // Reviews written in the TrustHub app. WhatsApp reviews copied into that table are skipped, so nothing shows twice.
      this.db.from("reviews")
        .select("id,rating,comment,created_at,business_id_uuid,verified_visit")
        .not("user_id", "like", "whatsapp:%").not("business_id_uuid", "is", null).order("created_at", { ascending: false }).limit(300),
    ]);
    const reviews = [
      ...rows(connect, "Search reviews").map((row) => ({ id: row.id, rating: row.rating, text: row.review_text, verified: row.verified_visit === true, checked: row.status === "published", createdAt: row.created_at, businessId: row.directory_business_id })),
      ...rows(app, "Search app reviews").map((row) => ({ id: row.id, rating: row.rating, text: row.comment, verified: row.verified_visit === true, checked: true, createdAt: row.created_at, businessId: row.business_id_uuid })),
    ].sort((a, b) => Date.parse(String(b.createdAt)) - Date.parse(String(a.createdAt)));
    const ids = [...new Set(reviews.map((row) => String(row.businessId)).filter(Boolean))];
    if (!ids.length) return [];
    const businesses = new Map(rows(await this.db.from("businesses").select(BUSINESS_COLUMNS).in("id", ids).limit(300), "Read review businesses").map((row) => [String(row.id), business(row)]));
    const items: ReviewItem[] = [];
    for (const row of reviews) {
      const found = businesses.get(String(row.businessId));
      if (!found) continue;
      const item: ReviewItem = { id: String(row.id), rating: Number(row.rating), text: String(row.text ?? ""), verifiedVisit: row.verified, checked: row.checked, createdAt: String(row.createdAt ?? ""), business: found };
      if (reviewMatches(item, query)) items.push(item);
      if (items.length >= query.limit) break;
    }
    return items;
  }

  async saveReview(review: NewReview): Promise<{ id: string; status: "published" | "pending" }> {
    const status = review.verifiedVisit ? "published" : "pending";
    const inserted = await this.db.from("trusthub_connect_reviews").insert({
      ...(review.submittedBusiness ? { business_id: review.businessId } : { directory_business_id: review.businessId }), whatsapp_identity_id: identity(review.identityId), rating: review.rating,
      review_text: review.text, is_anonymous: false, source_channel: "whatsapp", status, verified_visit: review.verifiedVisit,
      card_code: review.cardCode, source_message_id: review.sourceMessageId,
    }).select("id,status").single();
    if (isDuplicate(inserted)) {
      const existing = rows(await this.db.from("trusthub_connect_reviews").select("id,status").eq("source_message_id", review.sourceMessageId).limit(1), "Read saved review");
      if (existing[0]) return { id: String(existing[0].id), status: existing[0].status === "published" ? "published" : "pending" };
    }
    const saved = rows(inserted, "Save review")[0];
    if (!saved) throw new Error("Save review returned no row.");
    return { id: String(saved.id), status: saved.status === "published" ? "published" : "pending" };
  }

  async saveBusinessSubmission(submission: NewBusinessSubmission): Promise<{ id: string }> {
    const inserted = await this.db.from("trusthub_connect_businesses").insert({
      name: submission.name, category: submission.category, city: submission.city, area: submission.area, phone: submission.phone,
      country: "Zimbabwe", source_channel: "whatsapp", status: "pending",
      verification_notes: "Submitted through TrustHub Connect on WhatsApp; not yet verified.",
      submitted_by_whatsapp_identity_id: identity(submission.identityId), possible_duplicate_of: submission.possibleDuplicateOf,
      source_message_id: submission.sourceMessageId,
    }).select("id").single();
    if (isDuplicate(inserted)) {
      const existing = rows(await this.db.from("trusthub_connect_businesses").select("id").eq("source_message_id", submission.sourceMessageId).limit(1), "Read saved business");
      if (existing[0]) return { id: String(existing[0].id) };
    }
    const saved = rows(inserted, "Save business submission")[0];
    if (!saved) throw new Error("Save business submission returned no row.");
    return { id: String(saved.id) };
  }

  async saveListing(item: NewListing): Promise<{ id: string }> {
    const digits = item.phone.replace(/\D/g, "");
    const inserted = await this.db.from("trusthub_connect_listings").insert({
      title: item.title, description: item.description, category: item.category, intent: item.intent,
      price_text: item.priceText, currency: item.currency, price_min: item.priceMin, phone: item.phone || null,
      whatsapp_url: digits ? `https://wa.me/${digits}` : null, country: "Zimbabwe", city: item.city, area: item.area,
      source_channel: "whatsapp", source_text: item.sourceText, status: "pending",
      verification_notes: "Posted by the person themselves through TrustHub Connect on WhatsApp; not independently verified.",
      whatsapp_identity_id: identity(item.identityId), source_message_id: item.sourceMessageId,
    }).select("id").single();
    if (isDuplicate(inserted)) {
      const existing = rows(await this.db.from("trusthub_connect_listings").select("id").eq("source_message_id", item.sourceMessageId).limit(1), "Read saved listing");
      if (existing[0]) return { id: String(existing[0].id) };
    }
    const saved = rows(inserted, "Save listing")[0];
    if (!saved) throw new Error("Save listing returned no row.");
    return { id: String(saved.id) };
  }

  async searchListings(query: ListingQuery): Promise<Listing[]> {
    // The database searches every live listing (area, budget, rent or buy, words); the query below is the fallback.
    const rpc = this.db.rpc;
    if (rpc) {
      const result = await rpc.call(this.db, "benita_listings", {
        p_intents: query.intents, p_category: query.category ?? null, p_city: query.city ?? null, p_area: query.area ?? null,
        p_words: query.words.filter((word) => word.length >= 2).slice(0, 8), p_max_price: query.maxPrice ?? null, p_deal: query.deal ?? null,
        p_limit: query.limit, p_exclude: query.exclude ?? null,
      });
      if (!result.error && Array.isArray(result.data)) {
        return (result.data as Row[]).map((row) => ({ ...listing(row), withinBudget: row.within_budget !== false }));
      }
      console.error(JSON.stringify({ event: "connect.listing_rpc_failed", detail: result.error?.message?.slice(0, 200) ?? "no rows" }));
    }
    let builder = this.db.from("trusthub_connect_listings").select(LISTING_COLUMNS).in("intent", query.intents).in("status", ["approved", "pending"]);
    if (query.city) builder = builder.ilike("city", like(query.city));
    const terms = query.words.map(orTerm).filter((word) => word.length >= 3);
    // Categories are stored as "Property" by the collectors and "property" by the app, so the match ignores case.
    const clauses = [...terms.map((word) => `title.ilike.*${word}*`), ...terms.map((word) => `description.ilike.*${word}*`), ...(query.category ? [`category.ilike.${orTerm(query.category)}`] : [])];
    if (clauses.length) builder = builder.or(clauses.join(","));
    // The area must match too ("Borrowdale"); a second or() is ANDed with the first.
    const area = query.area ? orTerm(query.area) : "";
    if (area.length >= 3) builder = builder.or(`area.ilike.*${area}*,title.ilike.*${area}*,description.ilike.*${area}*`);
    const found = rows(await builder.order("created_at", { ascending: false }).limit(query.maxPrice || query.deal || area ? 120 : Math.min(query.limit * 3, 30)), "Search listings").filter(live);
    // Checked listings first, then the ones closest to the budget.
    return refineListings(found.map((row) => ({ ...listing(row), price: listingPrice(row.price_min, text(row.price_text)) })), query);
  }

  async logSearch(entry: SearchLogEntry): Promise<void> {
    const result = await this.db.from("connect_search_log").insert({
      whatsapp_identity_id: entry.identityId && IDENTITY.test(entry.identityId) ? entry.identityId : null,
      journey: entry.journey, category: entry.category?.slice(0, 80) ?? null, city: entry.city?.slice(0, 80) ?? null, area: entry.area?.slice(0, 80) ?? null,
      query_text: entry.queryText?.slice(0, 200) ?? null, result_count: Math.max(0, entry.resultCount), source_message_id: entry.sourceMessageId,
    });
    if (result.error && !isDuplicate(result)) throw new ConnectStoreError("Log search", result.error);
  }

  async countSearches(city: string, category: string, days: number): Promise<number> {
    return count(await this.db.from("connect_search_log").select("id", { count: "exact", head: true })
      .ilike("city", like(city)).ilike("category", like(category)).gte("created_at", since(days)), "Count searches");
  }

  async lastCity(identityId: string): Promise<string | null> {
    const found = rows(await this.db.from("connect_search_log").select("city").eq("whatsapp_identity_id", identity(identityId))
      .not("city", "is", null).order("created_at", { ascending: false }).limit(1), "Read last city");
    return text(found[0]?.city);
  }

  async demand(city: string | null, days: number): Promise<DemandReport> {
    const from = since(days);
    const inCity = <T extends { ilike(column: string, pattern: string): T }>(query: T) => (city ? query.ilike("city", like(city)) : query);
    const [searches, needs, helpers, jobs, questions] = await Promise.all([
      inCity(this.db.from("connect_search_log").select("category,city,result_count").gte("created_at", from).not("category", "is", null)).limit(5000),
      inCity(this.db.from("connect_needs").select("service_label,city").gte("created_at", from)).limit(5000),
      inCity(this.db.from("connect_helpers").select("service_label,city").eq("status", "active")).limit(5000),
      inCity(this.db.from("trusthub_connect_listings").select("title").eq("intent", "recruiting").in("status", ["approved", "pending"]).gte("created_at", from)).limit(5000),
      inCity(this.db.from("connect_search_log").select("query_text,city,journey,result_count").gte("created_at", from).not("query_text", "is", null)).order("created_at", { ascending: false }).limit(3000),
    ]);
    return buildDemandReport({
      days, city,
      searches: rows(searches, "Read demand searches").map((row) => ({ category: text(row.category), city: text(row.city), resultCount: Number(row.result_count ?? 0) })),
      needs: rows(needs, "Read demand needs").map((row) => ({ service: text(row.service_label), city: text(row.city) })),
      helpers: rows(helpers, "Read demand helpers").map((row) => ({ service: text(row.service_label), city: text(row.city) })),
      jobTitles: rows(jobs, "Read demand job adverts").map((row) => String(row.title ?? "")).filter(Boolean),
      questions: rows(questions, "Read demand questions").map((row) => ({ text: text(row.query_text), city: text(row.city), journey: String(row.journey ?? ""), resultCount: Number(row.result_count ?? 0) })),
    });
  }

  async areaPulse(city: string, days: number): Promise<AreaPulse> {
    const from = since(days);
    const [searches, directoryNew, connectNew, listingsNew, priced] = await Promise.all([
      this.db.from("connect_search_log").select("category,result_count").ilike("city", like(city)).gte("created_at", from).not("category", "is", null).limit(2000),
      this.db.from("businesses").select("id", { count: "exact", head: true }).ilike("city", like(city)).gte("created_at", from),
      this.db.from("trusthub_connect_businesses").select("id", { count: "exact", head: true }).ilike("city", like(city)).eq("status", "approved").gte("created_at", from),
      this.db.from("trusthub_connect_listings").select("id", { count: "exact", head: true }).ilike("city", like(city)).in("status", ["approved", "pending"]).gte("created_at", from),
      this.db.from("trusthub_connect_listings").select("category,price_min,currency,intent").ilike("city", like(city)).in("status", ["approved", "pending"])
        .eq("currency", "USD").not("price_min", "is", null).gte("created_at", since(90)).limit(1000),
    ]);
    const tally = (entries: Row[]) => {
      const counts = new Map<string, number>();
      for (const entry of entries) {
        const label = String(entry.category ?? "").trim().toLocaleLowerCase();
        if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      return [...counts].map(([label, total]) => ({ label, count: total })).sort((a, b) => b.count - a.count).slice(0, 3);
    };
    const searchRows = rows(searches, "Read area searches");
    const prices = new Map<string, number[]>();
    for (const row of rows(priced, "Read area prices")) {
      const value = Number(row.price_min);
      if (!Number.isFinite(value) || value <= 0) continue;
      const key = String(row.category ?? "general");
      prices.set(key, [...(prices.get(key) ?? []), value]);
    }
    return {
      city,
      topSearches: tally(searchRows),
      notFound: tally(searchRows.filter((row) => Number(row.result_count) === 0)),
      newBusinesses: count(directoryNew, "Count new businesses") + count(connectNew, "Count new Connect businesses"),
      newListings: count(listingsNew, "Count new listings"),
      typicalPrices: [...prices].filter(([, values]) => values.length >= 3).map(([category, values]) => ({ label: PRICE_LABELS[category] ?? category, median: median(values), currency: "USD", samples: values.length }))
        .sort((a, b) => b.samples - a.samples).slice(0, 3),
    };
  }

  async scamSummary(phone: string, days: number): Promise<ScamSummary> {
    const found = rows(await this.db.from("connect_scam_reports").select("reason,created_at").eq("reported_phone", phone).neq("status", "dismissed")
      .gte("created_at", since(days)).order("created_at", { ascending: false }).limit(50), "Read scam reports");
    return { reports: found.length, reasons: found.slice(0, 2).map((row) => String(row.reason ?? "")).filter(Boolean), lastReportedAt: text(found[0]?.created_at) };
  }

  async saveScamReport(report: { phone: string; reason: string; identityId: string; sourceMessageId: string }): Promise<"saved" | "already_reported"> {
    const result = await this.db.from("connect_scam_reports").insert({ reported_phone: report.phone, reason: report.reason, reporter_identity_id: identity(report.identityId), source_message_id: report.sourceMessageId });
    if (isDuplicate(result)) return "already_reported";
    if (result.error) throw new ConnectStoreError("Save scam report", result.error);
    return "saved";
  }

  async saveFeedback(feedback: { message: string; identityId: string }): Promise<void> {
    // TrustHub's own feedback table, so the team sees app and WhatsApp feedback in one place.
    const result = await this.db.from("feedback").insert({ category: "connect_whatsapp", message: `[WhatsApp user #${identity(feedback.identityId)}] ${feedback.message}` });
    if (result.error) throw new ConnectStoreError("Save feedback", result.error);
  }

  async saveCorrection(correction: { businessIds: string[]; note: string; identityId: string }): Promise<void> {
    const ids = correction.businessIds.filter((id) => UUID.test(id)).slice(0, 10);
    if (!ids.length) return;
    const result = await this.db.from("connect_business_corrections").insert({ business_ids: ids, whatsapp_identity_id: Number(identity(correction.identityId)), note: correction.note.slice(0, 500) });
    if (result.error) throw new ConnectStoreError("Save correction", result.error);
  }

  async addCredits(identityId: string, delta: number, reason: CreditReason, reference: string): Promise<{ balance: number; added: boolean }> {
    const result = await this.db.from("connect_credit_ledger").insert({ whatsapp_identity_id: identity(identityId), delta, reason, reference: reference.slice(0, 200) });
    if (result.error && !isDuplicate(result)) throw new ConnectStoreError("Record credits", result.error);
    return { balance: await this.creditBalance(identityId), added: !result.error };
  }

  async creditBalance(identityId: string): Promise<number> {
    return rows(await this.db.from("connect_credit_ledger").select("delta").eq("whatsapp_identity_id", identity(identityId)).limit(5000), "Read credits")
      .reduce((sum, row) => sum + (Number(row.delta) || 0), 0);
  }

  async trustFor(businessIds: string[]): Promise<Map<string, TrustSummary>> {
    const ids = [...new Set(businessIds.filter((id) => UUID.test(id)))].slice(0, 100);
    if (!ids.length) return new Map();
    const found = rows(await this.db.from("business_trust").select("business_id,rating,reviews,verified_visits,known_for,complaints,status,scam_reasons").in("business_id", ids).limit(100), "Read trust");
    return new Map(found.map((row) => [String(row.business_id), {
      businessId: String(row.business_id), rating: Number(row.rating) || 0, reviews: Number(row.reviews) || 0, verifiedVisits: Number(row.verified_visits) || 0,
      knownFor: Array.isArray(row.known_for) ? row.known_for.map(String) : [], complaints: Array.isArray(row.complaints) ? row.complaints.map(String) : [],
      verified: row.status === "verified", warning: row.status === "warning",
      // Reasons are shown only once a person has approved the warning.
      warningReasons: row.status === "warning" && Array.isArray(row.scam_reasons) ? row.scam_reasons.map(String) : [],
    } satisfies TrustSummary]));
  }

  async benitaSearch(query: BenitaQuery): Promise<BenitaResult[]> {
    const rpc = this.db.rpc;
    if (!rpc) return [];
    return await benitaSearch({ rpc: (fn, args) => rpc.call(this.db, fn, args) }, query);
  }

  async currentFacts(prefix: string | null = null): Promise<BenitaFact[]> {
    const rpc = this.db.rpc;
    if (!rpc) return [];
    return await benitaFacts({ rpc: (fn, args) => rpc.call(this.db, fn, args) }, prefix);
  }

  /**
   * Asks Benita's collector to look something up live and save it. It authenticates with the shared secret
   * in benita_settings and never waits longer than the live lookup's own time budget.
   */
  async benitaLive(request: { text: string; city: string; terms: string[] }): Promise<number> {
    const base = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
    if (!base.startsWith("https://")) return 0;
    if (!benitaSecret) {
      const found = rows(await this.db.from("benita_settings").select("value").eq("key", "cron_secret").limit(1), "Read Benita settings");
      benitaSecret = typeof found[0]?.value === "string" ? found[0].value : null;
    }
    if (!benitaSecret) return 0;
    try {
      const response = await fetch(`${base}/functions/v1/benita-ingest`, {
        method: "POST", headers: { "content-type": "application/json", "x-benita-secret": benitaSecret },
        body: JSON.stringify({ action: "live", text: request.text, city: request.city, terms: request.terms }), signal: AbortSignal.timeout(14_000),
      });
      if (!response.ok) return 0;
      const body = await response.json() as { saved?: unknown };
      return Number(body.saved ?? 0) || 0;
    } catch (error) {
      console.error(JSON.stringify({ event: "benita.live_failed", errorType: error instanceof Error ? error.name : "unknown" }));
      return 0;
    }
  }

  async savePersonName(identityId: string, name: string): Promise<void> {
    const result = await this.db.from("whatsapp_identities").update({ display_name: name.slice(0, 60), name_asked_at: new Date().toISOString() }).eq("id", identity(identityId));
    if (result.error) throw new ConnectStoreError("Save name", result.error);
  }

  async markNameAsked(identityId: string): Promise<void> {
    await this.db.from("whatsapp_identities").update({ name_asked_at: new Date().toISOString() }).eq("id", identity(identityId));
  }

  async personSummary(identityId: string): Promise<PersonSummary> {
    const id = identity(identityId);
    const [person, searches, referral] = await Promise.all([
      this.db.from("whatsapp_identities").select("display_name,created_at").eq("id", id).limit(1),
      this.db.from("connect_search_log").select("query_text,category,city,created_at").eq("whatsapp_identity_id", id).order("created_at", { ascending: false }).limit(5),
      this.db.from("connect_referrals").select("agent_id").eq("whatsapp_identity_id", id).limit(1),
    ]);
    const row = (Array.isArray(person.data) ? person.data[0] : null) as Row | undefined;
    const agentId = (Array.isArray(referral.data) ? referral.data[0] as Row | undefined : undefined)?.agent_id;
    const agent = agentId ? await this.db.from("connect_agents").select("name").eq("id", agentId).limit(1) : null;
    return {
      name: text(row?.display_name),
      joinedAt: text(row?.created_at),
      agent: agent && Array.isArray(agent.data) ? text((agent.data[0] as Row | undefined)?.name) : null,
      recentSearches: (Array.isArray(searches.data) ? searches.data as Row[] : []).map((entry) => ({ text: String(entry.query_text ?? entry.category ?? ""), city: text(entry.city), at: String(entry.created_at ?? "") })),
    };
  }

  async news(query: { town?: string | null; text?: string | null; topics?: string[] | null; limit?: number }): Promise<NewsItem[]> {
    const rpc = this.db.rpc;
    if (!rpc) return [];
    const result = await rpc.call(this.db, "benita_news_latest", { p_topics: query.topics?.length ? query.topics : null, p_town: query.town ?? null, p_query: query.text ?? null, p_limit: query.limit ?? 5, p_days: query.text ? 60 : 14 });
    if (result.error || !Array.isArray(result.data)) return [];
    return (result.data as Row[]).map((row) => ({ title: String(row.title ?? ""), summary: text(row.summary), url: String(row.url ?? ""), source: String(row.source_name ?? ""), publishedAt: text(row.published_at), topics: Array.isArray(row.topics) ? row.topics.map(String) : [] }));
  }

  async signals(city: string): Promise<TownSignals | null> {
    const rpc = this.db.rpc;
    if (!rpc) return null;
    const result = await rpc.call(this.db, "benita_signals", { p_city: city });
    if (result.error || !result.data || typeof result.data !== "object") return null;
    const data = result.data as Record<string, unknown>;
    const list = (value: unknown) => Array.isArray(value) ? value as Row[] : [];
    const num = (value: unknown) => value === null || value === undefined || value === "" ? null : Number(value);
    return {
      facts: list(data.facts).map((row) => ({ key: String(row.key), label: String(row.label ?? row.key), value: num(row.value), previous: num(row.previous), unit: text(row.unit), currency: text(row.currency), asOf: String(row.asOf ?? "") })),
      rents: list(data.rents).map((row) => ({ area: String(row.area), median: Number(row.median), listings: Number(row.listings) })),
      cars: list(data.cars).map((row) => ({ model: String(row.model), median: Number(row.median), listings: Number(row.listings) })),
      jobsTotal: Number(data.jobsTotal ?? 0),
    };
  }

  async activity(identityId: string): Promise<IdentityActivity> {
    const id = identity(identityId);
    const [reviews, listings, businesses] = await Promise.all([
      this.db.from("trusthub_connect_reviews").select("id", { count: "exact", head: true }).eq("whatsapp_identity_id", id),
      this.db.from("trusthub_connect_listings").select("id", { count: "exact", head: true }).eq("whatsapp_identity_id", id),
      this.db.from("trusthub_connect_businesses").select("id", { count: "exact", head: true }).eq("submitted_by_whatsapp_identity_id", id),
    ]);
    return { reviews: count(reviews, "Count reviews"), listings: count(listings, "Count listings"), businesses: count(businesses, "Count businesses") };
  }
}
