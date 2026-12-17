"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./admin.module.css";
import { BusinessView } from "./business-view";
import { QR_CARD_HEIGHT, QR_CARD_WIDTH, qrCardFileName, qrCardSvg } from "@/lib/connect/qr-card";

type RangeKey = "today" | "7d" | "30d";
type View = "command" | "founder" | "demand" | "business" | "benita" | "overview" | "people" | "agents" | "check" | "cards" | "health" | "try";
type QueueKind = "reviews" | "listings" | "businesses" | "scams";

interface Metrics {
  totals: { whatsappUsers: number; newWhatsappUsers: number; conversations: number; messages: number; businesses: number; connectReviews: number; listings: number; cards: number };
  toCheck: { reviews: number; listings: number; businesses: number; scamReports: number };
  activity: {
    inboundMessages: number; messagesPerDay: { day: string; total: number }[]; reviews: number; verifiedVisitReviews: number; listings: number; businessesAdded: number;
    cardTaps: number; searches: number; journeys: { label: string; total: number }[]; topSearches: { label: string; total: number }[]; notFound: { category: string; city: string; total: number }[];
  };
  credits: { welcomeGranted: number; earned: number; spentOnDeepQuestions: number; refundsAndAdjustments: number; unused: number; spentInRange: number };
  ai: { callsInRange: number; deepQuestionsInRange: number; costUsdInRange: number; costPerDeepQuestionUsd: number | null };
  assistantNames: { name: string; users: number }[];
  benita: {
    recordsBySource: { label: string; total: number }[]; recordsByCity: { label: string; total: number }[];
    webListings: number; whatsappListings: number; facts: number; queue: { label: string; total: number }[];
    lastJobs: { source: string; status: string; accepted: number; at: string; error: string | null }[];
  } | null;
}
interface QueueItem { id: string; title: string; detail: string; tags: string[]; status: string; createdAt: string }
interface Card { id: string; code: string; status: "active" | "paused" | "unassigned"; businessName: string | null; businessPlace: string | null; taps: number; reviews: number; newUsers: number; links: { nfc: string; qr: string; app: string; appQr: string; whatsapp?: string } }
interface BusinessOption { id: string; name: string; place: string }
interface Health {
  health?: {
    webhook?: { processingFailed?: number; skippedUnreadableMessages?: number; duplicateDeliveriesIgnored?: number };
    outbound?: { failuresRecorded?: number; repliesWithoutProviderAcceptance?: number; repliesSent?: number };
    identity?: { unlinkedIdentities?: number; conversationsWithoutIdentity?: number };
    lastSuccessfulReplyAt?: string | null;
  };
}

const TOKEN_KEY = "trusthub-admin-session";
const RANGES: { key: RangeKey; label: string }[] = [{ key: "today", label: "Today" }, { key: "7d", label: "7 days" }, { key: "30d", label: "30 days" }];
const QUEUES: { key: QueueKind; label: string; approve: string; reject: string; empty: string }[] = [
  { key: "reviews", label: "Reviews", approve: "Publish", reject: "Hide", empty: "No reviews to check." },
  { key: "listings", label: "Listings", approve: "Approve", reject: "Reject", empty: "No listings waiting." },
  { key: "businesses", label: "New businesses", approve: "Add to directory", reject: "Reject", empty: "No submitted businesses waiting." },
  { key: "scams", label: "Scam reports", approve: "Confirm", reject: "Dismiss", empty: "No open scam reports." },
];

type StoredSession = { token: string; refreshToken?: string | null; expiresAt: number };

/** The admin session lives on this device until "Sign out", and renews itself quietly before it expires. */
function readSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY) ?? "null") as StoredSession | null;
    return stored?.token ? stored : null;
  } catch { return null; }
}
function saveSession(session: StoredSession | null) {
  try {
    if (session) localStorage.setItem(TOKEN_KEY, JSON.stringify(session));
    else localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* private mode: the session simply lasts for this visit */ }
}
async function renewSession(refreshToken: string): Promise<StoredSession | null> {
  try {
    const response = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }) });
    if (!response.ok) return null;
    const body = await response.json() as StoredSession;
    return body.token ? body : null;
  } catch { return null; }
}

const number = (value: number | null | undefined) => (value === null || value === undefined ? "n/a" : value.toLocaleString());

export default function AdminPage() {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [ready, setReady] = useState(false);
  const accept = useCallback((next: StoredSession | null) => { saveSession(next); setSession(next); }, []);
  useEffect(() => {
    const stored = readSession();
    if (stored && stored.expiresAt - Date.now() > 60_000) { setSession(stored); setReady(true); return; }
    if (stored?.refreshToken) {
      void renewSession(stored.refreshToken).then((next) => { accept(next); setReady(true); });
      return;
    }
    accept(null);
    setReady(true);
  }, [accept]);
  // Renew a few minutes before the session runs out, so the console never signs you out mid-task.
  useEffect(() => {
    if (!session?.refreshToken) return;
    const wait = Math.max(30_000, session.expiresAt - Date.now() - 5 * 60_000);
    const timer = window.setTimeout(() => { void renewSession(session.refreshToken as string).then((next) => { if (next) accept(next); }); }, wait);
    return () => window.clearTimeout(timer);
  }, [session, accept]);
  const signOut = useCallback(() => accept(null), [accept]);
  if (!ready) return null;
  if (!session) return <Login onSignedIn={(next) => accept(next)} />;
  return <Console token={session.token} onSignOut={signOut} />;
}

function Login({ onSignedIn }: { onSignedIn: (session: StoredSession) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  async function submit(reset: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reset ? { email, reset: true } : { email, password }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) setMessage({ kind: "error", text: body.error ?? "Sign-in failed." });
      else if (reset) setMessage({ kind: "info", text: body.message });
      else onSignedIn({ token: body.token, refreshToken: body.refreshToken ?? null, expiresAt: body.expiresAt });
    } catch { setMessage({ kind: "error", text: "Sign-in is temporarily unavailable." }); }
    setBusy(false);
  }

  return (
    <main className={styles.loginPage}>
      <form className={styles.login} onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
        <div className={styles.brand}><span className={styles.mark}>T</span><span><b>TrustHub</b><small>Connect admin</small></span></div>
        <h1>Sign in</h1>
        <p className={styles.muted}>Use your TrustHub account. Only administrators can open this page.</p>
        <label className={styles.field}>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
        <label className={styles.field}>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        {message ? <p className={message.kind === "error" ? styles.error : styles.info} role="status">{message.text}</p> : null}
        <button className={styles.primary} type="submit" disabled={busy || !email || !password}>{busy ? "Signing in…" : "Sign in"}</button>
        <button className={styles.link} type="button" disabled={busy || !email} onClick={() => void submit(true)}>Forgot your password?</button>
      </form>
    </main>
  );
}

function Console({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const [view, setView] = useState<View>("command");
  const [range, setRange] = useState<RangeKey>("7d");
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  const api = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(path, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) { onSignOut(); throw new Error(body.error ?? "Please sign in again."); }
    if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
    return body as T;
  }, [token, onSignOut]);

  const loadMetrics = useCallback(async () => {
    try { setMetrics(await api<Metrics>(`/api/admin/connect?range=${range}`)); setError(null); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The overview could not be loaded."); }
  }, [api, range]);
  useEffect(() => { void loadMetrics(); }, [loadMetrics]);

  const waiting = metrics ? metrics.toCheck.reviews + metrics.toCheck.listings + metrics.toCheck.businesses + metrics.toCheck.scamReports : 0;
  const nav: { key: View; label: string; badge?: number }[] = [
    { key: "command", label: "Command centre" },
    { key: "founder", label: "Founder" },
    { key: "demand", label: "What's in demand" },
    { key: "business", label: "Business" },
    { key: "benita", label: "Ask Benita" },
    { key: "overview", label: "Overview" },
    { key: "people", label: "People" },
    { key: "agents", label: "Agents" },
    { key: "check", label: "To check", badge: waiting },
    { key: "cards", label: "Review cards" },
    { key: "health", label: "System health" },
    { key: "try", label: "Try Wisdom" },
  ];

  return (
    <div className={styles.shell}>
      <aside className={styles.side}>
        <div className={styles.brand}><span className={styles.mark}>T</span><span><b>TrustHub</b><small>Connect admin</small></span></div>
        <nav className={styles.nav} aria-label="Admin sections">
          {nav.map((item) => (
            <button key={item.key} type="button" className={view === item.key ? styles.navOn : styles.navItem} onClick={() => setView(item.key)} aria-current={view === item.key ? "page" : undefined}>
              {item.label}{item.badge ? <span className={styles.badge}>{item.badge}</span> : null}
            </button>
          ))}
        </nav>
        <button type="button" className={styles.signOut} onClick={onSignOut}>Sign out</button>
      </aside>
      <main className={styles.main}>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        {view === "command" ? <CommandCentre api={api} /> : null}
        {view === "founder" ? <Founder api={api} /> : null}
        {view === "demand" ? <Demand api={api} /> : null}
        {view === "business" ? <BusinessView api={api} /> : null}
        {view === "people" ? <People api={api} /> : null}
        {view === "agents" ? <Agents api={api} /> : null}
        {view === "overview" ? <Overview metrics={metrics} range={range} setRange={setRange} /> : null}
        {view === "check" ? <ToCheck api={api} onChanged={loadMetrics} counts={metrics?.toCheck ?? null} /> : null}
        {view === "cards" ? <Cards api={api} /> : null}
        {view === "health" ? <HealthView api={api} range={range} /> : null}
        {view === "benita" ? <BenitaAdvisor api={api} /> : null}
        {view === "try" ? <TryWisdom api={api} /> : null}
      </main>
    </div>
  );
}

