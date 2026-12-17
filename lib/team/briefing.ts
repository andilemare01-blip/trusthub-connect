import { CHIEF_OF_STAFF, type Health, type TeamAssessment, type TeamReport } from "./departments.ts";

const DOT: Record<Health, string> = { green: "🟢", amber: "🟡", red: "🔴", not_started: "⚪" };

const fmt = (value: number | null | undefined) => (typeof value === "number" ? value.toLocaleString("en-GB") : "0");

/**
 * Benita's morning briefing for the founder: the headline numbers, one line per department, what needs
 * attention and what to do next. Written for WhatsApp, so it stays under the 4,096-character limit.
 */
export function buildBriefing(report: TeamReport, assessment: TeamAssessment, now: Date = new Date(), founderName: string | null = null): string {
  const day = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Harare" });
  const mood = assessment.overall === "green" ? "All quiet and running well." : assessment.overall === "amber" ? "Running fine, with a few things for you." : "Something needs you today.";
  const people = report.people;
  const lines: string[] = [
    `${CHIEF_OF_STAFF.emoji} *Good morning${founderName ? `, ${founderName}` : ""}. Benita here, your chief of staff.*`,
    `${day}. ${mood}`,
    "",
    "*The numbers*",
    `• People: ${fmt(people.total)} total, ${fmt(people.new7d)} new this week, ${fmt(people.active24h)} active yesterday`,
    `• Messages: ${fmt(people.messages24h)} yesterday, ${fmt(people.messages7d)} this week`,
    `• Reviews: ${fmt(report.reviews.total)} (${fmt(report.reviews.new7d)} new) · Helpers: ${fmt(report.matchmaker.helpers)} · Owners verified: ${fmt(report.directory.claimedByOwners)}`,
    `• Businesses: ${fmt(report.directory.businesses)} listed · ${fmt(report.trust?.reviewedBusinesses)} with reviews · ${fmt(report.trust?.verified)} TrustHub verified`,
    "",
    "*The team*",
    ...assessment.departments.map((department) => `${DOT[department.health]} ${department.emoji} ${department.agent} (${department.title}): ${department.headline}`),
  ];
  const issues = assessment.departments.flatMap((department) => department.issues.map((issue) => `${department.agent}: ${issue}`));
  if (issues.length) lines.push("", "*Needs attention*", ...issues.slice(0, 6).map((issue) => `• ${issue}`));
  if (assessment.recommendations.length) lines.push("", "*What I'd do today*", ...assessment.recommendations.slice(0, 4).map((item, index) => `${index + 1}. ${item.text}`));
  const top = report.analyst.topSearches7d?.slice(0, 3).map((item) => item.label).filter(Boolean);
  if (top?.length) lines.push("", `📊 Most wanted this week: ${top.join(", ")}`);
  lines.push("", "Full details: Admin → Command centre. Reply *brief* any time for the latest.");
  const text = lines.join("\n");
  return text.length > 4000 ? `${text.slice(0, 3990)}…` : text;
}
