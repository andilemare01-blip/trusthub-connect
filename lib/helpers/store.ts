/**
 * Storage for the helpers network. The Supabase implementation is the live
 * one; the in-memory one backs the tests and the local simulator.
 */
import type { Urgency } from "./parse.ts";

export type HelperStatus = "active" | "paused" | "removed";
export type NeedStatus = "open" | "matched" | "closed" | "expired" | "cancelled";
export type AlertStatus = "sent" | "failed" | "accepted" | "declined" | "chosen" | "expired";
export type NeedOutcome = "done" | "not_done" | "no_show";

export interface Helper {
  id: string;
  identityId: string;
  displayName: string | null;
  serviceId: string;
  serviceLabel: string;
  city: string;
  areas: string[];
  intro: string | null;
  status: HelperStatus;
  verified: boolean;
  jobsDone: number;
  ratingSum: number;
  ratingCount: number;
  alertsReceived: number;
  alertsAnswered: number;
  lastAlertedAt: string | null;
  createdAt: string;
}

export interface Need {
  id: string;
  code: string;
  requesterIdentityId: string;
  serviceId: string;
  serviceLabel: string;
  city: string;
  area: string | null;
  detail: string | null;
  urgency: Urgency;
  status: NeedStatus;
  alertedCount: number;
  chosenHelperId: string | null;
  chosenAt: string | null;
  followupDueAt: string | null;
  followupSentAt: string | null;
  outcome: NeedOutcome | null;
  rating: number | null;
  expiresAt: string;
  createdAt: string;
}

export interface NeedAlert {
  id: string;
  needId: string;
  helperId: string;
  status: AlertStatus;
  channel: "interactive" | "template" | null;
  sentAt: string;
  respondedAt: string | null;
}

export interface NewHelper { identityId: string; displayName: string | null; serviceId: string; serviceLabel: string; city: string; areas: string[]; intro: string | null; sourceMessageId: string | null }
export interface NewNeed { code: string; requesterIdentityId: string; serviceId: string; serviceLabel: string; city: string; area: string | null; detail: string | null; urgency: Urgency; sourceMessageId: string | null; expiresAt: string }

export type HelperPatch = Partial<Pick<Helper, "status" | "displayName" | "jobsDone" | "ratingSum" | "ratingCount" | "alertsReceived" | "alertsAnswered" | "lastAlertedAt" | "areas" | "city">>;
export type NeedPatch = Partial<Pick<Need, "status" | "alertedCount" | "chosenHelperId" | "chosenAt" | "followupDueAt" | "followupSentAt" | "outcome" | "rating">> & { closedAt?: string | null };
export type AlertPatch = Partial<Pick<NeedAlert, "status" | "respondedAt" | "channel">>;

export interface HelpersStore {
  /** Creates the helper, or refreshes the existing one for this person and service. */
  saveHelper(input: NewHelper): Promise<{ helper: Helper; created: boolean }>;
  helpersOf(identityId: string): Promise<Helper[]>;
  getHelper(id: string): Promise<Helper | null>;
  updateHelper(id: string, patch: HelperPatch): Promise<void>;
  /** Active helpers for a service in a town. */
  candidates(serviceId: string, city: string): Promise<Helper[]>;
  /** How many alerts each helper has had since a time, for the daily cap. */
  alertCounts(helperIds: string[], sinceIso: string): Promise<Map<string, number>>;

  /** Creates the need; the same source message never creates two. */
  createNeed(input: NewNeed): Promise<{ need: Need; created: boolean }>;
  getNeed(id: string): Promise<Need | null>;
  needByCode(code: string): Promise<Need | null>;
  updateNeed(id: string, patch: NeedPatch): Promise<void>;
  /** Open needs for a service in a town, newest first: shown to a helper who just joined. */
  openNeeds(serviceId: string, city: string, limit: number): Promise<Need[]>;
  needsSince(identityId: string, sinceIso: string): Promise<number>;
  dueFollowups(nowIso: string, limit: number): Promise<Need[]>;
  expireNeeds(nowIso: string): Promise<number>;

  /** Records an alert; null when this helper was already alerted about this need. */
  recordAlert(needId: string, helperId: string, status: AlertStatus, channel: NeedAlert["channel"]): Promise<NeedAlert | null>;
  getAlert(id: string): Promise<NeedAlert | null>;
  updateAlert(id: string, patch: AlertPatch): Promise<void>;
  alertsFor(needId: string): Promise<NeedAlert[]>;

  /** The person's WhatsApp number (E.164) and the name they gave us. */
  person(identityId: string): Promise<{ phone: string; name: string | null } | null>;
  /** When this person last wrote to us: inside 24 hours we may send a free-form message. */
  lastInboundAt(identityId: string): Promise<string | null>;
}

const iso = (date: Date) => date.toISOString();

export class InMemoryHelpersStore implements HelpersStore {
  readonly helpers: Helper[] = [];
  readonly needs: (Need & { sourceMessageId: string | null })[] = [];
  readonly alerts: NeedAlert[] = [];
  readonly people = new Map<string, { phone: string; name: string | null; lastInboundAt: string | null }>();
  private seq = 0;
  private readonly now: () => Date;

  constructor(now: () => Date = () => new Date()) { this.now = now; }

  private id(prefix: string): string { this.seq += 1; return `${prefix}-${this.seq}`; }

  addPerson(identityId: string, phone: string, name: string | null = null, lastInboundAt: string | null = null): void {
    this.people.set(identityId, { phone, name, lastInboundAt });
  }