function Overview({ metrics, range, setRange }: { metrics: Metrics | null; range: RangeKey; setRange: (range: RangeKey) => void }) {
  const peak = Math.max(1, ...(metrics?.activity.messagesPerDay.map((day) => day.total) ?? [1]));
  const journeyPeak = Math.max(1, ...(metrics?.activity.journeys.map((item) => item.total) ?? [1]));
  return (
    <>
      <header className={styles.head}>
        <div><h1>Overview</h1><p className={styles.muted}>All of TrustHub Connect at a glance. Activity numbers cover the selected period.</p></div>
        <div className={styles.pills} role="group" aria-label="Period">
          {RANGES.map((item) => <button key={item.key} type="button" className={range === item.key ? styles.pillOn : styles.pill} onClick={() => setRange(item.key)}>{item.label}</button>)}
        </div>
      </header>
      {!metrics ? <p className={styles.muted}>Loading…</p> : (
        <>
          <div className={styles.kpis}>
            <Kpi label="WhatsApp users" value={metrics.totals.whatsappUsers} note={`${metrics.totals.newWhatsappUsers} new in this period`} />
            <Kpi label="Messages received" value={metrics.activity.inboundMessages} note={`${number(metrics.totals.messages)} stored in total`} />
            <Kpi label="Reviews" value={metrics.activity.reviews} note={`${metrics.activity.verifiedVisitReviews} from card taps`} />
            <Kpi label="Listings posted" value={metrics.activity.listings} note={`${metrics.toCheck.listings} waiting to be checked`} warn={metrics.toCheck.listings > 0} />
            <Kpi label="Businesses" value={metrics.totals.businesses} note={`${metrics.activity.businessesAdded} submitted this period`} />
            <Kpi label="Searches, no result" value={metrics.activity.notFound.reduce((sum, item) => sum + item.total, 0)} note="demand nobody serves yet" />
          </div>
          <div className={styles.row}>
            <section className={styles.panel} style={{ flex: "2 1 420px" }}>
              <h2>Messages per day</h2>
              <p className={styles.muted}>Inbound WhatsApp messages, by day in Harare time.</p>
              {metrics.activity.messagesPerDay.length ? (
                <div className={styles.bars} role="img" aria-label="Messages per day">
                  {metrics.activity.messagesPerDay.map((day) => (
                    <div key={day.day} className={styles.barCol} title={`${day.day}: ${day.total}`}>
                      <span className={styles.barValue}>{day.total}</span>
                      <span className={styles.bar} style={{ height: `${Math.max(4, (day.total / peak) * 140)}px` }} />
                      <span className={styles.barLabel}>{day.day.slice(5)}</span>
                    </div>
                  ))}
                </div>
              ) : <p className={styles.empty}>No messages in this period.</p>}
            </section>
            <section className={styles.panel} style={{ flex: "1 1 280px" }}>
              <h2>Credits</h2>
              <p className={styles.muted}>Free credits only for now. No payments.</p>
              <Line label="Welcome credits given" value={metrics.credits.welcomeGranted} />
              <Line label="Earned by contributing" value={metrics.credits.earned} />
              <Line label="Spent on deep questions" value={metrics.credits.spentOnDeepQuestions} />
              <Line label="Still unused" value={metrics.credits.unused} />
              <Line label="AI cost this period" value={`$${metrics.ai.costUsdInRange.toFixed(2)}`} />
              <p className={styles.note}>{metrics.ai.costPerDeepQuestionUsd === null ? "No deep questions yet, so there's no cost per question to price from." : `Average cost per deep question: $${metrics.ai.costPerDeepQuestionUsd.toFixed(2)}. Use this to set a price later.`}</p>
            </section>
          </div>
          <div className={styles.row}>
            <section className={styles.panel} style={{ flex: "1 1 320px" }}>
              <h2>What people use</h2>
              <p className={styles.muted}>Searches by journey this period</p>
              {metrics.activity.journeys.length ? metrics.activity.journeys.map((item) => (
                <div key={item.label} className={styles.hbar}><span>{item.label}</span><span className={styles.track}><span style={{ width: `${(item.total / journeyPeak) * 100}%` }} /></span><b>{item.total}</b></div>
              )) : <p className={styles.empty}>No searches yet.</p>}
            </section>
            <section className={styles.panel} style={{ flex: "1 1 320px" }}>
              <h2>Searched, but not found</h2>
              <p className={styles.muted}>Add these businesses first</p>
              {metrics.activity.notFound.length ? metrics.activity.notFound.map((item) => <Line key={`${item.category}-${item.city}`} label={`${item.category} · ${item.city}`} value={`${item.total}×`} />) : <p className={styles.empty}>Nothing yet. This fills up as people search.</p>}
            </section>
            {metrics.benita ? <BenitaPanel benita={metrics.benita} /> : null}
            <section className={styles.panel} style={{ flex: "1 1 240px" }}>
              <h2>Assistant names</h2>
              <p className={styles.muted}>Each person always meets the same name</p>
              {metrics.assistantNames.filter((item) => item.users > 0).map((item) => <Line key={item.name} label={item.name} value={`${item.users} ${item.users === 1 ? "user" : "users"}`} />)}
            </section>
          </div>
        </>
      )}
    </>
  );
}

/** What Benita knows and what it collected last: the pile that fuels every answer. */
function BenitaPanel({ benita }: { benita: NonNullable<Metrics["benita"]> }) {
  const places = benita.recordsBySource.reduce((sum, item) => sum + item.total, 0);
  const pending = benita.queue.filter((item) => item.label.endsWith(":pending")).reduce((sum, item) => sum + item.total, 0);
  return (
    <section className={styles.panel} style={{ flex: "1 1 320px" }}>
      <h2>Benita knowledge engine</h2>
      <p className={styles.muted}>{number(places)} places · {number(benita.webListings)} web listings · {number(benita.facts)} facts · {number(pending)} pages waiting</p>
      {benita.recordsBySource.slice(0, 8).map((item) => <Line key={item.label} label={item.label} value={item.total} />)}
      <p className={styles.muted}>Latest collection runs</p>
      {benita.lastJobs.slice(0, 6).map((job) => <Line key={`${job.source}-${job.at}`} label={`${job.source} · ${job.status}${job.error ? ` (${job.error})` : ""}`} value={job.accepted} />)}
    </section>
  );
}

type ChatLine = { from: "you" | "wisdom"; text: string; buttons?: string[]; ms?: number };

/** Talk to Wisdom in the browser: the same pipeline and data as WhatsApp, on a private test number. */
const BENITA_STARTERS = [
  "I want to start a business in Harare. What would you advise?",
  "What are people searching for that nobody offers?",
  "What does a 2 bedroom house rent for in Avondale?",
  "What is a Honda Fit selling for right now?",
  "What news should a business owner know today?",
  "Which trades look crowded in Bulawayo?",
];

