import assert from "node:assert/strict";
import test from "node:test";
import { isAdviceQuestion, isOpenQuestion, readable } from "../lib/connect/question-kind.ts";
import { parseLocalSearchRequest } from "../lib/whatsapp/intent-parser.ts";

/** Real ways people ask for advice or a how-to: these want Wisdom, never a directory search. */
const QUESTIONS = [
  "Hi what do l need to start a gas business in Zimbabwe",
  "what do I need to start a gas business",
  "How do I register a company in Zimbabwe",
  "how to start a poultry farm in Mutare",
  "I want to start a small car wash in Bulawayo, any advice?",
  "what are the requirements for a liquor licence",
  "how can I open a salon in Avondale",
  "Starting a tuck shop in Chitungwiza, how much capital do I need?",
  "is it profitable to sell second hand clothes in Harare",
  "what's the best business to start with $500",
  "hw do l get a vendor number",
  "how much does it cost to open a butchery",
  "what documents do I need to import a car",
  "is it legal to sell cooking gas from home",
  "how do I find customers for my bakery",
  "steps to register a business name",
  "I want to start my own boutique, where do I begin",
  "best side hustle ideas in Gweru",
  "how do I get a business licence from Harare city council",
  "what startup capital do I need for a chicken business",
];

/** Real searches for someone or somewhere: these must stay searches, with the right trade and town. */
const SEARCHES: [string, RegExp, string | null][] = [
  ["plumber in Avondale", /plumb/i, "Avondale"],
  ["I need a mechanic in Budiriro", /mechanic/i, "Budiriro"],
  ["Any hair salons in Bulawayo?", /salon/i, "Bulawayo"],
  ["looking for a lawyer in Gweru", /lawyer/i, "Gweru"],
  ["I'm looking for a running shoes shop in Harare", /shoe/i, "Harare"],
  ["electrician in Kwekwe", /electric/i, "Kwekwe"],
  ["find me a pharmacy in Mutare", /pharmac/i, "Mutare"],
  ["I need gas refill in Mabvuku", /gas/i, "Mabvuku"],
];

test("WhatsApp slips are read as meant before anything else reads the message", () => {
  assert.equal(readable("what do l need"), "what do I need");
  assert.equal(readable("hw do l get a vendor number"), "how do I get a vendor number");
  assert.equal(readable("L plates for sale"), "L plates for sale", "a real 'L' is left alone");
});

test("how-to and business questions want Wisdom, not a directory search", () => {
  for (const question of QUESTIONS) {
    assert.equal(isAdviceQuestion(question), true, `advice: ${question}`);
    assert.equal(isOpenQuestion(question), true, `open: ${question}`);
    assert.equal(parseLocalSearchRequest(question), undefined, `not a search: ${question}`);
  }
});

test("searches stay searches, with the trade and the town they name", () => {
  for (const [text, trade, city] of SEARCHES) {
    assert.equal(isAdviceQuestion(text), false, `not advice: ${text}`);
    const request = parseLocalSearchRequest(text);
    assert.ok(request, `parsed: ${text}`);
    assert.match(request!.category ?? request!.text, trade, `trade: ${text}`);
    if (city) assert.equal(request!.location?.city, city, `town: ${text}`);
  }
});

test("'Zimbabwe' is the country, never a town", () => {
  const request = parseLocalSearchRequest("plumber in Zimbabwe");
  assert.ok(request);
  assert.equal(request!.location?.city, null);
  assert.equal(request!.location?.country, "Zimbabwe");
});

import { cleanTown } from "../lib/connect/parse.ts";
test("the AI naming 'Zimbabwe' as the town is corrected to no town", () => {
  assert.equal(cleanTown("Zimbabwe", "what do I need to start a gas business in Zimbabwe"), null);
  assert.equal(cleanTown("Zimbabwe", "gas business in Gweru, Zimbabwe"), "Gweru");
});
