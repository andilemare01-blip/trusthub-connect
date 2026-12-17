/**
 * Benita, chief of staff: runs James's nightly test, collects every department's numbers, decides what
 * matters, writes the founder's briefing, saves it and sends it on WhatsApp.
 */
import { assessTeam, type QualityResult, type TeamAssessment, type TeamReport } from "./departments.ts";
import { buildBriefing } from "./briefing.ts";
import { runQualityCheck } from "./quality.ts";

import { founderNumbers, type ChiefDb } from "./store.ts";
export { founderNumbers, latestBriefing, type ChiefDb } from "./store.ts";

export interface BriefingSender {
  /** Free-form message: only delivered if the founder wrote to TrustHub in the last 24 hours. */
  text(to: string, text: string): Promise<void>;
  /** An approved template: reaches the founder any time. Null when no template is set up. */
  template?: ((to: string, summary: string) => Promise<void>) | null;
}

export interface ChiefEnv { paidModel: boolean; briefingTemplate: boolean }

export interface ChiefRun {
  text: string;
  report: TeamReport;
  assessment: TeamAssessment;
  quality: QualityResult;
  sentTo: string[];
  waiting: string[];
  status: "sent" | "waiting" | "drafted" | "failed";
}

export async function teamReport(db: ChiefDb): Promise<TeamReport> {
  const [result, trust] = await Promise.all([db.rpc("team_report", {}), db.rpc("trust_queue", {})]);
  if (result.error || !result.data) throw new Error(`Team report failed: ${result.error?.message ?? "no data"}`);
  const report = result.data as TeamReport;
  report.trust = trust.error ? null : trust.data as TeamReport["trust"];
  return report;
}

/** Everything the command centre shows: the live report, each department's status and the latest briefing. */
export async function commandCentre(db: ChiefDb, env: ChiefEnv) {
  const [report, quality, latest, founders] = await Promise.all([
    teamReport(db),
    db.rpc("team_quality_latest", {}),
    db.from("connect_chief_briefings").select("day,text,status,sent_to,created_at").order("created_at", { ascending: false }).limit(1),
    founderNumbers(db),
  ]);
  if (quality.data) report.quality = quality.data as TeamReport["quality"];
  const assessment = assessTeam(report, { ...env, founders: founders.length });
  return { report, assessment, latestBriefing: latest.data?.[0] ?? null, foundersSet: founders.length };
}

export async function runChiefOfStaff(db: ChiefDb, sender: BriefingSender | null, env: ChiefEnv, now: Date = new Date(), options: { send?: boolean } = {}): Promise<ChiefRun> {
  const quality = await runQualityCheck(now);
  const report = await teamReport(db);
  report.quality = { at: now.toISOString(), result: quality };
  const founders = await founderNumbers(db);
  const assessment = assessTeam(report, { ...env, founders: founders.length });
  const text = buildBriefing(report, assessment, now);
  const sentTo: string[] = [];
  const waiting: string[] = [];
  let failed = false;
  if (options.send !== false && sender) {
    for (const founder of founders) {
      try {
        const last = await db.rpc("founder_last_inbound", { p_phone: founder });
        const lastAt = typeof last.data === "string" ? Date.parse(last.data) : NaN;
        // WhatsApp delivers a free-form message only within 24 hours of the person's last message; a little margin is kept.
        if (Number.isFinite(lastAt) && now.getTime() - lastAt < 23.5 * 3_600_000) {
          await sender.text(founder, text);
          sentTo.push(founder);
        } else if (sender.template) {
          const summary = `${assessment.overall === "green" ? "All good" : assessment.overall === "amber" ? "A few things for you" : "Something needs you"}. ${report.people?.active24h ?? 0} active, ${assessment.recommendations.length} to-dos`;
          await sender.template(founder, summary);
          sentTo.push(founder);
        } else {
          waiting.push(founder);
        }
      } catch (error) {
        failed = true;
        console.error(JSON.stringify({ event: "chief.send_failed", detail: error instanceof Error ? error.message.slice(0, 160) : "unknown" }));
      }
    }
  }
  const status: ChiefRun["status"] = sentTo.length ? "sent" : waiting.length ? "waiting" : failed ? "failed" : "drafted";
  const day = now.toLocaleDateString("en-CA", { timeZone: "Africa/Harare" });
  const saved = await db.from("connect_chief_briefings").insert({ day, text, report, quality, sent_to: sentTo.map((number) => `…${number.slice(-4)}`), status });
  if (saved.error) console.error(JSON.stringify({ event: "chief.save_failed", detail: saved.error.message.slice(0, 160) }));
  return { text, report, assessment, quality, sentTo, waiting, status };
}
