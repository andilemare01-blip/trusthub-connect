/**
 * What customers are told about a business's trust, worked out by the database's trust engine (trust_refresh) from
 * every review in the app and on WhatsApp. The score itself is never shown; the rating, what a business is known
 * for, what people complain about and a warning are.
 */

export interface TrustSummary {
  businessId: string;
  rating: number;
  reviews: number;
  verifiedVisits: number;
  knownFor: string[];
  complaints: string[];
  verified: boolean;
  warning: boolean;
  /** Only when a warning was approved: what the reviews describe, e.g. "took a deposit and did not deliver". */
  warningReasons: string[];
}

/** The ten Trust DNA qualities from the original TrustHub app, in customers' words. */
export const TRUST_DNA: Record<string, string> = {
  customer_service: "customer service",
  speed: "speed",
  reliability: "reliability",
  honesty: "honesty",
  quality: "quality of work",
  value: "value for money",
  friendliness: "friendly service",
  professionalism: "professionalism",
  cleanliness: "cleanliness",
  availability: "being easy to reach",
};

const words = (codes: string[]) => codes.map((code) => TRUST_DNA[code] ?? code.replace(/_/g, " ")).join(", ");
const stars = (rating: number) => (Math.round(rating * 10) / 10).toFixed(1);

/** One line under a search result, or null when nobody has reviewed the business yet. */
export function trustLine(trust: TrustSummary | null | undefined): string | null {
  if (!trust) return null;
  if (trust.warning) return `⚠️ Customers have reported problems${trust.warningReasons.length ? ` (${trust.warningReasons.slice(0, 2).join("; ")})` : ""}. Be careful and never pay upfront.`;
  if (!trust.reviews) return null;
  const parts = [`⭐ ${stars(trust.rating)} from ${trust.reviews} review${trust.reviews === 1 ? "" : "s"}`];
  if (trust.verified) parts.push("✅ TrustHub verified");
  if (trust.knownFor.length) parts.push(`known for ${words(trust.knownFor.slice(0, 2))}`);
  if (trust.complaints.length) parts.push(`some mention ${words(trust.complaints.slice(0, 1))} issues`);
  return parts.join(" · ");
}

/** "In short" for one business: what you are likely to experience there, in plain words. */
export function trustInShort(name: string, trust: TrustSummary): string {
  if (trust.warning) return `⚠️ *${name}*: customers have reported problems${trust.warningReasons.length ? `, including: ${trust.warningReasons.join("; ")}` : ""}. If you use them, don't pay upfront.`;
  const lines = [`*${name}*: ⭐ ${stars(trust.rating)} from ${trust.reviews} review${trust.reviews === 1 ? "" : "s"}${trust.verifiedVisits ? `, ${trust.verifiedVisits} from verified visits` : ""}.`];
  if (trust.knownFor.length) lines.push(`People like their ${words(trust.knownFor)}.`);
  if (trust.complaints.length) lines.push(`Some people complain about ${words(trust.complaints)}, so it's worth agreeing the details first.`);
  return lines.join(" ");
}

/**
 * Trusted businesses first and warned ones last; businesses nobody has reviewed keep their place in between.
 * Stable, so the search's own order (and the suburb grouping applied after it) still holds among equals.
 */
export function orderByTrust<T>(results: T[], trustOf: (item: T) => TrustSummary | null | undefined): T[] {
  const rank = (item: T) => {
    const trust = trustOf(item);
    if (!trust) return 1;
    if (trust.warning) return 3;
    if (trust.verified || (trust.reviews >= 2 && trust.rating >= 4)) return 0;
    if (trust.reviews >= 2 && trust.rating < 2.5) return 2;
    return 1;
  };
  return results.map((item, index) => ({ item, index, rank: rank(item) })).sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.item);
}

/** The trust facts the AI may use in a conversation, so it can say what people have experienced. */
export function trustForAi(trust: TrustSummary | null | undefined) {
  if (!trust) return null;
  return { rating: Math.round(trust.rating * 10) / 10, reviews: trust.reviews, verifiedVisits: trust.verifiedVisits, knownFor: trust.knownFor.map((code) => TRUST_DNA[code] ?? code), commonComplaints: trust.complaints.map((code) => TRUST_DNA[code] ?? code), trusthubVerified: trust.verified, warning: trust.warning ? trust.warningReasons : null };
}