/** TrustHub's own business intelligence, answered from everything Benita and Connect hold. */
function BenitaAdvisor({ api }: { api: Api }) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<{ question: string; city: string | null; surface: string; created_at: string }[]>([]);
  const loadRecent = useCallback(async () => {
    const found = await api<{ recent: typeof recent }>("/api/benita/ask?recent=1").catch(() => null);
    if (found) setRecent(found.recent);
  }, [api]);
  useEffect(() => { void loadRecent(); }, [loadRecent]);

  async function send(message: string) {
    const said = message.trim();
    if (said.length < 3 || busy) return;
    const history = lines.slice(-4).map((line) => ({ role: line.from === "you" ? "user" : "benita", body: line.text }));
    setBusy(true); setError(null); setText("");
    setLines((current) => [...current, { from: "you", text: said }]);
    try {
      const started = await api<{ id?: string; answer?: string }>("/api/benita/ask", { method: "POST", body: JSON.stringify({ question: said, history }) });
      if (started.answer) { setLines((current) => [...current, { from: "wisdom", text: started.answer as string }]); return; }
      for (let tries = 0; tries < 40; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const state = await api<{ status: string; answer: string | null }>(`/api/benita/ask?id=${started.id}`).catch(() => null);
        if (state?.answer) { setLines((current) => [...current, { from: "wisdom", text: state.answer as string }]); return; }
        if (state?.status === "failed") break;
      }
      setError("Benita couldn't answer just now. Please try again.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Benita couldn't answer just now.");
    } finally { setBusy(false); void loadRecent(); }
  }

  return (
    <>
      <div className={styles.head}><div><h1>Ask Benita</h1><p className={styles.muted}>Our own business intelligence: real prices, demand, businesses, jobs, news and reviews. Answers can take about 30 seconds, and you can leave this screen while she works.</p></div></div>
      <section className={styles.panel}>
        <div className={styles.chat} aria-live="polite">
          {lines.length === 0 ? <p className={styles.muted}>Ask anything about business in Zimbabwe, or tap a question below.</p> : null}
          {lines.map((line, index) => <div key={index} className={line.from === "you" ? styles.bubbleYou : styles.bubbleWisdom}><div className={styles.bubbleText}>{line.text}</div></div>)}
          {busy ? <div className={styles.bubbleWisdom}><div className={styles.bubbleText}>Benita is reading the data…</div></div> : null}
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <form className={styles.chatForm} onSubmit={(event) => { event.preventDefault(); void send(text); }}>
          <input className={styles.chatInput} value={text} onChange={(event) => setText(event.target.value)} placeholder="Ask Benita" aria-label="Question" maxLength={800} />
          <button type="submit" className={styles.primarySmall} disabled={busy || text.trim().length < 3}>Ask</button>
        </form>
        <div className={styles.tags}>{BENITA_STARTERS.map((example) => <button type="button" key={example} className={styles.tag} onClick={() => void send(example)} disabled={busy}>{example}</button>)}</div>
      </section>
      <section className={styles.panel}>
        <h2>What people are asking</h2>
        <p className={styles.muted}>Questions from the app, so you can see what people want to know.</p>
        {recent.length === 0 ? <p className={styles.empty}>No questions yet.</p> : recent.map((item) => <div key={`${item.created_at}-${item.question}`} className={styles.item}><div className={styles.itemText}><b>{item.question}</b><span>{[item.surface === "admin" ? "You" : "App", item.city, new Date(item.created_at).toLocaleString()].filter(Boolean).join(" · ")}</span></div></div>)}
      </section>
    </>
  );
}

function TryWisdom({ api }: { api: Api }) {
  const [phone, setPhone] = useState(() => `+2637000${String(Math.floor(10000 + Math.random() * 89999))}`);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [lines]);

  async function send(message: string) {
    const said = message.trim();
    if (!said || busy) return;
    setBusy(true); setError(null); setText("");
    setLines((current) => [...current, { from: "you", text: said }]);
    try {
      const reply = await api<{ reply: string; buttons: string[]; list: string[]; ms: number }>("/api/admin/simulate", { method: "POST", body: JSON.stringify({ phoneNumber: phone, text: said }) });
      setLines((current) => [...current, { from: "wisdom", text: reply.reply, buttons: [...(reply.buttons ?? []), ...(reply.list ?? [])], ms: reply.ms }]);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "";
      setError(/load failed|failed to fetch|network/i.test(message) ? "Your connection dropped while Wisdom was thinking. Deep questions can take about 30 seconds. Please try again and keep this screen open." : message || "Wisdom could not answer just now.");
    } finally { setBusy(false); }
  }

  const examples = ["Hi", "Hotel in Masvingo", "$1200 house in Borrowdale", "I want to start a business in Harare, what would you advise?", "fuel price today", "7", "Honda Fit for sale"];
  return (
    <>
      <div className={styles.head}><div><h1>Try Wisdom</h1><p className={styles.muted}>The same answers people get on WhatsApp, from live TrustHub and Benita data. You are chatting as {phone}.</p></div>
        <button type="button" className={styles.secondary} onClick={() => { setPhone(`+2637000${String(Math.floor(10000 + Math.random() * 89999))}`); setLines([]); }}>New person</button></div>
      <section className={styles.panel}>
        <div className={styles.chat} aria-live="polite">
          {lines.length === 0 ? <p className={styles.muted}>Say hello, or tap an example below.</p> : null}
          {lines.map((line, index) => (
            <div key={index} className={line.from === "you" ? styles.bubbleYou : styles.bubbleWisdom}>
              <div className={styles.bubbleText}>{line.text}</div>
              {line.buttons?.length ? <div className={styles.tags}>{line.buttons.map((button) => <button type="button" key={button} className={styles.tag} onClick={() => void send(button)} disabled={busy}>{button}</button>)}</div> : null}
              {line.ms ? <small className={styles.muted}>{(line.ms / 1000).toFixed(1)} s</small> : null}
            </div>
          ))}
          {busy ? <div className={styles.bubbleWisdom}><div className={styles.bubbleText}>…</div></div> : null}
          <div ref={endRef} />
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <form className={styles.chatForm} onSubmit={(event) => { event.preventDefault(); void send(text); }}>
          <input className={styles.chatInput} value={text} onChange={(event) => setText(event.target.value)} placeholder="Type a message" aria-label="Message" maxLength={1000} />
          <button type="submit" className={styles.primarySmall} disabled={busy || !text.trim()}>Send</button>
        </form>
        <div className={styles.tags}>{examples.map((example) => <button type="button" key={example} className={styles.tag} onClick={() => void send(example)} disabled={busy}>{example}</button>)}</div>
      </section>
    </>
  );
}

type FounderNumbers = Record<string, number | null>;
type Person = { id: number; display_name: string | null; phone_number: string; joined_at: string; last_active: string | null; searches: number; reviews: number; listings: number; credits: number; agent: string | null; is_test: boolean };
type Agent = { id: number; code: string; name: string; phone: string | null; active: boolean; link: string; dashboard: string; clicks: number; clicksWeek: number; joined: number; joinedWeek: number; activeWeek: number; searches: number; reviews: number; listings: number };
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Harare" }) : "—";

/** The founder's home: the numbers that say whether TrustHub Connect is growing, and what to do about it. */
type TeamHealth = "green" | "amber" | "red" | "not_started";
interface TeamDepartment { id: string; agent: string; emoji: string; title: string; job: string; watches: string[] }
interface DepartmentStatusView { id: string; agent: string; emoji: string; title: string; health: TeamHealth; headline: string; issues: string[] }
interface CommandCentreData {
  report: { generatedAt: string; people: Record<string, number>; frontDesk: { aiModel: string | null; aiCalls24h: number; aiFailures24h: number }; quality: { at: string; result: { passed: number; failed: number; failures: { scenario: string; problem: string }[] } } | null };
  assessment: { overall: TeamHealth; departments: DepartmentStatusView[]; recommendations: { priority: number; owner: string; text: string }[]; have: string[]; missing: string[] };
  latestBriefing: { day: string; text: string; status: string; created_at: string } | null;
  foundersSet: number;
  team: TeamDepartment[];
  chief: { agent: string; emoji: string; title: string; job: string };
  env: { paidModel: boolean; briefingTemplate: boolean };
}
const HEALTH_COLOUR: Record<TeamHealth, string> = { green: "#067647", amber: "#b54708", red: "#b42318", not_started: "#667085" };
const HEALTH_WORD: Record<TeamHealth, string> = { green: "Running well", amber: "Needs a look", red: "Needs you", not_started: "Not built yet" };

