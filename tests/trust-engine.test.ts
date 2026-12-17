import assert from "node:assert/strict";
import test from "node:test";
import { orderByTrust, trustInShort, trustLine, trustForAi, type TrustSummary } from "../lib/trust/summary.ts";
import { benitaLine, type BenitaResult } from "../lib/benita/index.ts";

const base: TrustSummary = { businessId: "b1", rating: 4.6, reviews: 6, verifiedVisits: 2, knownFor: ["honesty", "speed"], complaints: ["availability"], verified: false, warning: false, warningReasons: [] };

test("customers see the rating, what a business is known for and what people complain about, never the score", () => {
  const line = trustLine(base)!;
  assert.match(line, /⭐ 4\.6 from 6 reviews/);
  assert.match(line, /known for honesty, speed/);
  assert.match(line, /some mention being easy to reach issues/);
  assert.doesNotMatch(line, /score/i);
  assert.equal(trustLine({ ...base, reviews: 0 }), null);
});

test("a warning comes first and plainly, with what the reviews describe", () => {
  const warned = { ...base, warning: true, warningReasons: ["took a deposit and did not deliver"] };
  assert.match(trustLine(warned)!, /^⚠️ Customers have reported problems \(took a deposit and did not deliver\)/);
  assert.match(trustInShort("Fixit Motors", warned), /don't pay upfront/);
});

test("'in short' tells people what to expect, like a friend who read every review", () => {
  const text = trustInShort("Fast Torque Motors", base);
  assert.match(text, /4\.6 from 6 reviews, 2 from verified visits/);
  assert.match(text, /People like their honesty, speed/);
  assert.match(text, /Some people complain about being easy to reach/);
});

test("trusted businesses rise, warned ones sink, unreviewed ones keep their place", () => {
  const items = [
    { id: "plain-1", trust: null }, { id: "warned", trust: { ...base, warning: true } }, { id: "loved", trust: base },
    { id: "plain-2", trust: null }, { id: "poor", trust: { ...base, rating: 1.8 } },
  ];
  assert.deepEqual(orderByTrust(items, (item) => item.trust).map((item) => item.id), ["loved", "plain-1", "plain-2", "poor", "warned"]);
});

test("a search result carries its trust line, and a verified business says so", () => {
  const result: BenitaResult = { kind: "place", id: "k1", businessId: "b1", name: "Fast Torque Motors", category: "Motoring", subcategory: "car repair", city: "Harare", area: "Southerton", phone: "+263772776503", whatsapp: null, website: null, address: null, priceText: null, intent: null, tier: "listed", tierLabel: "Listed, not verified", sourceKey: "outreach", sourceUrl: null, score: 1, trust: { ...base, verified: true } };
  const line = benitaLine(result, 0);
  assert.match(line, /TrustHub verified\n/);
  assert.match(line, /⭐ 4\.6 from 6 reviews · ✅ TrustHub verified/);
  assert.doesNotMatch(benitaLine({ ...result, trust: null }, 0), /⭐/);
});

test("the AI is given what reviews say in plain words", () => {
  assert.deepEqual(trustForAi(base)?.knownFor, ["honesty", "speed"]);
  assert.equal(trustForAi(null), null);
});
