import assert from "node:assert/strict";
import test from "node:test";
import { assessTeam, departmentForMenu, DEPARTMENTS, type TeamReport } from "../lib/team/departments.ts";
import { buildBriefing } from "../lib/team/briefing.ts";
import { runQualityCheck, SCENARIOS } from "../lib/team/quality.ts";
import { runChiefOfStaff, type ChiefDb } from "../lib/team/chief.ts";
import { ASSISTANT_NAMES } from "../lib/conversation-coordinator/wisdom-library.ts";

const MORNING = new Date("2026-12-18T04:50:00Z");

function report(overrides: Partial<TeamReport> = {}): TeamReport {
  return {
    generatedAt: MORNING.toISOString(),
    people: { total: 14, newToday: 1, new7d: 3, activeNow: 0, active24h: 2, active7d: 4, messages24h: 20, messages7d: 45 },
    frontDesk: { unclear7d: 0, asked7d: 0, aiCalls24h: 4, aiFailures24h: 0, aiModel: "openrouter/free", topUnclear: [] },
    directory: { businesses: 14623, waitingCheck: 0, searches24h: 0, searches7d: 2, foundRate7d: 0, notFound7d: [{ label: "mechanic in Harare", total: 1 }], claimedByOwners: 4 },
    reviews: { total: 1, new7d: 0, waitingCheck: 0, verified: 1, cardsActive: 14, cardTaps7d: 0 },
    safety: { reports7d: 0, open: 0, numbersReported: 0 },
    matchmaker: { helpers: 0, helpersNew7d: 0, needs7d: 1, matched7d: 0, alerts7d: 0, answered7d: 0, unmatchedServices: [{ label: "mechanic in Harare", total: 1 }] },
    market: { vehicles: 5897, property: 30323, jobs: 1292, byPeople7d: 0, houseSearches7d: 0 },
    analyst: { topSearches7d: [{ label: "mechanic", total: 1 }], topCities7d: [] },
    money: { paymentsConfirmed: 0, paymentsWaiting: 0, agents: 1, referred: 1, ownerClaimsWaiting: 0 },
    quality: { at: MORNING.toISOString(), result: { passed: 12, failed: 0, failures: [] } },
    lastBriefing: null,
    ...overrides,
  };
}

test("every one of the ten names runs exactly one department, and each menu has one teammate", () => {
  const agents = DEPARTMENTS.filter((department) => department.id !== "business_assistant").map((department) => department.agent);
  assert.deepEqual([...agents].sort(), [...ASSISTANT_NAMES].sort());
  assert.equal(departmentForMenu("menu.scam")?.agent, "Daniel");
  assert.equal(departmentForMenu("menu.need")?.agent, "Tanaka");
  assert.equal(departmentForMenu("menu.review")?.agent, "Emily");
});

test("each department reports its health, and Benita turns problems into to-dos", () => {
  const assessment = assessTeam(report(), { paidModel: false, briefingTemplate: false, founders: 1 });
  const matchmaker = assessment.departments.find((department) => department.id === "matchmaker")!;
  assert.equal(matchmaker.health, "red", "a job request with no helpers is red");
  assert.ok(assessment.recommendations.some((item) => item.owner === "Tanaka" && /helpers/i.test(item.text)));
  assert.ok(assessment.recommendations.some((item) => /paid model/i.test(item.text)));
  assert.equal(assessment.recommendations[0].priority, 1, "most urgent first");
  assert.ok(assessment.missing.some((item) => /Business assistant/.test(item)));
});

test("a broken nightly test is red and named in the briefing", () => {
  const broken = report({ quality: { at: MORNING.toISOString(), result: { passed: 11, failed: 1, failures: [{ scenario: "Scam check", problem: "\"5\" got: oops" }] } } });
  const assessment = assessTeam(broken);
  assert.equal(assessment.departments.find((department) => department.id === "quality")!.health, "red");
  const text = buildBriefing(broken, assessment, MORNING, "Andile");
  assert.match(text, /Good morning, Andile/);
  assert.match(text, /Scam check/);
  assert.match(text, /James/);
  assert.ok(text.length < 4096, "fits in one WhatsApp message");
});

test("James's nightly test passes on today's code, through every menu", async () => {
  const result = await runQualityCheck(MORNING);
  assert.deepEqual(result.failures, []);
  assert.equal(result.passed, SCENARIOS.length);
});

test("James notices when a reply is wrong", async () => {
  const result = await runQualityCheck(MORNING, [{ name: "Impossible", steps: [{ say: "Hi", expect: /this text never appears/ }] }]);
  assert.equal(result.failed, 1);
  assert.match(result.failures[0].problem, /"Hi" got:/);
});

function fakeDb(lastInbound: string | null, founders = "263716703364") {
  const saved: Record<string, unknown>[] = [];
  const db: ChiefDb = {
    rpc: async (fn) => ({ data: fn === "team_report" ? report({ quality: null }) : fn === "founder_last_inbound" ? lastInbound : null, error: null }),
    from: (table) => ({
      select: () => ({
        eq: () => ({ limit: async () => ({ data: table === "benita_settings" ? [{ value: founders }] : [], error: null }) }),
        order: () => ({ limit: async () => ({ data: [], error: null }) }),
      }),
      insert: async (row) => { saved.push(row); return { error: null }; },
    }),
  };
  return { db, saved };
}

test("the briefing goes to a founder who wrote in the last day, and waits otherwise", async () => {
  const sent: string[] = [];
  const sender = { text: async (to: string) => { sent.push(to); }, template: null };
  const recent = fakeDb(new Date(MORNING.getTime() - 3_600_000).toISOString());
  const run = await runChiefOfStaff(recent.db, sender, { paidModel: false, briefingTemplate: false }, MORNING);
  assert.equal(run.status, "sent");
  assert.deepEqual(sent, ["263716703364"]);
  assert.equal(recent.saved[0].status, "sent");
  assert.deepEqual(recent.saved[0].sent_to, ["…3364"], "full numbers are never stored");

  const quiet = fakeDb(new Date(MORNING.getTime() - 30 * 3_600_000).toISOString());
  const waiting = await runChiefOfStaff(quiet.db, sender, { paidModel: false, briefingTemplate: false }, MORNING);
  assert.equal(waiting.status, "waiting", "WhatsApp would drop a free-form message after 24 hours");
  assert.equal(sent.length, 1);
});