/** The chief of staff's view: every department, its health, what to do next, and the latest briefing. */
function CommandCentre({ api }: { api: Api }) {
  const [data, setData] = useState<CommandCentreData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => api<CommandCentreData>("/api/admin/command-centre").then((body) => { setData(body); setError(null); }).catch((failure) => setError(failure instanceof Error ? failure.message : "The command centre could not load.")), [api]);
  useEffect(() => { void load(); const timer = setInterval(() => { void load(); }, 60_000); return () => clearInterval(timer); }, [load]);
  async function runNow() {
    setRunning(true); setNote(null);
    try {
      const result = await api<{ status: string; sent: number; waiting: number; quality: { passed: number; failed: number } }>("/api/admin/command-centre", { method: "POST" });
      setNote(`Tests: ${result.quality.passed} passed, ${result.quality.failed} failed. ${result.sent ? `Briefing sent to WhatsApp.` : result.waiting ? "Briefing saved. WhatsApp only allows it after you message TrustHub, so send *brief* to the TrustHub number." : "Briefing saved."}`);
      await load();
    } catch (failure) { setNote(failure instanceof Error ? failure.message : "Benita couldn't run just now."); }
    finally { setRunning(false); }
  }
  const people = data?.report.people ?? {};
  const byId = new Map(data?.team.map((department) => [department.id, department]) ?? []);
  const quality = data?.report.quality?.result;
  return (
    <>
      <header className={styles.head}>
        <div><h1>Command centre</h1><p className={styles.muted}>{data ? `${data.chief.emoji} ${data.chief.agent}, ${data.chief.title.toLowerCase()}: ${data.chief.job}` : "Loading the team…"}</p></div>
        <button type="button" className={styles.pillOn} onClick={runNow} disabled={running}>{running ? "Benita is working…" : "Run tests & brief me now"}</button>
      </header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {note ? <p className={styles.muted} role="status" style={{ marginBottom: 12 }}>{note}</p> : null}
      {data ? (
        <>
          <section className={styles.kpis}>
            <Kpi label="Using it now" value={people.activeNow ?? 0} note="people in the last 15 minutes" />
            <Kpi label="Active today" value={people.active24h ?? 0} note={`${people.active7d ?? 0} this week`} />
            <Kpi label="People" value={people.total ?? 0} note={`${people.newToday ?? 0} new today · ${people.new7d ?? 0} this week`} />
            <Kpi label="Messages" value={people.messages24h ?? 0} note={`last 24 hours · ${people.messages7d ?? 0} this week`} />
            <Kpi label="Nightly tests" value={quality ? quality.passed : 0} note={quality ? `passed · ${quality.failed} failed` : "not run yet"} warn={!!quality?.failed} />
            <Kpi label="AI replies" value={data.report.frontDesk.aiCalls24h ?? 0} note={`last 24 hours on ${data.env.paidModel ? "a paid" : "the free"} model · ${data.report.frontDesk.aiFailures24h ?? 0} failed`} warn={!data.env.paidModel && (data.report.frontDesk.aiCalls24h ?? 0) >= 40} />
          </section>

          <section className={styles.panel} style={{ marginBottom: 16 }}>
            <h2>What to do next</h2>
            {data.assessment.recommendations.length ? <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>{data.assessment.recommendations.map((item, index) => <li key={index}><b>{item.owner}:</b> {item.text.replace(/\*/g, "")}</li>)}</ol> : <p className={styles.muted}>Nothing urgent. The team is on it.</p>}
          </section>

          <h2 style={{ margin: "8px 0 12px" }}>The team</h2>
          <div className={styles.row} style={{ flexWrap: "wrap" }}>
            {data.assessment.departments.map((department) => {
              const info = byId.get(department.id);
              return (
                <section key={department.id} className={styles.panel} style={{ flex: "1 1 280px", borderTop: `4px solid ${HEALTH_COLOUR[department.health]}` }}>
                  <h2 style={{ marginBottom: 4 }}>{department.emoji} {department.agent} · {department.title}</h2>
                  <p style={{ color: HEALTH_COLOUR[department.health], fontWeight: 600, margin: "0 0 6px" }}>{HEALTH_WORD[department.health]}</p>
                  <p style={{ margin: "0 0 6px" }}>{department.headline}</p>
                  {department.issues.length ? <ul style={{ margin: "0 0 6px", paddingLeft: 18 }}>{department.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : null}
                  {info ? <p className={styles.muted} style={{ margin: 0 }}>{info.job} Watches: {info.watches.join(", ")}.</p> : null}
                </section>
              );
            })}
          </div>

          <div className={styles.row}>
            <section className={styles.panel} style={{ flex: "1 1 320px" }}>
              <h2>What we have</h2>
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>{data.assessment.have.map((item) => <li key={item}>{item}</li>)}</ul>
            </section>
            <section className={styles.panel} style={{ flex: "1 1 320px" }}>
              <h2>What we don&apos;t have yet</h2>
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>{data.assessment.missing.map((item) => <li key={item}>{item}</li>)}</ul>
            </section>
          </div>

          <TrustDecisions api={api} onDecided={() => { void load(); }} />
          <SameBusiness api={api} />

          {quality?.failures.length ? (
            <section className={styles.panel} style={{ marginBottom: 16 }}>
              <h2>🔍 James found problems in last night&apos;s test</h2>
              <ul style={{ margin: 0, paddingLeft: 18 }}>{quality.failures.map((failure) => <li key={failure.scenario}><b>{failure.scenario}:</b> {failure.problem}</li>)}</ul>
            </section>
          ) : null}

          <section className={styles.panel}>
            <h2>Benita&apos;s latest briefing</h2>
            {data.latestBriefing ? (
              <>
                <p className={styles.muted}>{new Date(data.latestBriefing.created_at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {data.latestBriefing.status === "sent" ? "sent to WhatsApp" : data.latestBriefing.status === "waiting" ? "waiting: message TrustHub and send *brief*" : data.latestBriefing.status}</p>
                <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0, lineHeight: 1.5 }}>{data.latestBriefing.text}</pre>
              </>
            ) : <p className={styles.muted}>No briefing yet. The first one is written before 7am, or tap &quot;Run tests &amp; brief me now&quot;.</p>}
            {!data.foundersSet ? <p className={styles.error}>No founder WhatsApp number is set, so the briefing can&apos;t be sent.</p> : null}
          </section>
        </>
      ) : null}
    </>
  );
}

interface TrustItem { business_id: string; name: string; city: string | null; category: string | null; suggestion: "verify" | "warn"; reason: string | null; score: number; rating: number; reviews: number; verified_visits: number; known_for: string[]; complaints: string[] }
interface TrustQueue { reviewedBusinesses: number; verified: number; warnings: number; toVerify: number; toWarn: number; items: TrustItem[] }

/** Emily (reviews) and Daniel (Trust & Safety) suggest; the founder decides. Customers only ever see the result. */
function TrustDecisions({ api, onDecided }: { api: Api; onDecided: () => void }) {
  const [queue, setQueue] = useState<TrustQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api<{ queue: TrustQueue }>("/api/admin/trust").then((body) => { setQueue(body.queue); setError(null); }).catch((failure) => setError(failure instanceof Error ? failure.message : "Trust decisions unavailable.")), [api]);
  useEffect(() => { void load(); }, [load]);
  async function decide(item: TrustItem, status: "verified" | "warning" | "none") {
    setBusy(item.business_id);
    try { await api("/api/admin/trust", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId: item.business_id, status }) }); await load(); onDecided(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Decision not saved."); }
    finally { setBusy(null); }
  }
  const nice = (codes: string[]) => codes.map((code) => code.replace(/_/g, " ")).join(", ");
  return (
    <section className={styles.panel} style={{ marginBottom: 16 }}>
      <h2>Trust decisions</h2>
      <p className={styles.muted}>Benita reads every review from the app and WhatsApp for the ten Trust DNA qualities and for scam warning signs. {queue ? `${queue.reviewedBusinesses} businesses have reviews · ${queue.verified} verified · ${queue.warnings} with a warning.` : ""} Customers never see the score, only a verified badge or a warning you approve here.</p>
      {error ? <p className={styles.error}>{error}</p> : null}
      {queue && !queue.items.length ? <p className={styles.muted}>Nothing to decide right now. Suggestions appear when a business has 3 or more reviewers, or when reviews describe a scam.</p> : null}
      {queue?.items.map((item) => (
        <div key={item.business_id} className={styles.line} style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: "1 1 320px" }}>
            <b>{item.suggestion === "warn" ? "🛡️ Daniel suggests a warning" : "⭐ Emily suggests TrustHub verified"}: {item.name}</b>{item.city ? `, ${item.city}` : ""}<br />
            <span className={styles.muted}>{item.reason ?? ""} · rating {item.rating} from {item.reviews} reviews · trust score {item.score}{item.known_for.length ? ` · known for ${nice(item.known_for)}` : ""}{item.complaints.length ? ` · complaints: ${nice(item.complaints)}` : ""}</span>
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            <button type="button" className={styles.pillOn} disabled={busy === item.business_id} onClick={() => void decide(item, item.suggestion === "warn" ? "warning" : "verified")}>{item.suggestion === "warn" ? "Warn customers" : "Verify"}</button>
            <button type="button" className={styles.pill} disabled={busy === item.business_id} onClick={() => void decide(item, "none")}>Not now</button>
          </span>
        </div>
      ))}
    </section>
  );
}

type DqBusiness = { id: string; name: string; category?: string | null; city?: string | null; area?: string | null; address?: string | null; phone?: string | null; map?: boolean; reviews?: number | null };
type DqQueue = { merged: number; pairsOpen: number; correctionsOpen: number; pairs: { a: string; b: string; reason: string | null; x: DqBusiness; y: DqBusiness }[]; corrections: { id: string; note: string; created_at: string; businesses: DqBusiness[] | null }[] };

