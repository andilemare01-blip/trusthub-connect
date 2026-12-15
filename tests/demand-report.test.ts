import assert from "node:assert/strict";
import test from "node:test";
import { buildDemandReport, jobRole } from "../lib/demand/report.ts";
import { intelligenceBrief } from "../lib/connect/intelligence.ts";

test("job adverts are grouped by the kind of role, most specific first", () => {
  assert.equal(jobRole("TRUCK DRIVERS"), "Drivers & riders");
  assert.equal(jobRole("Sales and Administration Officer - Fitment Centre"), "Sales & marketing");
  assert.equal(jobRole("Lecturer/Senior Lecturer in Data Science"), "Teachers & lecturers");
  assert.equal(jobRole("Accounting graduate trainee"), "Accountants & finance");
  assert.equal(jobRole("Pharmacist"), "Nurses & health workers");
  assert.equal(jobRole("Something unusual"), null);
});

test("searches and help requests add up per service; empty searches and unanswered requests are gaps", () => {
  const report = buildDemandReport({
    days: 30, city: "Harare",
    searches: [
      { category: "plumber", city: "Harare", resultCount: 2 },
      { category: "Plumber", city: "Harare", resultCount: 0 },
      { category: "mechanic", city: "Harare", resultCount: 0 },
      { category: null, city: "Harare", resultCount: 0 },
    ],
    needs: [{ service: "Mechanic", city: "Harare" }, { service: "Electrician", city: "Harare" }],
    helpers: [{ service: "electrician", city: "Harare" }],
    jobTitles: ["Truck driver", "Driver", "Accountant"],
  });
  assert.deepEqual(report.totals, { searches: 4, helpRequests: 2, jobAdverts: 3 });
  const mechanic = report.services.find((row) => row.service.toLowerCase() === "mechanic")!;
  assert.deepEqual([mechanic.asks, mechanic.notFound, mechanic.helpRequests, mechanic.helpers], [2, 1, 1, 0]);
  assert.equal(report.services.find((row) => row.service.toLowerCase() === "plumber")!.asks, 2);
  assert.deepEqual(report.gaps.map((row) => row.service.toLowerCase()).sort(), ["mechanic", "plumber"], "an electrician request with a helper is not a gap");
  assert.deepEqual(report.skillsWanted[0], { label: "Drivers & riders", count: 2 });
});

test("the town brief shows help asked for and the skills employers want, with where the numbers come from", () => {
  const report = buildDemandReport({ days: 30, city: "Harare", searches: [], needs: [{ service: "Mechanic", city: "Harare" }], helpers: [], jobTitles: ["Driver", "Nurse"] });
  const brief = intelligenceBrief("Harare", "Hey!", null, [], null, report);
  assert.match(brief, /Help people asked for\*\nMechanic \(1\)/);
  assert.match(brief, /Skills employers want\*\n/);
  assert.match(brief, /From 2 job adverts in the last 30 days/);
});
