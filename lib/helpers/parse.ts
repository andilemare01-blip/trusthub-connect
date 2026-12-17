/**
 * Understanding for the helpers network, deterministic and testable:
 * "I need a plumber in Avondale today, geyser leaking" is a need;
 * "I'm a plumber in Avondale and Borrowdale" is someone offering to help.
 * No AI and no database. The service comes from the shared taxonomy, the
 * place from the same town and suburb lists the rest of Connect uses.
 */
import { SERVICE_TAXONOMY, normalizeServiceText, type ServiceConcept } from "../discovery/service-taxonomy.ts";
import { correctTown, parsePlace } from "../connect/parse.ts";

export type Urgency = "now" | "today" | "week" | "flexible";

/** Families where a person or small team does the work, so a job alert makes sense. Shops, hospitals and government do not. */
const HELPER_FAMILIES = new Set(["home", "automotive", "personal", "technology", "education", "events", "transport", "professional", "food", "property", "agriculture"]);
/** Concepts inside those families that are places to go, not people to send. */
const NOT_HELPERS = new Set(["restaurant", "takeaway", "cafe", "car_dealership", "auto_parts", "school", "college", "venue", "gym", "sports_facility", "bus", "funeral"]);

export interface ServiceMatch { id: string; label: string }

export function helperService(concept: ServiceConcept | null | undefined): ServiceMatch | null {
  if (!concept || !HELPER_FAMILIES.has(concept.family) || NOT_HELPERS.has(concept.id)) return null;
  return { id: concept.id, label: concept.label };
}

/** The one service a short phrase is about ("plumber", "fix my fridge"); null when unknown, ambiguous or not a helper service. */
export function resolveService(text: string): ServiceMatch | null {
  const intent = SERVICE_TAXONOMY.resolve(text);
  if (intent?.kind === "concept") return helperService(intent.concept);
  if (intent?.kind === "ambiguous") {
    const usable = intent.options.filter((option) => helperService(option));
    if (usable.length === 1) return helperService(usable[0]);
    // "mechanic, car won't start" also sounds like roadside help; the trade the person named wins.
    const padded = ` ${SERVICE_TAXONOMY.correctTypos(normalizeServiceText(text))} `;
    const named = usable.filter((option) => SERVICE_TAXONOMY.searchTerms(option).some((term) => padded.includes(` ${term} `)));
    return named.length === 1 ? helperService(named[0]) : null;
  }
  return null;
}

export function serviceLabel(id: string): string {
  return SERVICE_TAXONOMY.concept(id)?.label ?? id.replace(/_/g, " ");
}

const NEED_CUE = /\b(?:i\s+need|we\s+need|i\s*(?:am|'m|m)\s+looking\s+for|looking\s+for|searching\s+for|anyone\s+(?:who\s+)?(?:knows?|has)|does\s+anyone\s+know|who\s+(?:can|does|fixes|repairs)|can\s+(?:someone|anyone)|need\s+(?:a|an|someone|somebody)|i\s+want\s+(?:a|an|someone)|recommend\s+(?:a|an|me)|help\s+me\s+find)\b/i;
const OFFER_CUE = /^\s*(?:hi|hello|hey)?[\s,!.]*(?:i\s*(?:am|'m|m)|we\s*(?:are|'re)|my\s+name\s+is\s+\S+(?:\s+\S+)?\s+(?:and\s+)?i\s*(?:am|'m|m))\s+(?:a|an|qualified|experienced|professional|certified|registered)?\s*(?:a|an)?\s*\S/i;
const OFFER_DO = /\b(?:i|we)\s+(?:do|offer|provide|fix|repair|install|build|teach|tutor|clean|paint|cut|braid|make)\b/i;
const NOT_OFFER = /\b(?:looking for|need|want|searching|anyone|who can|where can|is there)\b/i;

export function urgencyOf(text: string): Urgency {
  if (/\b(?:now|asap|urgent(?:ly)?|emergency|right away|immediately|quick(?:ly)?)\b/i.test(text)) return "now";
  if (/\b(?:today|tonight|this (?:morning|afternoon|evening))\b/i.test(text)) return "today";
  if (/\b(?:tomorrow|this week|weekend|saturday|sunday|monday|tuesday|wednesday|thursday|friday)\b/i.test(text)) return "week";
  return "flexible";
}

export const URGENCY_LABEL: Record<Urgency, string> = { now: "urgent, now", today: "today", week: "this week", flexible: "when convenient" };

export interface ParsedPlace { city: string | null; area: string | null }

export function placeOf(text: string): ParsedPlace {
  const place = parsePlace(text);
  return { city: place.city ? correctTown(place.city) ?? place.city : null, area: place.area };
}

/** Every suburb or town named in "Avondale, Borrowdale and Mt Pleasant": a helper's working areas. */
export function areasOf(text: string): string[] {
  const parts = text.split(/,|\band\b|&|\//i).map((part) => part.trim()).filter(Boolean);
  const found = new Set<string>();
  for (const part of parts) {
    const place = parsePlace(` in ${part} `);
    if (place.area) found.add(place.area);
  }
  return [...found].slice(0, 8);
}

export interface ParsedNeed { service: ServiceMatch | null; place: ParsedPlace; urgency: Urgency; detail: string }

/** A message asking for someone to do a job, or null when it is not one. */
export function detectNeed(text: string): ParsedNeed | null {
  const message = text.trim();
  if (message.length < 6 || message.length > 500 || !NEED_CUE.test(message)) return null;
  const service = resolveService(message);
  if (!service) return null;
  return { service, place: placeOf(message), urgency: urgencyOf(message), detail: message };
}

export interface ParsedOffer { service: ServiceMatch | null; place: ParsedPlace; areas: string[] }

/** "I'm a plumber in Avondale" or "I do braids in Chitungwiza": someone offering a service. */
export function detectOffer(text: string): ParsedOffer | null {
  const message = text.trim();
  if (message.length < 8 || message.length > 400 || NOT_OFFER.test(message)) return null;
  if (!OFFER_CUE.test(message) && !OFFER_DO.test(message)) return null;
  const service = resolveService(message);
  if (!service) return null;
  const place = placeOf(message);
  const areas = areasOf(message);
  return { service, place, areas: areas.length ? areas : place.area ? [place.area] : [] };
}

/** "HELP N12345" from a shared link: someone answering a need they saw in a group. */
export function sharedNeedCode(text: string): string | null {
  return /^\s*(?:help|job|need)\s*#?\s*(N\d{5})\s*$/i.exec(text)?.[1]?.toUpperCase() ?? null;
}

export function needCode(random: () => number = Math.random): string {
  return `N${String(Math.floor(random() * 100000)).padStart(5, "0")}`;
}
