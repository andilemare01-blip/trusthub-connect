/**
 * TrustHub Connect main menu.
 *
 * One definition drives the WhatsApp interactive list, the numbered text
 * fallback (dev simulator, logs, clients that cannot render lists) and the
 * routing table. Rows are selected by a stable id ("menu.find"), never by the
 * visible wording, so renaming a row can never break routing.
 *
 * WhatsApp limits enforced here: at most 10 rows in a list, row title <= 24
 * characters, row description <= 72, section title <= 24, button label <= 20.
 */
import type { WhatsAppInteractiveMessage } from "../whatsapp/provider.ts";

export type MenuId =
  | "menu.need" | "menu.helper"
  | "menu.find" | "menu.review" | "menu.add_business"
  | "menu.buy_sell" | "menu.jobs" | "menu.houses"
  | "menu.area" | "menu.scam"
  | "menu.ask" | "menu.profile";

export interface MenuRow {
  readonly number: number;
  readonly id: MenuId;
  readonly section: string;
  readonly title: string;
  readonly description: string;
}

/**
 * The list people see. It leads with the helpers network: needs reaching the
 * people who can help. WhatsApp allows 10 rows, so "Add a missing business"
 * and "Ask Wisdom" are no longer listed; both still work from their old
 * buttons and from plain words ("add a business", any question).
 */
export const MENU_ROWS: readonly MenuRow[] = [
  { number: 1, id: "menu.need", section: "Get help", title: "📣 I need someone", description: "Plumber, mechanic, tutor... I'll alert trusted people near you" },
  { number: 2, id: "menu.helper", section: "Get help", title: "🙋 I can help", description: "Get job alerts for what you do. Free" },
  { number: 3, id: "menu.find", section: "Get help", title: "🔎 Find a business", description: "Salons, shops, food, services and more" },
  { number: 4, id: "menu.review", section: "Trust", title: "⭐ Rate or review", description: "Write a review, or read what people say" },
  { number: 5, id: "menu.scam", section: "Trust", title: "🚨 Scam check", description: "Check a number or seller before you pay" },
  { number: 6, id: "menu.buy_sell", section: "Buy, sell & work", title: "🛒 Buy or sell", description: "Post an item or find what you need" },
  { number: 7, id: "menu.jobs", section: "Buy, sell & work", title: "💼 Jobs", description: "Find work or hire someone" },
  { number: 8, id: "menu.houses", section: "Buy, sell & work", title: "🏠 Houses & rentals", description: "Rooms, cottages and houses by area" },
  { number: 9, id: "menu.area", section: "My area", title: "Community intelligence", description: "What's trending, in demand and new" },
  { number: 10, id: "menu.profile", section: "Me", title: "👤 Profile & feedback", description: "Credits, your reviews, and send feedback" },
] as const;

/** Rows that still work when tapped on an older message or reached in words, but are not listed. */
const UNLISTED_ROWS: readonly MenuRow[] = [
  { number: 0, id: "menu.add_business", section: "Get help", title: "➕ Add a missing business", description: "Know a good one we don't have? Add it" },
  { number: 0, id: "menu.ask", section: "Me", title: "💬 Ask Wisdom", description: "Any question. Simple searches are free" },
];

export const MENU_BUTTON_TEXT = "Choose an option";
export const MENU_FOOTER = "Or just type what you need";

/** One line of text (titles, labels): whitespace collapsed, cut with an ellipsis. */
export function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** A message body: line breaks kept, cut with an ellipsis when it exceeds WhatsApp's limit. */
export function clipText(value: string, max: number): string {
  const clean = value.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** The menu as a WhatsApp interactive list, grouped by section in display order. */
export function menuInteractive(body: string): WhatsAppInteractiveMessage {
  const sections: { title: string; rows: { id: string; title: string; description: string }[] }[] = [];
  for (const row of MENU_ROWS) {
    let section = sections.find((candidate) => candidate.title === row.section);
    if (!section) { section = { title: clip(row.section, 24), rows: [] }; sections.push(section); }
    section.rows.push({ id: row.id, title: clip(row.title, 24), description: clip(row.description, 72) });
  }
  return { type: "list", body: clipText(body, 1024), footer: MENU_FOOTER, buttonText: MENU_BUTTON_TEXT, sections };
}

/** The same menu as numbered plain text, with real line breaks. */
export function menuText(): string {
  const lines: string[] = [];
  let section = "";
  for (const row of MENU_ROWS) {
    if (row.section !== section) {
      if (lines.length) lines.push("");
      lines.push(`*${row.section}*`);
      section = row.section;
    }
    lines.push(`${row.number}. ${row.title}`);
  }
  lines.push("", "Reply with a number, or just type what you need.");
  return lines.join("\n");
}

export function isMenuCommand(text: string): boolean {
  return /^(?:menu|main menu|start|options|0)$/i.test(text.trim());
}

/** Resolves a tapped row id ("menu.find") or a bare number ("1".."10"); null for anything else. */
export function resolveMenuSelection(text: string): MenuRow | null {
  const trimmed = text.trim();
  const byId = MENU_ROWS.find((row) => row.id === trimmed) ?? UNLISTED_ROWS.find((row) => row.id === trimmed);
  if (byId) return byId;
  if (!/^(?:10|[1-9])$/.test(trimmed)) return null;
  const number = Number.parseInt(trimmed, 10);
  return MENU_ROWS.find((row) => row.number === number) ?? null;
}
