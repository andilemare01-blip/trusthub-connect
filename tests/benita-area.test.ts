import assert from "node:assert/strict";
import test from "node:test";
import { benitaAreaReply, inArea, sortByArea, type BenitaResult } from "../lib/benita/index.ts";

function result(overrides: Partial<BenitaResult> = {}): BenitaResult {
  return {
    kind: "place", id: "r1", businessId: null, name: "ABR Panel Beaters", category: "Motoring", subcategory: null, city: "Harare", area: "Southerton",
    phone: "+263771163215", whatsapp: null, website: null, address: null, priceText: null, intent: null, tier: "listed",
    tierLabel: "Listed, not verified", sourceKey: null, sourceUrl: null, score: 1, ...overrides,
  };
}

test("a result is in a suburb by its area or its street address, on whole words only", () => {
  assert.equal(inArea(result({ area: "Budiriro 5" }), "Budiriro"), true);
  assert.equal(inArea(result({ area: null, address: "Stand 12, Budiriro, Harare" }), "budiriro"), true);
  assert.equal(inArea(result({ area: "Southerton" }), "Budiriro"), false);
  assert.equal(inArea(result({ area: "Mabelreign" }), "Mabel"), false, "part of a word is not a match");
});

test("same-suburb results come first, keeping their order", () => {
  const sorted = sortByArea([result({ id: "a", area: "Southerton" }), result({ id: "b", area: "Budiriro" }), result({ id: "c", area: "Budiriro 2" })], "Budiriro");
  assert.deepEqual(sorted.map((item) => item.id), ["b", "c", "a"]);
});

test("nothing in the asked-for suburb is said plainly, never headed as if it were there", () => {
  const reply = benitaAreaReply([result()], "mechanic", { area: "Budiriro", city: "Harare" });
  assert.doesNotMatch(reply, /found for \*mechanic\* in Budiriro/);
  assert.match(reply, /^I couldn't find a \*mechanic\* in Budiriro yet\. These are in other parts of Harare/);
  assert.match(reply, /Southerton, Harare/);
});

test("suburb results lead, and the rest are introduced as elsewhere in the town", () => {
  const reply = benitaAreaReply([result({ id: "far" }), result({ id: "near", name: "Budiriro Auto", area: "Budiriro" })], "mechanic", { area: "Budiriro", city: "Harare" });
  assert.match(reply, /^Here's what I found for \*mechanic\* in Budiriro, Harare:\n\n1\. \*Budiriro Auto\*/);
  assert.match(reply, /\*Elsewhere in Harare:\*\n\n2\. \*ABR Panel Beaters\*/);
});

test("a related trade is labelled as related, not passed off as the trade asked for", () => {
  const reply = benitaAreaReply([result()], "mechanic", { area: "Budiriro", city: "Harare" }, new Set(["r1"]));
  assert.match(reply, /_Related: Motoring, not exactly a mechanic_/);
});

test("with no suburb asked, the town heading is unchanged", () => {
  const reply = benitaAreaReply([result()], "mechanic", { city: "Harare" });
  assert.match(reply, /^Here's what I found for \*mechanic\* in Harare:/);
});
