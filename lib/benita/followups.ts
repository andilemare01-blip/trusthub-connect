/**
 * Benita's next-day follow-up. A search that found nothing in TrustHub is looked up again overnight
 * (the benita-ingest "gaps" job searches the map and the web). Twice a day this checks each of those
 * searches once more and, when something now matches, messages the person who asked: "Earlier you asked
 * for a welder in Kwekwe. Here's what I've found since." One message per person per search, ever.
 */
import { benitaLine, sortByArea, type BenitaResult } from "./index.ts";
import type { OutgoingMessage } from "../helpers/network.ts";

export interface UnansweredSearch {
  id: number;
  identityId: string;
  category: string;
  city: string;
  area: string | null;
  createdAt: string;
}

export interface FollowupDeps {
  /** Searches that found nothing, newest first, not yet followed up. */
  unanswered(sinceIso: string, limit: number): Promise<UnansweredSearch[]>;
  search(category: string, city: string): Promise<BenitaResult[]>;
  /** Sends within the 24-hour window, or as the update template outside it; null when it could not be sent. */
  send(identityId: string, message: OutgoingMessage): Promise<"interactive" | "template" | null>;
  markFollowedUp(ids: number[], found: number, at: string): Promise<void>;
}

const fold = (value: string) => value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A result that is plainly the thing asked for, by name, category or subcategory, not a near relation. */
export function plainlyIs(result: Pick<BenitaResult, "name" | "category" | "subcategory">, category: string): boolean {
  const wanted = fold(category).replace(/s$/, "");
  if (wanted.length < 3) return false;
  const stem = wanted.length > 5 ? wanted.slice(0, wanted.length - 2) : wanted;
  return fold(`${result.name} ${result.category ?? ""} ${result.subcategory ?? ""}`).includes(stem);
}

/** The follow-up message: what was asked, what Benita found, honestly labelled by place and trust. */
export function followupMessage(search: Pick<UnansweredSearch, "category" | "city" | "area">, found: BenitaResult[]): OutgoingMessage {
  const place = search.area ? `${search.area}, ${search.city}` : search.city;
  const inArea = search.area ? found.filter((result) => fold(`${result.area ?? ""} ${result.address ?? ""}`).includes(fold(search.area!))) : found;
  const lead = search.area && !inArea.length
    ? `Earlier you asked for a *${search.category}* in ${place}. I still haven't found one in ${search.area}, but these are in other parts of ${search.city}:`
    : `Earlier you asked for a *${search.category}* in ${place}. Here's what I've found since:`;
  const text = [lead, "", ...found.slice(0, 3).map((result, index) => benitaLine(result, index)), "", "Check them before you pay anything. Reply *menu* for more."].join("\n");
  return {
    text,
    interactive: { type: "button", body: text.slice(0, 1024), buttons: [{ id: "menu.find", title: "Search again" }, { id: "btn.menu", title: "Main menu" }] },
    template: { kind: "update", buttonPayloads: ["menu.find"], params: [`I found ${Math.min(found.length, 3)} ${search.category} option${found.length === 1 ? "" : "s"} in ${search.city} for what you asked earlier.`] },
  };
}

/** One pass: re-check unanswered searches from the last 46 hours and message whoever now has an answer. */
export async function runGapFollowups(deps: FollowupDeps, now: () => Date = () => new Date()): Promise<{ checked: number; sent: number; nothingYet: number; unsendable: number }> {
  const since = new Date(now().getTime() - 46 * 3_600_000).toISOString();
  const rows = await deps.unanswered(since, 300);
  // One message per person per search: "mechanic in Budiriro" asked three times is one follow-up.
  const groups = new Map<string, UnansweredSearch[]>();
  for (const row of rows) {
    const key = `${row.identityId}|${fold(row.category)}|${fold(row.city)}|${fold(row.area ?? "")}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  let sent = 0, nothingYet = 0, unsendable = 0;
  const looked = new Map<string, BenitaResult[]>();
  for (const group of groups.values()) {
    const first = group[0];
    const lookKey = `${fold(first.category)}|${fold(first.city)}`;
    if (!looked.has(lookKey)) looked.set(lookKey, (await deps.search(first.category, first.city).catch(() => [])).filter((result) => plainlyIs(result, first.category)));
    const found = sortByArea(looked.get(lookKey)!, first.area);
    if (!found.length) { nothingYet += 1; continue; }
    const how = await deps.send(first.identityId, followupMessage(first, found)).catch(() => null);
    if (!how) { unsendable += 1; continue; }
    await deps.markFollowedUp(group.map((row) => row.id), found.length, now().toISOString());
    sent += 1;
  }
  return { checked: groups.size, sent, nothingYet, unsendable };
}
