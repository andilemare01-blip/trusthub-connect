/**
 * What's in demand: what people ask TrustHub for, what they asked for and did not find,
 * which help they requested, and which skills employers are advertising for.
 * Everything is counted from TrustHub's own records; nothing is estimated.
 */

export interface Tally { label: string; count: number }

export interface DemandRow {
  service: string;
  asks: number;
  notFound: number;
  helpRequests: number;
  helpers: number;
  towns: string[];
}

export interface DemandReport {
  days: number;
  city: string | null;
  totals: { searches: number; helpRequests: number; jobAdverts: number };
  services: DemandRow[];
  gaps: DemandRow[];
  skillsWanted: Tally[];
  /** The questions asked most often, worded as people asked them. */
  topQuestions: Tally[];
  /** The latest questions nothing answered, newest first: what Benita should learn next. */
  unanswered: { text: string; city: string | null; kind: string }[];
}

/** Roles, most specific first, so "Sales and Administration Officer" counts as sales, not admin. */
const ROLES: [string, RegExp][] = [
  ["Drivers & riders", /\b(driver|drivers|chauffeur|truck|rider|riders|delivery)\b/i],
  ["Nurses & health workers", /\b(nurse|nursing|midwife|clinician|health worker|doctor|medical officer|pharmacist|radiograph|laborator)/i],
  ["Teachers & lecturers", /\b(teacher|lecturer|tutor|professor|educator|house master|matron)\b/i],
  ["Engineers", /\bengineer/i],
  ["Accountants & finance", /\b(accountant|accounting|accounts|finance|financial|auditor|audit|bookkeep|credit|tax)\b/i],
  ["Sales & marketing", /\b(sales|marketing|marketer|business development|brand|promoter|merchandis)/i],
  ["IT & developers", /\b(developer|software|it officer|it support|ict|data scien|data analyst|network|systems admin|programmer|web)\b/i],
  ["Procurement & logistics", /\b(procurement|supply chain|logistic|stores|warehouse|buyer|purchasing)\b/i],
  ["Chefs & waiters", /\b(chef|cook|waiter|waitress|barman|bartender|kitchen)\b/i],
  ["Security guards", /\b(security|guard)\b/i],
  ["Cleaners & housekeeping", /\b(cleaner|cleaning|housekeep|maid|domestic)\b/i],
  ["Electricians & artisans", /\b(electrician|plumber|welder|fitter|carpenter|mechanic|artisan|technician|fabricator|installer|installers|machine operator|boilermaker)\b/i],
  ["Farming & agronomy", /\b(agronom|farm|agric|horticult|livestock|veterinar)/i],
  ["Admin & reception", /\b(admin|administrator|administration|receptionist|secretary|clerk|personal assistant|assistant to|office)\b/i],
  ["Legal & compliance", /\b(legal|lawyer|compliance|paralegal)\b/i],
  ["HR", /\b(human resource|hr |hr$|talent|recruit)/i],
  ["Managers", /\b(manager|director|head of|supervisor|coordinator|lead)\b/i],
  ["Graduate trainees & interns", /\b(intern|internship|graduate trainee|trainee|attachment)\b/i],
];

/** The kind of role a job advert is for, or null when it fits none. */
export function jobRole(title: string): string | null {
  for (const [role, pattern] of ROLES) if (pattern.test(title)) return role;
  return null;
}

const key = (value: string) => value.trim().toLocaleLowerCase();

export function tally(labels: (string | null | undefined)[], limit = 5): Tally[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of labels) {
    if (!raw?.trim()) continue;
    const entry = counts.get(key(raw)) ?? { label: raw.trim(), count: 0 };
    entry.count += 1;
    counts.set(key(raw), entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

export interface DemandInput {
  days: number;
  city: string | null;
  searches: { category: string | null; city: string | null; resultCount: number }[];
  needs: { service: string | null; city: string | null }[];
  helpers: { service: string | null; city: string | null }[];
  jobTitles: string[];
  /** Every logged question, newest first: searches, questions to Wisdom, and messages nothing understood. */
  questions?: { text: string | null; city: string | null; journey: string; resultCount: number }[];
}

/** Searches and help requests counted per service; gaps are services asked for that came back empty or have no helpers. */
export function buildDemandReport(input: DemandInput): DemandReport {
  const rows = new Map<string, DemandRow & { townSet: Set<string> }>();
  const row = (service: string) => {
    const found = rows.get(key(service));
    if (found) return found;
    const created = { service: service.trim(), asks: 0, notFound: 0, helpRequests: 0, helpers: 0, towns: [], townSet: new Set<string>() };
    rows.set(key(service), created);
    return created;
  };
  for (const search of input.searches) {
    if (!search.category?.trim()) continue;
    const entry = row(search.category);
    entry.asks += 1;
    if (search.resultCount === 0) entry.notFound += 1;
    if (search.city) entry.townSet.add(search.city);
  }
  for (const need of input.needs) {
    if (!need.service?.trim()) continue;
    const entry = row(need.service);
    entry.asks += 1;
    entry.helpRequests += 1;
    if (need.city) entry.townSet.add(need.city);
  }
  for (const helper of input.helpers) {
    if (!helper.service?.trim()) continue;
    const entry = rows.get(key(helper.service));
    if (entry) entry.helpers += 1;
  }
  const services = [...rows.values()]
    .map(({ townSet, ...rest }) => ({ ...rest, towns: [...townSet].sort() }))
    .sort((a, b) => b.asks - a.asks || a.service.localeCompare(b.service));
  return {
    days: input.days,
    city: input.city,
    totals: { searches: input.searches.length, helpRequests: input.needs.length, jobAdverts: input.jobTitles.length },
    services: services.slice(0, 25),
    gaps: services.filter((entry) => entry.notFound > 0 || (entry.helpRequests > 0 && entry.helpers === 0)).slice(0, 10),
    skillsWanted: tally(input.jobTitles.map(jobRole), 8),
    topQuestions: tally((input.questions ?? []).map((item) => item.text?.replace(/\s+/g, " ").replace(/[?.!]+$/, "").trim() || null), 10).filter((item) => item.count > 1),
    unanswered: unansweredQuestions(input.questions ?? []),
  };
}

/** The newest questions that found nothing, one per wording. */
function unansweredQuestions(questions: NonNullable<DemandInput["questions"]>): DemandReport["unanswered"] {
  const seen = new Set<string>();
  const out: DemandReport["unanswered"] = [];
  for (const item of questions) {
    const text = item.text?.replace(/\s+/g, " ").replace(/[?.!]+$/, "").trim();
    if (!text || item.resultCount > 0 || seen.has(text.toLocaleLowerCase())) continue;
    seen.add(text.toLocaleLowerCase());
    out.push({ text, city: item.city, kind: item.journey === "unclear" ? "not understood" : item.journey === "find" ? "search found nothing" : item.journey });
    if (out.length === 15) break;
  }
  return out;
}