/** Listings that may be one business (the founder decides), and customers' "Wrong details?" reports. */
function SameBusiness({ api }: { api: Api }) {
  const [queue, setQueue] = useState<DqQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api<{ queue: DqQueue }>("/api/admin/data-quality").then((body) => { setQueue(body.queue); setError(null); }).catch((failure) => setError(failure instanceof Error ? failure.message : "Data quality unavailable.")), [api]);
  useEffect(() => { void load(); }, [load]);
  async function send(key: string, body: Record<string, unknown>) {
    setBusy(key);
    try { await api("/api/admin/data-quality", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); await load(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Decision not saved."); }
    finally { setBusy(null); }
  }
  const card = (b: DqBusiness) => (
    <span style={{ flex: "1 1 220px" }}>
      <b>{b.name}</b><br />
      <span className={styles.muted}>{[b.category, b.address, b.area, b.city].filter(Boolean).join(" · ") || "no address"}<br />{b.phone ?? "no phone"}{b.map ? " · on the map" : ""}{b.reviews ? ` · ${b.reviews} reviews` : ""}</span>
    </span>
  );
  return (
    <section className={styles.panel} style={{ marginBottom: 16 }}>
      <h2>Same business?</h2>
      <p className={styles.muted}>Benita already joined {queue?.merged ?? "…"} copies that were certainly the same place (nothing is deleted; every merge can be undone). These {queue?.pairsOpen ?? "…"} pairs share a name but she isn&apos;t sure, for example a chain with branches. Yes joins them into one; No keeps both.</p>
      {error ? <p className={styles.error}>{error}</p> : null}
      {queue?.pairs.map((pair) => {
        const key = `${pair.a}:${pair.b}`;
        return (
          <div key={key} className={styles.line} style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
            {card(pair.x)}{card(pair.y)}
            <span style={{ display: "flex", gap: 8 }}>
              <button type="button" className={styles.pillOn} disabled={busy === key} onClick={() => void send(key, { a: pair.a, b: pair.b, same: true })}>Same place</button>
              <button type="button" className={styles.pill} disabled={busy === key} onClick={() => void send(key, { a: pair.a, b: pair.b, same: false })}>Different</button>
            </span>
          </div>
        );
      })}
      {queue && queue.correctionsOpen ? <h3 style={{ marginTop: 16 }}>Customers say: wrong details ({queue.correctionsOpen})</h3> : null}
      {queue?.corrections.map((item) => (
        <div key={item.id} className={styles.line} style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: "1 1 320px" }}>&ldquo;{item.note}&rdquo;<br /><span className={styles.muted}>About: {(item.businesses ?? []).map((b) => [b.name, b.address || b.city, b.phone].filter(Boolean).join(", ")).join(" | ")}</span></span>
          <span style={{ display: "flex", gap: 8 }}>
            <button type="button" className={styles.pillOn} disabled={busy === item.id} onClick={() => void send(item.id, { correctionId: item.id, status: "done" })}>Fixed</button>
            <button type="button" className={styles.pill} disabled={busy === item.id} onClick={() => void send(item.id, { correctionId: item.id, status: "dismissed" })}>Ignore</button>
          </span>
        </div>
      ))}
    </section>
  );
}

function Founder({ api }: { api: Api }) {
  const [numbers, setNumbers] = useState<FounderNumbers | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api<{ numbers: FounderNumbers }>("/api/admin/people").then((body) => setNumbers(body.numbers)).catch((failure) => setError(failure instanceof Error ? failure.message : "Numbers unavailable.")); }, [api]);
  const n = (key: string) => Number(numbers?.[key] ?? 0);
  const aiUsed = n("aiCallsToday");
  return (
    <>
      <header className={styles.head}><div><h1>Founder</h1><p className={styles.muted}>Everything that matters today. Add this page to your home screen: in your browser menu, tap &quot;Add to Home screen&quot;.</p></div></header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <WhatsAppKey api={api} />
      <BenitaHealth api={api} />
      <section className={styles.kpis}>
        <Kpi label="People" value={n("people")} note={`${n("peopleToday")} new today · ${n("peopleWeek")} this week`} />
        <Kpi label="Active" value={n("activeToday")} note={`today · ${n("activeWeek")} this week`} />
        <Kpi label="Named" value={n("named")} note="left a name or have a profile" />
        <Kpi label="Searches" value={n("searchesWeek")} note={`this week · ${n("foundRateWeek")}% found something`} warn={n("foundRateWeek") < 50 && n("searchesWeek") > 0} />
        <Kpi label="Reviews" value={n("reviews")} note={`${n("listingsByPeople")} listings posted by people`} />
        <Kpi label="Agents" value={n("agents")} note={`${n("referred")} people joined through agents`} />
      </section>
      <div className={styles.row}>
        <section className={styles.panel} style={{ flex: "1 1 320px" }}>
          <h2>Wisdom&apos;s AI today</h2>
          <Line label="AI calls (last 24 hours)" value={aiUsed} />
          <Line label="Failed calls" value={n("aiFailedToday")} />
          <p className={styles.muted}>{aiUsed >= 40 ? "Close to the free limit of 50 a day. Buy $10 of OpenRouter credit once to raise it to 1,000 a day." : "The free plan allows 50 a day; $10 of OpenRouter credit raises it to 1,000."}</p>
        </section>
        <section className={styles.panel} style={{ flex: "1 1 320px" }}>
          <h2>Benita&apos;s knowledge</h2>
          <Line label="Places and providers" value={n("places")} />
          <Line label="Homes, cars and jobs listed" value={n("webListings")} />
          <Line label="News this week" value={n("news")} />
          <Line label="Database size" value={`${n("dbMb")} MB of 500 MB (free plan)`} />
        </section>
      </div>
    </>
  );
}

interface DemandRow { service: string; asks: number; notFound: number; helpRequests: number; helpers: number; towns: string[] }
interface DemandReportView {
  days: number;
  city: string | null;
  totals: { searches: number; helpRequests: number; jobAdverts: number };
  services: DemandRow[];
  gaps: DemandRow[];
  skillsWanted: { label: string; count: number }[];
  topQuestions?: { label: string; count: number }[];
  unanswered?: { text: string; city: string | null; kind: string }[];
}

/** What people ask TrustHub for, what they could not find, and which skills employers want: where the opportunities are. */
function Demand({ api }: { api: Api }) {
  const [days, setDays] = useState(30);
  const [town, setTown] = useState("");
  const [query, setQuery] = useState("");
  const [report, setReport] = useState<DemandReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api<{ report: DemandReportView }>(`/api/admin/demand?days=${days}${query ? `&city=${encodeURIComponent(query)}` : ""}`)
      .then((body) => { setReport(body.report); setError(null); })
      .catch((failure) => setError(failure instanceof Error ? failure.message : "Demand unavailable."));
  }, [api, days, query]);
  const where = report?.city ?? "all of Zimbabwe";
  return (
    <>
      <header className={styles.head}>
        <div><h1>What&apos;s in demand</h1><p className={styles.muted}>Counted from what people asked TrustHub for, and from job adverts. Use it to see which services and skills to go into.</p></div>
        <form onSubmit={(event) => { event.preventDefault(); setQuery(town.trim()); }} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input aria-label="Town" placeholder="Town (blank for all)" value={town} onChange={(event) => setTown(event.target.value)} />
          <select aria-label="Period" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
          <button type="submit">Show</button>
        </form>
      </header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {report ? (
        <>
          <section className={styles.kpis}>
            <Kpi label="Searches" value={report.totals.searches} note={`in ${where}, last ${report.days} days`} />
            <Kpi label="Help requests" value={report.totals.helpRequests} note="people asking for someone to do a job" />
            <Kpi label="Job adverts" value={report.totals.jobAdverts} note="employers looking for skills" />
          </section>
          <div className={styles.row}>
            <section className={styles.panel} style={{ flex: "2 1 420px" }}>
              <h2>Services people ask for</h2>
              {report.services.length ? (
                <div className={styles.tableWrap}><table className={styles.table}>
                  <thead><tr><th>Service</th><th>Asked</th><th>Not found</th><th>Help requests</th><th>Helpers</th><th>Towns</th></tr></thead>
                  <tbody>{report.services.map((row) => (
                    <tr key={row.service}><td>{row.service}</td><td>{row.asks}</td><td>{row.notFound}</td><td>{row.helpRequests}</td><td>{row.helpers}</td><td>{row.towns.slice(0, 3).join(", ")}{row.towns.length > 3 ? ` +${row.towns.length - 3}` : ""}</td></tr>
                  ))}</tbody>
                </table></div>
              ) : <p className={styles.empty}>No searches yet in this period. This fills up as people use the bot.</p>}
            </section>
            <section className={styles.panel} style={{ flex: "1 1 280px" }}>
              <h2>Gaps: asked for, not available</h2>
              {report.gaps.length ? <ul>{report.gaps.map((row) => <li key={row.service}><b>{row.service}</b>: {row.notFound ? `${row.notFound} found nothing` : ""}{row.notFound && row.helpRequests && !row.helpers ? ", " : ""}{row.helpRequests && !row.helpers ? `${row.helpRequests} help request${row.helpRequests === 1 ? "" : "s"}, no helpers yet` : ""}</li>)}</ul> : <p className={styles.empty}>No gaps found yet.</p>}
              <h2 style={{ marginTop: 16 }}>Skills employers want</h2>
              {report.skillsWanted.length ? <ul>{report.skillsWanted.map((item) => <li key={item.label}>{item.label}: {item.count}</li>)}</ul> : <p className={styles.empty}>No job adverts in this period.</p>}
            </section>
          </div>
          <div className={styles.row}>
            <section className={styles.panel} style={{ flex: "1 1 320px" }}>
              <h2>Most-asked questions</h2>
              {report.topQuestions?.length ? <ul>{report.topQuestions.map((item) => <li key={item.label}>{item.label} <span className={styles.muted}>({item.count})</span></li>)}</ul> : <p className={styles.empty}>No question has been asked more than once yet.</p>}
            </section>
            <section className={styles.panel} style={{ flex: "2 1 420px" }}>
              <h2>Unanswered: what Benita learns next</h2>
              {report.unanswered?.length ? <ul>{report.unanswered.map((item) => <li key={item.text}>{item.text}{item.city ? ` · ${item.city}` : ""} <span className={styles.muted}>({item.kind})</span></li>)}</ul> : <p className={styles.empty}>Nothing unanswered in this period.</p>}
            </section>
          </div>
        </>
      ) : !error ? <p className={styles.muted}>Loading…</p> : null}
    </>
  );
}

