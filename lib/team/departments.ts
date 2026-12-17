/**
 * The TrustHub team. Every assistant has one department and one job, and reports to Benita, the chief of
 * staff, who reads all the reports and tells the founder what matters. Customers meet Wisdom at the front
 * desk; when they pick a part of the menu, the teammate who runs that department takes over.
 */

export type DepartmentId = "front_desk" | "finder" | "reviews" | "safety" | "matchmaker" | "market" | "jobs" | "homes" | "analyst" | "quality" | "business_assistant";
export type Health = "green" | "amber" | "red" | "not_started";

export interface Department {
  id: DepartmentId;
  agent: string;
  emoji: string;
  title: string;
  /** One line: what this teammate is responsible for. */
  job: string;
  /** What this teammate keeps an eye on, in plain words. */
  watches: string[];
  /** Menu entries this teammate handles, so the customer meets the right person. */
  menu: string[];
}

export const CHIEF_OF_STAFF = { agent: "Benita", emoji: "👩🏾‍💼", title: "Chief of staff", job: "Reads every department's report, spots problems and opportunities, and briefs the founder every morning at 7." } as const;

export const DEPARTMENTS: Department[] = [
  { id: "front_desk", agent: "Wisdom", emoji: "🦉", title: "Front desk", job: "Greets every customer, understands what they need and sends them to the right teammate.", watches: ["messages nobody understood", "AI speed and failures", "off-topic questions"], menu: [] },
  { id: "finder", agent: "Grace", emoji: "✨", title: "Business finder", job: "Finds trusted businesses and adds new ones people tell us about.", watches: ["searches that found nothing", "businesses waiting for a check", "owners claiming their business"], menu: ["menu.find", "menu.add_business"] },
  { id: "reviews", agent: "Emily", emoji: "⭐", title: "Reviews", job: "Collects honest reviews and keeps them clean.", watches: ["new reviews", "reviews waiting for a check", "review card taps"], menu: ["menu.review"] },
  { id: "safety", agent: "Daniel", emoji: "🛡️", title: "Trust & Safety", job: "Checks numbers for scams and acts on scam reports.", watches: ["new scam reports", "open reports", "repeat numbers"], menu: ["menu.scam"] },
  { id: "matchmaker", agent: "Tanaka", emoji: "🤝", title: "Matchmaker", job: "Sends people's jobs to local helpers who can do them, and checks the job got done.", watches: ["jobs with no helper", "helpers who don't answer", "trades we're missing"], menu: ["menu.need", "menu.helper"] },
  { id: "market", agent: "Lizzie", emoji: "🛒", title: "Buy & sell", job: "Runs the marketplace for cars, goods and services.", watches: ["new listings", "listings by real people"], menu: ["menu.buy_sell"] },
  { id: "jobs", agent: "Matthew", emoji: "💼", title: "Jobs", job: "Matches job seekers with job adverts.", watches: ["job adverts", "skills employers want"], menu: ["menu.jobs"] },
  { id: "homes", agent: "Sarah", emoji: "🏠", title: "Houses & rentals", job: "Helps people find a place to rent or buy.", watches: ["house searches", "rental listings"], menu: ["menu.houses"] },
  { id: "analyst", agent: "Michael", emoji: "📊", title: "Analyst", job: "Turns what people ask for into demand reports for the community and businesses.", watches: ["top searches", "busiest towns", "what's in demand"], menu: ["menu.area"] },
  { id: "quality", agent: "James", emoji: "🔍", title: "Quality checker", job: "Tests every menu every night with real-life messages and reports anything broken.", watches: ["nightly test results"], menu: [] },
  { id: "business_assistant", agent: "Rudo", emoji: "📲", title: "Business assistant", job: "Answers a business's customers when the owner is busy and alerts the owner to join live.", watches: ["owner alerts", "missed leads"], menu: [] },
];

/** The teammate who runs a menu entry, if any. */
export function departmentForMenu(menuId: string): Department | null {
  return DEPARTMENTS.find((department) => department.menu.includes(menuId)) ?? null;
}

/** "🛡️ Daniel here, I run Trust & Safety." The first line a customer sees when they enter a department. */
export function departmentIntro(department: Department): string {
  return `${department.emoji} *${department.agent}* here, I run ${department.title}.`;
}

