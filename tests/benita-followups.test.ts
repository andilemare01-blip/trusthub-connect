import assert from "node:assert/strict";
import test from "node:test";
import { followupMessage, plainlyIs, runGapFollowups, type UnansweredSearch } from "../lib/benita/followups.ts";
import { buildDemandReport } from "../lib/demand/report.ts";
import type { BenitaResult } from "../lib/benita/index.ts";
import type { OutgoingMessage } from "../lib/helpers/network.ts";

function place(overrides: Partial<BenitaResult> = {}): BenitaResult {
  return { kind: "place", id: "p1", businessId: null, name: "Kwekwe Steel Welders", category: "Welding", subcategory: null, city: "Kwekwe", area: "Amaveni", phone: "+263771000000", whatsapp: null, website: null, address: null, priceText: null, intent: null, tier: "listed", tierLabel: "Listed, not verified", sourceKey: null, sourceUrl: null, score: 1, ...overrides };
}
const search = (overrides: Partial<UnansweredSearch> = {}): UnansweredSearch => ({ id: 1, identityId: "501", category: "welder", city: "Kwekwe", area: null, createdAt: "2026-12-15T20:00:00Z", ...overrides });

test("only results that are plainly the trade asked for count", () => {
  assert.equal(plainlyIs(place(), "welder"), true);
  assert.equal(plainlyIs(place({ name: "Amaveni Bakery", category: "Food" }), "welder"), false);
  assert.equal(plainlyIs(place({ name: "Budiriro Auto Mechanics", category: "Motoring" }), "mechanic"), true);
});

test("the follow-up says what was asked and is honest when results are in another suburb", () => {
  const near = followupMessage(search(), [place()]);
  assert.match(near.text, /^Earlier you asked for a \*welder\* in Kwekwe\. Here's what I've found since:/);
  assert.match(near.text, /Kwekwe Steel Welders/);
  const elsewhere = followupMessage(search({ area: "Mbizo" }), [place()]);
  assert.match(elsewhere.text, /I still haven't found one in Mbizo, but these are in other parts of Kwekwe:/);
  assert.deepEqual(near.template?.params, ["I found 1 welder option in Kwekwe for what you asked earlier."]);
});

test("one message per person per search, marked so it is never sent twice; nothing found means no message", async () => {
  const sent: { id: string; message: OutgoingMessage }[] = [];
  const marked: number[][] = [];
  const rows = [search({ id: 1 }), search({ id: 2 }), search({ id: 3, identityId: "502", category: "plumber" })];
  const result = await runGapFollowups({
    async unanswered() { return rows; },
    async search(category) { return category === "welder" ? [place()] : []; },
    async send(identityId, message) { sent.push({ id: identityId, message }); return "interactive"; },
    async markFollowedUp(ids) { marked.push(ids); },
  }, () => new Date("2026-12-16T05:45:00Z"));
  assert.deepEqual(result, { checked: 2, sent: 1, nothingYet: 1, unsendable: 0 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, "501");
  assert.deepEqual(marked, [[1, 2]]);
});

test("a person who cannot be reached is not marked, so a later pass can try again", async () => {
  const marked: number[][] = [];
  const result = await runGapFollowups({
    async unanswered() { return [search()]; },
    async search() { return [place()]; },
    async send() { return null; },
    async markFollowedUp(ids) { marked.push(ids); },
  });
  assert.equal(result.unsendable, 1);
  assert.deepEqual(marked, []);
});

test("question memory: the most-asked questions and the newest unanswered ones", () => {
  const report = buildDemandReport({
    days: 30, city: null, searches: [], needs: [], helpers: [], jobTitles: [],
    questions: [
      { text: "mechanic in Budiriro", city: "Harare", journey: "find", resultCount: 0 },
      { text: "Mechanic in Budiriro?", city: "Harare", journey: "find", resultCount: 0 },
      { text: "What business should I start?", city: "Harare", journey: "ask", resultCount: 1 },
      { text: "zzz qqq", city: null, journey: "unclear", resultCount: 0 },
    ],
  });
  assert.deepEqual(report.topQuestions, [{ label: "mechanic in Budiriro", count: 2 }]);
  assert.deepEqual(report.unanswered.map((item) => `${item.text}|${item.kind}`), ["mechanic in Budiriro|search found nothing", "zzz qqq|not understood"]);
});