interface BenitaCheck { check: string; status: "ok" | "warn" | "stale"; detail: string; last: string | null }

/** Benita's daily accuracy check: is each kind of information still fresh? Red means people may be seeing something out of date. */
function BenitaHealth({ api }: { api: Api }) {
  const [checks, setChecks] = useState<BenitaCheck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api<{ report: { checks: BenitaCheck[] } }>("/api/admin/benita-health").then((body) => setChecks(body.report.checks)).catch((failure) => setError(failure instanceof Error ? failure.message : "Check unavailable.")); }, [api]);
  const colour = { ok: "#067647", warn: "#b54708", stale: "#b42318" } as const;
  const word = { ok: "Fresh", warn: "Check soon", stale: "Out of date" } as const;
  const bad = checks?.filter((item) => item.status !== "ok").length ?? 0;
  return (
    <section className={styles.panel} style={{ marginBottom: 16 }}>
      <h2>{checks === null && !error ? "Checking Benita's information…" : bad ? `Benita: ${bad} thing${bad === 1 ? "" : "s"} to look at` : "Benita: all information is fresh"}</h2>
      {error ? <p className={styles.error}>{error}</p> : null}
      {checks ? (
        <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Information</th><th>Status</th><th>Detail</th><th>Last updated</th></tr></thead>
          <tbody>{checks.map((item) => (
            <tr key={item.check}><td>{item.check}</td><td style={{ color: colour[item.status], fontWeight: 600 }}>{word[item.status]}</td><td>{item.detail}</td><td>{item.last ? new Date(item.last).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}</td></tr>
          ))}</tbody>
        </table></div>
      ) : null}
      <p className={styles.muted}>Benita runs this check every morning at 06:05 and keeps a copy for each day.</p>
    </section>
  );
}

interface WhatsAppKeyStatus {
  configured: boolean;
  valid?: boolean;
  expiresAt?: string | null;
  neverExpires?: boolean;
  daysLeft?: number | null;
  whatsappAccounts?: string[];
  canSend?: boolean;
  number?: string | null;
  numberName?: string | null;
}

/** The WhatsApp key, checked live with Meta: when it expires and whether it can still send. If this goes red, the bot goes quiet. */
function WhatsAppKey({ api }: { api: Api }) {
  const [status, setStatus] = useState<WhatsAppKeyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api<WhatsAppKeyStatus>("/api/admin/whatsapp-token").then(setStatus).catch((failure) => setError(failure instanceof Error ? failure.message : "Key status unavailable.")); }, [api]);

  const days = status?.daysLeft ?? null;
  const broken = Boolean(error) || (status !== null && (!status.configured || !status.valid || !status.canSend));
  const soon = !broken && days !== null && days <= 14;
  const expiry = status?.neverExpires ? "Never (permanent key)" : status?.expiresAt ? `${new Date(status.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })} · ${days} day${days === 1 ? "" : "s"} left` : "—";
  const color = broken ? "#b42318" : soon ? "#b54708" : "#067647";
  const headline = broken ? "WhatsApp bot cannot send. Replace the key now." : soon ? "WhatsApp key expires soon. Replace it this week." : "WhatsApp key is working.";

  return (
    <section className={styles.panel} style={{ borderLeft: `4px solid ${color}`, marginBottom: 16 }}>
      <h2 style={{ color }}>{status === null && !error ? "Checking WhatsApp key…" : headline}</h2>
      {error ? <p className={styles.error}>{error}</p> : null}
      {status ? (
        <>
          <Line label="Expires" value={expiry} />
          <Line label="Can send from" value={status.canSend ? `${status.number ?? ""}${status.numberName ? ` (${status.numberName})` : ""}` : "No: the key cannot use the live number"} />
          <Line label="WhatsApp accounts it covers" value={status.whatsappAccounts?.length ? status.whatsappAccounts.join(", ") : "—"} />
        </>
      ) : null}
      <p className={styles.muted}>To renew: developers.facebook.com/tools/explorer → app TrustHub Connect → Generate Access Token → Edit previous settings → all WhatsApp accounts. Paste it into Vercel → trusthub-connect → Environment Variables → WHATSAPP_ACCESS_TOKEN, then Redeploy.</p>
    </section>
  );
}