  async saveHelper(input: NewHelper): Promise<{ helper: Helper; created: boolean }> {
    const existing = this.helpers.find((item) => item.identityId === input.identityId && item.serviceId === input.serviceId);
    if (existing) {
      Object.assign(existing, { city: input.city, areas: input.areas, status: "active", displayName: input.displayName ?? existing.displayName, intro: input.intro ?? existing.intro });
      return { helper: { ...existing }, created: false };
    }
    const helper: Helper = { id: this.id("helper"), identityId: input.identityId, displayName: input.displayName, serviceId: input.serviceId, serviceLabel: input.serviceLabel, city: input.city, areas: input.areas, intro: input.intro, status: "active", verified: false, jobsDone: 0, ratingSum: 0, ratingCount: 0, alertsReceived: 0, alertsAnswered: 0, lastAlertedAt: null, createdAt: iso(this.now()) };
    this.helpers.push(helper);
    return { helper: { ...helper }, created: true };
  }

  async helpersOf(identityId: string): Promise<Helper[]> { return this.helpers.filter((item) => item.identityId === identityId && item.status !== "removed").map((item) => ({ ...item })); }
  async getHelper(id: string): Promise<Helper | null> { const found = this.helpers.find((item) => item.id === id); return found ? { ...found } : null; }
  async updateHelper(id: string, patch: HelperPatch): Promise<void> { const found = this.helpers.find((item) => item.id === id); if (found) Object.assign(found, patch); }
  async candidates(serviceId: string, city: string): Promise<Helper[]> {
    return this.helpers.filter((item) => item.status === "active" && item.serviceId === serviceId && item.city.toLocaleLowerCase() === city.toLocaleLowerCase()).map((item) => ({ ...item }));
  }
  async alertCounts(helperIds: string[], sinceIso: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const alert of this.alerts) if (helperIds.includes(alert.helperId) && alert.sentAt >= sinceIso) counts.set(alert.helperId, (counts.get(alert.helperId) ?? 0) + 1);
    return counts;
  }

  async createNeed(input: NewNeed): Promise<{ need: Need; created: boolean }> {
    const existing = input.sourceMessageId ? this.needs.find((item) => item.sourceMessageId === input.sourceMessageId) : null;
    if (existing) return { need: { ...existing }, created: false };
    let code = input.code;
    while (this.needs.some((item) => item.code === code)) code = `N${String((Number(code.slice(1)) + 1) % 100000).padStart(5, "0")}`;
    const need = { id: this.id("need"), code, requesterIdentityId: input.requesterIdentityId, serviceId: input.serviceId, serviceLabel: input.serviceLabel, city: input.city, area: input.area, detail: input.detail, urgency: input.urgency, status: "open" as NeedStatus, alertedCount: 0, chosenHelperId: null, chosenAt: null, followupDueAt: null, followupSentAt: null, outcome: null, rating: null, expiresAt: input.expiresAt, createdAt: iso(this.now()), sourceMessageId: input.sourceMessageId };
    this.needs.push(need);
    return { need: { ...need }, created: true };
  }
  async getNeed(id: string): Promise<Need | null> { const found = this.needs.find((item) => item.id === id); return found ? { ...found } : null; }
  async needByCode(code: string): Promise<Need | null> { const found = this.needs.find((item) => item.code === code); return found ? { ...found } : null; }
  async updateNeed(id: string, patch: NeedPatch): Promise<void> { const found = this.needs.find((item) => item.id === id); if (found) { const { closedAt: _closed, ...rest } = patch; Object.assign(found, rest); } }
  async openNeeds(serviceId: string, city: string, limit: number): Promise<Need[]> {
    const now = iso(this.now());
    return this.needs.filter((item) => item.status === "open" && item.serviceId === serviceId && item.city.toLocaleLowerCase() === city.toLocaleLowerCase() && item.expiresAt > now)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map((item) => ({ ...item }));
  }
  async needsSince(identityId: string, sinceIso: string): Promise<number> { return this.needs.filter((item) => item.requesterIdentityId === identityId && item.createdAt >= sinceIso).length; }
  async dueFollowups(nowIso: string, limit: number): Promise<Need[]> {
    return this.needs.filter((item) => item.status === "matched" && !item.followupSentAt && item.followupDueAt && item.followupDueAt <= nowIso).slice(0, limit).map((item) => ({ ...item }));
  }
  async expireNeeds(nowIso: string): Promise<number> {
    let count = 0;
    for (const item of this.needs) if (item.status === "open" && item.expiresAt <= nowIso) { item.status = "expired"; count += 1; }
    return count;
  }

  async recordAlert(needId: string, helperId: string, status: AlertStatus, channel: NeedAlert["channel"]): Promise<NeedAlert | null> {
    if (this.alerts.some((item) => item.needId === needId && item.helperId === helperId)) return null;
    const alert: NeedAlert = { id: this.id("alert"), needId, helperId, status, channel, sentAt: iso(this.now()), respondedAt: null };
    this.alerts.push(alert);
    return { ...alert };
  }
  async getAlert(id: string): Promise<NeedAlert | null> { const found = this.alerts.find((item) => item.id === id); return found ? { ...found } : null; }
  async updateAlert(id: string, patch: AlertPatch): Promise<void> { const found = this.alerts.find((item) => item.id === id); if (found) Object.assign(found, patch); }
  async alertsFor(needId: string): Promise<NeedAlert[]> { return this.alerts.filter((item) => item.needId === needId).map((item) => ({ ...item })); }

  async person(identityId: string): Promise<{ phone: string; name: string | null } | null> { const found = this.people.get(identityId); return found ? { phone: found.phone, name: found.name } : null; }
  async lastInboundAt(identityId: string): Promise<string | null> { return this.people.get(identityId)?.lastInboundAt ?? null; }
}