// ---- The report every department sends to the chief of staff ----

type Count = number | null | undefined;
type Ranked = { label: string; total: number }[];
export interface TeamReport {
  generatedAt: string;
  people: { total: Count; newToday: Count; new7d: Count; activeNow: Count; active24h: Count; active7d: Count; messages24h: Count; messages7d: Count };
  frontDesk: { unclear7d: Count; asked7d: Count; aiCalls24h: Count; aiFailures24h: Count; aiModel: string | null; topUnclear: string[] };
  directory: { businesses: Count; waitingCheck: Count; searches24h: Count; searches7d: Count; foundRate7d: Count; notFound7d: Ranked; claimedByOwners: Count };
  reviews: { total: Count; new7d: Count; waitingCheck: Count; verified: Count; cardsActive: Count; cardTaps7d: Count };
  safety: { reports7d: Count; open: Count; numbersReported: Count };
  matchmaker: { helpers: Count; helpersNew7d: Count; needs7d: Count; matched7d: Count; alerts7d: Count; answered7d: Count; unmatchedServices: Ranked };
  market: { vehicles: Count; property: Count; jobs: Count; byPeople7d: Count; houseSearches7d: Count };
  analyst: { topSearches7d: Ranked; topCities7d: Ranked };
  money: { paymentsConfirmed: Count; paymentsWaiting: Count; agents: Count; referred: Count; ownerClaimsWaiting: Count };
  quality: { at: string; result: QualityResult } | null;
  lastBriefing: { at: string; status: string } | null;
  /** The trust engine's queue: reviewed businesses and the suggestions waiting for the founder. */
  trust?: { reviewedBusinesses: Count; verified: Count; warnings: Count; toVerify: Count; toWarn: Count } | null;
}

export interface QualityResult { passed: number; failed: number; failures: { scenario: string; problem: string }[] }

export interface DepartmentStatus {
  id: DepartmentId;
  agent: string;
  emoji: string;
  title: string;
  health: Health;
  /** One line for the briefing. */
  headline: string;
  /** Things that need the founder's attention, most important first. */
  issues: string[];
}

export interface Recommendation { priority: 1 | 2 | 3; text: string; owner: string }

export interface TeamAssessment {
  departments: DepartmentStatus[];
  recommendations: Recommendation[];
  have: string[];
  missing: string[];
  overall: Health;
}

const n = (value: Count) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;