/** Everyone who has used Connect: who they are, when they came, what they did and who brought them. */
function People({ api }: { api: Api }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [showTests, setShowTests] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api<{ people: Person[] }>("/api/admin/people").then((body) => setPeople(body.people)).catch((failure) => setError(failure instanceof Error ? failure.message : "People unavailable.")); }, [api]);
  const shown = (people ?? []).filter((person) => showTests || !person.is_test);
  return (
    <>
      <header className={styles.head}><div><h1>People</h1><p className={styles.muted}>Everyone who has messaged TrustHub Connect, most recently active first.</p></div>
        <label className={styles.muted}><input type="checkbox" checked={showTests} onChange={(event) => setShowTests(event.target.checked)} /> Show test chats</label></header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <section className={styles.panel}>
        {shown.length ? (
          <div className={styles.tableWrap}><table className={styles.table}>
            <thead><tr><th>Name</th><th>WhatsApp</th><th>Joined</th><th>Last active</th><th>Searches</th><th>Reviews</th><th>Listings</th><th>Credits</th><th>Agent</th></tr></thead>
            <tbody>{shown.map((person) => (
              <tr key={person.id}><td>{person.display_name ?? <span className={styles.muted}>No name yet</span>}</td><td>{person.phone_number}</td><td>{when(person.joined_at)}</td><td>{when(person.last_active)}</td>
                <td>{person.searches}</td><td>{person.reviews}</td><td>{person.listings}</td><td>{person.credits}</td><td>{person.agent ?? "—"}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <p className={styles.muted}>{people ? "Nobody yet." : "Loading…"}</p>}
      </section>
    </>
  );
}

/** Agents: add one, give them their link and private page, and see who brings people in. */
function Agents({ api }: { api: Api }) {
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [made, setMade] = useState<{ code: string; link: string; dashboard: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setAgents((await api<{ agents: Agent[] }>("/api/admin/agents")).agents); } catch (failure) { setError(failure instanceof Error ? failure.message : "Agents unavailable."); setAgents([]); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  async function add() {
    setError(null);
    try { setMade(await api<{ code: string; link: string; dashboard: string }>("/api/admin/agents", { method: "POST", body: JSON.stringify({ name, phone }) })); setName(""); setPhone(""); void load(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The agent could not be added."); }
  }
  async function toggle(agent: Agent) {
    try { await api("/api/admin/agents", { method: "POST", body: JSON.stringify({ id: agent.id, active: !agent.active }) }); void load(); } catch { /* shown on reload */ }
  }
  async function copy(text: string, label: string) { try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied(null), 2000); } catch { setCopied(null); } }
  return (
    <>
      <header className={styles.head}><div><h1>Agents</h1><p className={styles.muted}>Each agent gets a link to share and a private page showing everyone who joined through them.</p></div></header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {copied ? <p className={styles.muted} role="status">{copied}</p> : null}
      <div className={styles.row}>
        <section className={styles.panel} style={{ flex: "2 1 560px" }}>
          <h2>Leaderboard</h2>
          {agents?.length ? (
            <div className={styles.tableWrap}><table className={styles.table}>
              <thead><tr><th>Agent</th><th>Joined</th><th>Active this week</th><th>Link taps</th><th>Searches</th><th>Reviews</th><th><span className={styles.srOnly}>Actions</span></th></tr></thead>
              <tbody>{agents.map((agent) => (
                <tr key={agent.id}><td>{agent.name}<div className={styles.small}>{agent.code}{agent.active ? "" : " · paused"}</div></td><td>{agent.joined}<div className={styles.small}>{agent.joinedWeek} this week</div></td><td>{agent.activeWeek}</td><td>{agent.clicks}</td><td>{agent.searches}</td><td>{agent.reviews}</td>
                  <td className={styles.rowActions}><button type="button" className={styles.linkBtn} onClick={() => void copy(agent.link, `${agent.name}'s link copied`)}>Copy link</button><button type="button" className={styles.linkBtn} onClick={() => void copy(agent.dashboard, `${agent.name}'s private page copied`)}>Copy their page</button><button type="button" className={styles.linkBtn} onClick={() => void toggle(agent)}>{agent.active ? "Pause" : "Activate"}</button></td></tr>
              ))}</tbody>
            </table></div>
          ) : <p className={styles.muted}>{agents ? "No agents yet. Add the first one." : "Loading…"}</p>}
        </section>
        <section className={styles.panel} style={{ flex: "1 1 320px" }}>
          <h2>Add an agent</h2>
          <label className={styles.field}>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} /></label>
          <label className={styles.field}>Phone (optional)<input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={20} /></label>
          <button type="button" className={styles.primary} onClick={() => void add()} disabled={name.trim().length < 2}>Add agent</button>
          {made ? <div className={styles.note}><p><b>Code {made.code}</b></p><p>Their link to share: {made.link}</p><p>Their private page (send only to them): {made.dashboard}</p></div> : null}
        </section>
      </div>
    </>
  );
}

function Kpi({ label, value, note, warn }: { label: string; value: number; note: string; warn?: boolean }) {
  return <div className={styles.kpi}><span className={styles.kpiLabel}>{label}</span><span className={warn ? styles.kpiWarn : styles.kpiValue}>{number(value)}</span><span className={styles.kpiNote}>{note}</span></div>;
}

function Line({ label, value }: { label: string; value: string | number }) {
  return <div className={styles.line}><span>{label}</span><b>{typeof value === "number" ? number(value) : value}</b></div>;
}

type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

function ToCheck({ api, onChanged, counts }: { api: Api; onChanged: () => void; counts: Metrics["toCheck"] | null }) {
  const [kind, setKind] = useState<QueueKind>("reviews");
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const queue = QUEUES.find((item) => item.key === kind)!;
  const load = useCallback(async () => {
    setItems(null);
    try { setItems((await api<{ items: QueueItem[] }>(`/api/admin/queue?kind=${kind}`)).items); setError(null); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The list could not be loaded."); setItems([]); }
  }, [api, kind]);
  useEffect(() => { void load(); }, [load]);

  async function decide(id: string, decision: "approve" | "reject") {
    try {
      await api("/api/admin/queue", { method: "POST", body: JSON.stringify({ kind, id, decision }) });
      // A published review stays listed as live; anything else that was decided leaves the list.
      setItems((current) => current?.flatMap((item) => item.id !== id ? [item] : kind === "reviews" && decision === "approve" ? [{ ...item, status: "published" }] : []) ?? null);
      onChanged();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "That change could not be saved."); }
  }

  async function approveEverything() {
    setConfirmAll(false);
    setNote("Approving…");
    try {
      const result = await api<{ approved: number }>("/api/admin/queue", { method: "POST", body: JSON.stringify({ kind, all: true }) });
      setNote(`${result.approved.toLocaleString()} approved.`);
      onChanged();
      await load();
    } catch (failure) { setNote(null); setError(failure instanceof Error ? failure.message : "Those changes could not be saved."); }
  }

  const badge: Record<QueueKind, number> = { reviews: counts?.reviews ?? 0, listings: counts?.listings ?? 0, businesses: counts?.businesses ?? 0, scams: counts?.scamReports ?? 0 };
  return (
    <>
      <header className={styles.head}><div><h1>To check</h1><p className={styles.muted}>New contributions wait here until someone checks them. Nothing here is shown as verified until you approve it.</p></div></header>
      <div className={styles.pills} role="tablist">
        {QUEUES.map((item) => <button key={item.key} type="button" role="tab" aria-selected={kind === item.key} className={kind === item.key ? styles.pillOn : styles.pill} onClick={() => { setKind(item.key); setConfirmAll(false); setNote(null); }}>{item.label}{badge[item.key] ? ` · ${badge[item.key].toLocaleString()}` : ""}</button>)}
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {note ? <p className={styles.info} role="status">{note}</p> : null}
      {kind !== "scams" && badge[kind] > 0 ? (
        <div className={styles.actionsRow}>
          {confirmAll ? (
            <>
              <span className={styles.muted}>{kind === "listings" ? `Approve all ${badge[kind].toLocaleString()}? Listings from websites will still say Found online.` : `Approve all ${badge[kind].toLocaleString()}?`}</span>
              <button type="button" className={styles.primarySmall} onClick={() => void approveEverything()}>Yes, approve all</button>
              <button type="button" className={styles.secondary} onClick={() => setConfirmAll(false)}>Cancel</button>
            </>
          ) : <button type="button" className={styles.primarySmall} onClick={() => setConfirmAll(true)}>Approve all ({badge[kind].toLocaleString()})</button>}
        </div>
      ) : null}
      <section className={styles.panel}>
        {items === null ? <p className={styles.muted}>Loading…</p> : items.length === 0 ? <p className={styles.empty}>{queue.empty}</p> : items.map((item) => (
          <div key={item.id} className={styles.item}>
            <div className={styles.itemText}>
              <b>{item.title}</b>
              <span>{item.detail}</span>
              <span className={styles.tags}>{[...item.tags, item.status === "published" ? "Live" : "", new Date(item.createdAt).toLocaleString()].filter(Boolean).map((tag) => <span key={tag} className={styles.tag}>{tag}</span>)}</span>
            </div>
            <div className={styles.itemActions}>
              {item.status !== "published" ? <button type="button" className={styles.primarySmall} onClick={() => void decide(item.id, "approve")}>{queue.approve}</button> : null}
              <button type="button" className={styles.secondary} onClick={() => void decide(item.id, "reject")}>{queue.reject}</button>
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

function Cards({ api }: { api: Api }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<BusinessOption[]>([]);
  const [chosen, setChosen] = useState<BusinessOption | null>(null);
  const [created, setCreated] = useState<{ code: string; links: Card["links"] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setCards((await api<{ cards: Card[] }>("/api/admin/cards")).cards); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The cards could not be loaded."); setCards([]); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (chosen || query.trim().length < 2) { setOptions([]); return; }
    const timer = setTimeout(async () => {
      try { setOptions((await api<{ businesses: BusinessOption[] }>(`/api/admin/businesses?q=${encodeURIComponent(query)}`)).businesses); } catch { setOptions([]); }
    }, 250);
    return () => clearTimeout(timer);
  }, [query, chosen, api]);

  async function create() {
    if (!chosen) return;
    setError(null);
    try {
      const result = await api<{ card: { code: string; links: Card["links"] } }>("/api/admin/cards", { method: "POST", body: JSON.stringify({ businessId: chosen.id }) });
      setCreated(result.card);
      setChosen(null);
      setQuery("");
      void load();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The card could not be created."); }
  }

  async function setStatus(card: Card, status: Card["status"]) {
    try { await api("/api/admin/cards", { method: "PATCH", body: JSON.stringify({ id: card.id, status }) }); void load(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The card could not be updated."); }
  }

  /** Programs a blank NFC card with this card's link: tap "Write to card", then hold the card to the back of the phone (Chrome on Android). */
  async function writeNfc(url: string, code: string) {
    const Reader = (window as unknown as { NDEFReader?: new () => { write(message: { records: { recordType: string; data: string }[] }): Promise<void> } }).NDEFReader;
    if (!Reader) { setError("This phone can't write cards from a web page (iPhones never can). Tap \"Copy WhatsApp link\" instead and paste it into the NFC Tools app: Write → Add a record → URL → Write."); return; }
    try {
      setError(null); setCopied(`Hold card ${code} to the back of your phone now…`);
      await new Reader().write({ records: [{ recordType: "url", data: url }] });
      setCopied(`Card ${code} is programmed ✓ Tap it with any phone to test.`);
    } catch (failure) { setCopied(null); setError(failure instanceof Error ? `The card wasn't written: ${failure.message}` : "The card wasn't written. Try again."); }
  }

  /** Saves the branded QR picture for a card as a PNG, ready to send to the business on WhatsApp or to print. */
  async function downloadQrImage(card: Card) {
    const link = card.links.whatsapp ?? card.links.qr;
    const name = card.businessName ?? "Our business";
    try {
      setError(null);
      const svg = qrCardSvg({ link, businessName: name, code: card.code, caption: card.links.whatsapp ? "Scan to review us on WhatsApp" : "Scan to review us" });
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("The picture could not be drawn."));
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      });
      const scale = 2; // 2000 × 2600 px: sharp on phones and in print
      const canvas = document.createElement("canvas");
      canvas.width = QR_CARD_WIDTH * scale;
      canvas.height = QR_CARD_HEIGHT * scale;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser can't make pictures.");
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("The picture could not be saved.");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = qrCardFileName(name, card.code);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setCopied(`QR picture for ${card.code} saved. Send it to the business.`);
      setTimeout(() => setCopied(null), 3000);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The QR picture could not be made."); }
  }

  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied(null), 2000); } catch { setCopied(null); }
  }

  const totals = useMemo(() => (cards ?? []).reduce((sum, card) => ({ taps: sum.taps + card.taps, reviews: sum.reviews + card.reviews }), { taps: 0, reviews: 0 }), [cards]);

  return (
    <>
      <header className={styles.head}><div><h1>Review cards</h1><p className={styles.muted}>Two cards per business, so create two codes. WhatsApp card: tap &ldquo;Copy WhatsApp link&rdquo;. It opens WhatsApp straight away, so it works on WhatsApp bundles with no data. App card: use another code and tap &ldquo;Copy app link&rdquo;. It opens the browser and goes straight to the business&apos;s review page in the app. To program either one, paste the link into NFC Tools (Write &rarr; Add a record &rarr; URL), then hold the card to your phone.</p></div></header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {copied && copied.length > 6 ? <p className={styles.muted} role="status">{copied}</p> : null}
      <div className={styles.row}>
        <section className={styles.panel} style={{ flex: "2 1 560px" }}>
          <h2>All cards</h2>
          <p className={styles.muted}>{cards?.length ? `${totals.taps} taps and ${totals.reviews} reviews across ${cards.length} cards. Show each business what its card brings in.` : "No cards yet. Create the first one on the right."}</p>
          {cards?.length ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>Card</th><th>Business</th><th>Status</th><th>Taps</th><th>Reviews</th><th>New users</th><th><span className={styles.srOnly}>Actions</span></th></tr></thead>
                <tbody>
                  {cards.map((card) => (
                    <tr key={card.id}>
                      <td className={styles.codeCell}>{card.code}</td>
                      <td>{card.businessName ?? "Not assigned"}{card.businessPlace ? <div className={styles.small}>{card.businessPlace}</div> : null}</td>
                      <td><span className={card.status === "active" ? styles.statusOn : styles.statusOff}>{card.status === "active" ? "Active" : card.status === "paused" ? "Paused" : "Unassigned"}</span></td>
                      <td>{card.taps}</td><td>{card.reviews}</td><td>{card.newUsers}</td>
                      <td className={styles.rowActions}>
                        <button type="button" className={styles.linkBtn} onClick={() => void downloadQrImage(card)}><b>Generate QR code</b></button>
                        {card.links.whatsapp ? <button type="button" className={styles.linkBtn} onClick={() => void copy(card.links.whatsapp!, `WhatsApp link for ${card.code} copied. Paste it into NFC Tools.`)}>Copy WhatsApp link</button> : null}
                        <button type="button" className={styles.linkBtn} onClick={() => void copy(card.links.app, `App link for ${card.code} copied. Paste it into NFC Tools.`)}>Copy app link</button>
                        {card.links.whatsapp ? <a className={styles.linkBtn} href={`/cards/${card.code}/print`} target="_blank" rel="noreferrer">Print WhatsApp card</a> : null}
                        <a className={styles.linkBtn} href={`/cards/${card.code}/print?type=app`} target="_blank" rel="noreferrer">Print app card</a>
                        {card.links.whatsapp ? <button type="button" className={styles.linkBtn} onClick={() => void writeNfc(card.links.whatsapp!, card.code)}>Write WhatsApp card</button> : null}
                        <button type="button" className={styles.linkBtn} onClick={() => void writeNfc(card.links.app, card.code)}>Write app card</button>
                        {card.status === "active" ? <button type="button" className={styles.linkBtn} onClick={() => void setStatus(card, "paused")}>Pause</button> : card.status === "paused" ? <button type="button" className={styles.linkBtn} onClick={() => void setStatus(card, "active")}>Activate</button> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
        <section className={styles.panel} style={{ flex: "1 1 320px" }}>
          <h2>New card</h2>
          <p className={styles.muted}>About a minute per business</p>
          <h3 className={styles.step}><span>1</span>Pick the business</h3>
          <label className={styles.field}>Search the directory
            <input value={chosen ? chosen.name : query} onChange={(event) => { setChosen(null); setQuery(event.target.value); }} placeholder="Business name" />
          </label>
          {options.length ? (
            <ul className={styles.options}>
              {options.map((option) => <li key={option.id}><button type="button" onClick={() => { setChosen(option); setOptions([]); }}><b>{option.name}</b><span>{option.place}</span></button></li>)}
            </ul>
          ) : null}
          <button type="button" className={styles.primary} disabled={!chosen} onClick={() => void create()}>Create card</button>
          {created ? (
            <>
              <h3 className={styles.step}><span>2</span>Card {created.code} is ready</h3>
              <div className={styles.qrRow}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/cards/${created.code}/qr`} alt={`QR code for card ${created.code}`} width={112} height={112} />
                <div className={styles.qrLinks}>
                  {created.links.whatsapp ? (
                    <>
                      <span className={styles.small}>Link for the NFC chip (opens WhatsApp, works without data)</span>
                      <b className={styles.breakAll}>{created.links.whatsapp}</b>
                      <button type="button" className={styles.secondary} onClick={() => void copy(created.links.whatsapp!, "wa")}>{copied === "wa" ? "Copied" : "Copy WhatsApp link"}</button>
                    </>
                  ) : null}
                  <span className={styles.small}>App card link (opens the browser, then the review page in the app)</span>
                  <b className={styles.breakAll}>{created.links.app}</b>
                  <button type="button" className={styles.secondary} onClick={() => void copy(created.links.app, "app")}>{copied === "app" ? "Copied" : "Copy app link"}</button>
                </div>
              </div>
              <h3 className={styles.step}><span>3</span>Make the card</h3>
              <div className={styles.actionsRow}>
                <a className={styles.primarySmall} href={`/api/cards/${created.code}/qr?download=1`}>Download QR</a>
                <a className={styles.secondary} href={`/cards/${created.code}/print`} target="_blank" rel="noreferrer">Print WhatsApp card</a>
                <a className={styles.secondary} href={`/cards/${created.code}/print?type=app`} target="_blank" rel="noreferrer">Print app card</a>
              </div>
              <p className={styles.note}>To write the chip: open a free NFC app (such as NFC Tools), choose Write, add a URL record with the WhatsApp or app link above, tap the card, then lock it. If a business closes, pause the card here; there's no need to reprint.</p>
            </>
          ) : null}
        </section>
      </div>
    </>
  );
}

function HealthView({ api, range }: { api: Api; range: RangeKey }) {
  const [data, setData] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Health>(`/api/admin/dashboard?range=${range}`).then(setData).catch((failure) => setError(failure instanceof Error ? failure.message : "Health could not be loaded."));
  }, [api, range]);
  const health = data?.health;
  return (
    <>
      <header className={styles.head}><div><h1>System health</h1><p className={styles.muted}>Is WhatsApp delivery working? Covers the period chosen on the overview.</p></div></header>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {!health ? <p className={styles.muted}>Loading…</p> : (
        <div className={styles.row}>
          <section className={styles.panel} style={{ flex: "1 1 300px" }}>
            <h2>WhatsApp delivery</h2>
            <Line label="Replies sent" value={health.outbound?.repliesSent ?? 0} />
            <Line label="Send failures" value={health.outbound?.failuresRecorded ?? 0} />
            <Line label="Replies WhatsApp didn't confirm" value={health.outbound?.repliesWithoutProviderAcceptance ?? 0} />
            <Line label="Last confirmed reply" value={health.lastSuccessfulReplyAt ? new Date(health.lastSuccessfulReplyAt).toLocaleString() : "None yet"} />
          </section>
          <section className={styles.panel} style={{ flex: "1 1 300px" }}>
            <h2>Incoming messages</h2>
            <Line label="Processing failures" value={health.webhook?.processingFailed ?? 0} />
            <Line label="Unreadable messages skipped" value={health.webhook?.skippedUnreadableMessages ?? 0} />
            <Line label="Duplicate deliveries ignored" value={health.webhook?.duplicateDeliveriesIgnored ?? 0} />
          </section>
          <section className={styles.panel} style={{ flex: "1 1 300px" }}>
            <h2>Identity</h2>
            <Line label="WhatsApp users without a TrustHub profile" value={health.identity?.unlinkedIdentities ?? 0} />
            <Line label="Conversations without a WhatsApp user" value={health.identity?.conversationsWithoutIdentity ?? 0} />
          </section>
        </div>
      )}
    </>
  );
}
