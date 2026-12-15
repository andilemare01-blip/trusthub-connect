import assert from "node:assert/strict";
import test from "node:test";
import { cleanTown, parsePlace, plausiblePlaceName } from "../lib/connect/parse.ts";

test("an AI's garbled town is replaced by the real town in the message", () => {
  assert.equal(cleanTown("I said in chinhoyi", "I'm inquiring about the clubs I said in chinhoyi"), "Chinhoyi");
  assert.equal(cleanTown("Harrare", "plumber in harrare"), "Harare");
});

test("a town the bot doesn't know is kept only when it could be a place", () => {
  assert.equal(cleanTown("Murehwa", "a tailor in murehwa"), "Murehwa");
  assert.equal(cleanTown("my area", "a tailor in my area"), null);
  assert.equal(cleanTown(null, "a tailor please"), null);
});

test("phrases are not places", () => {
  for (const phrase of ["I said in chinhoyi", "my area", "here", "the town"]) assert.equal(plausiblePlaceName(phrase), false, phrase);
  for (const name of ["Murehwa", "Glen Norah", "Nyanga"]) assert.equal(plausiblePlaceName(name), true, name);
});

test("'in my area' is not read as a town called My Area", () => {
  assert.equal(parsePlace("I need a plumber in my area").city, null);
  assert.equal(parsePlace("I need a plumber in Murehwa").city, "Murehwa");
});