/** What each department says about itself, and what Benita recommends. Pure: the same report gives the same answer. */
export function assessTeam(report: TeamReport, env: { paidModel: boolean; briefingTemplate: boolean; founders: number } = { paidModel: false, briefingTemplate: false, founders: 0 }): TeamAssessment {
  const get = (id: DepartmentId) => DEPARTMENTS.find((department) => department.id === id)!;
  const status = (id: DepartmentId, health: Health, headline: string, issues: string[] = []): DepartmentStatus => {
    const department = get(id);
    return { id, agent: department.agent, emoji: department.emoji, title: department.title, health, headline, issues };
  };
  const recommendations: Recommendation[] = [];
  const recommend = (priority: 1 | 2 | 3, owner: string, text: string) => recommendations.push({ priority, owner, text });

  // Front desk
  const unclear = n(report.frontDesk.unclear7d);
  const aiCalls = n(report.frontDesk.aiCalls24h);
  const aiFailures = n(report.frontDesk.aiFailures24h);
  const freeModel = !env.paidModel && /free/i.test(report.frontDesk.aiModel ?? "openrouter/free");
  const frontIssues: string[] = [];
  if (aiFailures > 0 && aiFailures >= Math.max(3, aiCalls * 0.2)) frontIssues.push(`${plural(aiFailures, "AI reply")} failed in the last day`);
  if (unclear >= 5) frontIssues.push(`${plural(unclear, "message")} weren't understood this week`);
  if (freeModel) frontIssues.push("running on free AI models, which can be slow and uneven");
  const front = status("front_desk", aiFailures >= 10 ? "red" : frontIssues.length ? "amber" : "green", `${plural(n(report.people.messages24h), "message")} from ${plural(n(report.people.active24h), "person", "people")} in the last day`, frontIssues);
  if (freeModel && aiCalls >= 35) recommend(1, "Wisdom", `${aiCalls} AI replies in a day, close to the free limit of 50. Add $10 of OpenRouter credit once to raise it to 1,000 a day, or Wisdom falls back to simpler replies.`);
  if (freeModel) recommend(2, "Wisdom", "Switch the AI to a fast paid model (set AI_PROVIDER_MODEL in Vercel) so every reply is quick and sharp.");

  // Finder
  const searches = n(report.directory.searches7d);
  const found = report.directory.foundRate7d;
  const finderIssues: string[] = [];
  if (searches >= 3 && typeof found === "number" && found < 50) finderIssues.push(`only ${found}% of searches found something this week`);
  if (n(report.directory.waitingCheck) > 0) finderIssues.push(`${plural(n(report.directory.waitingCheck), "new business", "new businesses")} waiting for your check`);
  const missingTop = report.directory.notFound7d?.[0];
  const finder = status("finder", finderIssues.length > 1 ? "red" : finderIssues.length ? "amber" : "green", `${n(report.directory.businesses).toLocaleString("en-GB")} businesses listed, ${plural(searches, "search", "searches")} this week`, finderIssues);
  if (missingTop) recommend(2, "Grace", `People searched for *${missingTop.label}* and found nothing. Sign up businesses like that first.`);
  if (n(report.directory.waitingCheck) > 0) recommend(1, "Grace", `Check the ${plural(n(report.directory.waitingCheck), "new business", "new businesses")} in Admin → To check, so they show in searches.`);

  // Reviews
  const reviewsWaiting = n(report.reviews.waitingCheck);
  const reviews = status("reviews", reviewsWaiting > 5 ? "amber" : n(report.reviews.total) === 0 ? "amber" : "green", `${plural(n(report.reviews.total), "review")} (${n(report.reviews.new7d)} this week), ${plural(n(report.reviews.cardsActive), "review card")} out`, [
    ...(reviewsWaiting ? [`${plural(reviewsWaiting, "review")} waiting for your check`] : []),
    ...(n(report.reviews.new7d) === 0 ? ["no new reviews this week"] : []),
  ]);
  if (n(report.reviews.new7d) === 0) recommend(1, "Emily", "No reviews this week. Ask each business you sign in Harare to get 3 customers to review them on the spot with a review card.");

  // Safety
  const openScams = n(report.safety.open);
  const toWarn = n(report.trust?.toWarn);
  const toVerify = n(report.trust?.toVerify);
  const safety = status("safety", openScams > 3 || toWarn > 2 ? "red" : openScams || toWarn ? "amber" : "green", `${plural(n(report.safety.reports7d), "scam report")} this week, ${plural(n(report.trust?.warnings), "business warning", "business warnings")} in place`, [
    ...(openScams ? [`${plural(openScams, "scam report")} waiting for you`] : []),
    ...(toWarn ? [`${plural(toWarn, "business", "businesses")} whose reviews describe scams or very bad service`] : []),
  ]);
  if (openScams) recommend(1, "Daniel", `Confirm or dismiss the ${plural(openScams, "open scam report")} in Admin → To check.`);
  if (toWarn) recommend(1, "Daniel", `Reviews of ${plural(toWarn, "business", "businesses")} describe scams or very bad service. Look at them in Command centre → Trust decisions and decide whether customers should be warned.`);
  if (toVerify) recommend(2, "Emily", `${plural(toVerify, "business", "businesses")} earned "TrustHub verified" from their reviews. Approve them in Command centre → Trust decisions.`);

  // Matchmaker
  const helpers = n(report.matchmaker.helpers);
  const needs = n(report.matchmaker.needs7d);
  const matchIssues: string[] = [];
  if (helpers === 0) matchIssues.push("no helpers have joined yet");
  if (needs > 0 && n(report.matchmaker.matched7d) === 0) matchIssues.push(`${plural(needs, "job request")} this week, none matched`);
  const matchmaker = status("matchmaker", helpers === 0 ? (needs > 0 ? "red" : "amber") : matchIssues.length ? "amber" : "green", `${plural(helpers, "helper")}, ${plural(needs, "job request")} this week, ${n(report.matchmaker.matched7d)} matched`, matchIssues);
  const unmatched = report.matchmaker.unmatchedServices?.[0];
  if (helpers === 0) recommend(1, "Tanaka", "No helpers yet. In Harare, ask every tradesperson you meet to send *2* (I can help) to the TrustHub number. It takes one minute.");
  else if (unmatched) recommend(2, "Tanaka", `People need *${unmatched.label}* and nobody could help. Recruit helpers for that.`);

  // Market, jobs, homes
  const market = status("market", "green", `${n(report.market.vehicles).toLocaleString("en-GB")} vehicles listed, ${n(report.market.byPeople7d)} new from people this week`);
  const jobs = status("jobs", "green", `${n(report.market.jobs).toLocaleString("en-GB")} job adverts`);
  const homes = status("homes", "green", `${n(report.market.property).toLocaleString("en-GB")} property listings, ${plural(n(report.market.houseSearches7d), "house search", "house searches")} this week`);

  // Analyst
  const top = report.analyst.topSearches7d?.[0];
  const analyst = status("analyst", "green", top ? `Most wanted this week: ${top.label}` : "Not enough searches yet to spot a trend");

  // Quality
  const quality = report.quality?.result;
  const qualityAge = report.quality ? (Date.parse(report.generatedAt) - Date.parse(report.quality.at)) / 3_600_000 : Infinity;
  const qualityStatus = !quality
    ? status("quality", "amber", "No nightly test has run yet", ["the nightly test hasn't run yet"])
    : quality.failed > 0
      ? status("quality", "red", `${quality.failed} of ${quality.passed + quality.failed} tests failed last night`, quality.failures.slice(0, 3).map((failure) => `${failure.scenario}: ${failure.problem}`))
      : status("quality", qualityAge > 30 ? "amber" : "green", `All ${quality.passed} real-life tests passed${qualityAge > 30 ? ", but the last run is over a day old" : ""}`);
  if (quality && quality.failed > 0) recommend(1, "James", `Last night's test found ${plural(quality.failed, "problem")}. Open Admin → Command centre to see which, and ask Claude to fix them.`);

  // Business assistant: designed, not built yet.
  const businessAssistant = status("business_assistant", "not_started", "Designed, not built yet: owner alerts and live 'Reply now' chats", []);

  // Money and growth
  const claims = n(report.money.ownerClaimsWaiting);
  if (claims > 0) recommend(1, "Benita", `${plural(claims, "business owner")} waiting for you to verify their claim. Verified owners are your future paying customers.`);
  if (n(report.money.paymentsConfirmed) === 0) recommend(3, "Benita", "No paid plans yet. After Harare, offer the first 10 businesses a launch price for the business assistant.");
  if (!env.briefingTemplate) recommend(3, "Benita", "Ask Meta to approve a 'daily briefing' message template, so this briefing reaches you even on days you don't message TrustHub.");

  const departments = [front, finder, reviews, safety, matchmaker, market, jobs, homes, analyst, qualityStatus, businessAssistant];
  const have = [
    "WhatsApp assistant with a front desk and 10 named teammates",
    "Business search across " + n(report.directory.businesses).toLocaleString("en-GB") + " businesses",
    "Reviews, review cards and verified visits",
    "Scam number checks and reports",
    "Helpers network (job alerts to tradespeople)",
    "Buy & sell, jobs and houses listings",
    "Demand reports from real searches",
    "Owner accounts and claims, agents and referrals",
    "Nightly quality test and a daily briefing from Benita",
  ];
  const missing = [
    "Business assistant: owner alerts and live 'Reply now' chats (designed, next to build)",
    ...(env.paidModel ? [] : ["A fast paid AI model (still on free models)"]),
    ...(n(report.money.paymentsConfirmed) === 0 ? ["Paying customers and a price list for businesses"] : []),
    ...(env.briefingTemplate ? [] : ["An approved WhatsApp template for the daily briefing"]),
    ...(helpers === 0 ? ["Helpers: nobody has joined yet"] : []),
    "Public launch: website story, social pages and a launch video",
  ];
  const overall = departments.some((department) => department.health === "red") ? "red" : departments.some((department) => department.health === "amber") ? "amber" : "green";
  recommendations.sort((a, b) => a.priority - b.priority);
  return { departments, recommendations, have, missing, overall };
}
