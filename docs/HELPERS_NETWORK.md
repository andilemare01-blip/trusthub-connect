# Helpers network

Needs reach the people who can help. Someone sends "I need a plumber in Avondale
today", the best-matched plumbers who joined as helpers get a job alert, the
requester gets up to three offers with ratings, chooses one, and the two numbers
are exchanged. Later the bot asks how it went, and the rating moves the helper
up or down the list.

## The loop

1. **Join as a helper.** Menu row 2 (*I can help*), or plain words: "I'm a
   plumber in Avondale and Borrowdale, Harare". The bot asks only for what is
   missing (service, town, the name customers see), then confirms. Stored in
   `connect_helpers`, one row per person and service.
2. **Ask for help.** Menu row 1 (*I need someone*), or plain words when helpers
   are ready: "I need a plumber in Harare". A plain search with no helpers in
   that town stays an ordinary directory search, as before. Stored in
   `connect_needs` with a short code (`N12345`).
3. **Alerts.** Up to 6 helpers, ranked by: works in the requested area, rating,
   how often they answer alerts, jobs done, verified, not alerted in the last
   two hours. A helper gets at most 8 alerts a day. One row per alert in
   `connect_need_alerts`.
4. **Offers.** A helper taps *I can help*. The requester gets the offer with
   the helper's name, rating, jobs done and areas, but not their number. At
   most 3 offers per request.
5. **Choosing.** The requester taps *Choose*. Only now does each side get the
   other's WhatsApp link. Other helpers who offered are told politely.
6. **Follow-up.** 6 hours later (urgent requests) or 48 hours later, the
   requester is asked: *Job done / Not yet / Didn't come*. A rating of 1-5
   updates the helper and gives the requester 5 credits. A no-show can be sent
   to other helpers in one tap.
7. **Sharing.** Every request comes with a ready-to-forward line for WhatsApp
   groups: "Anyone in Avondale who does plumbing work? … Tap to help:
   wa.me/…?text=HELP N12345". Someone who taps it can join as a helper in a
   minute and their offer goes straight to the requester.

Commands: `STOP JOBS`, `START JOBS`, `MY JOBS`, `I CAN HELP`, `I NEED SOMEONE`,
`HELP N12345`.

## Privacy and honesty

- A job alert never shows who asked.
- Numbers are exchanged only after the requester chooses a helper.
- "Verified" is shown only when `connect_helpers.verified` is true, which only
  staff can set.
- When a town has no helpers yet, the bot says so and keeps the request open
  for the first ones who join, with a one-tap directory search.

## WhatsApp templates (needed for people outside the 24-hour window)

WhatsApp only allows normal messages within 24 hours of the person's last
message. To alert a helper who hasn't written recently, create these two
**Utility** templates in Meta Business Manager, then set the environment
variables on Vercel. Without them, alerts still reach anyone who messaged in the
last 24 hours; the rest are recorded as `failed`, never sent and rejected.

**1. Job alert** → `WHATSAPP_TEMPLATE_JOB_ALERT=<template name>`

> New {{1}} job near you in {{2}}: "{{3}}". Needed: {{4}}. Can you help? If they choose you, we'll share their number.

Quick-reply buttons, in this order: `I can help`, `Not now`.
Sample values: plumber / Avondale, Harare / Geyser is leaking / today.

**2. Update** → `WHATSAPP_TEMPLATE_UPDATE=<template name>`

> TrustHub Connect update: {{1}} Tap below to see it.

Quick-reply button: `Show me`. Tapping it opens the full message with buttons.
Sample value: "Tafadzwa can help with your plumber request N12345."

Optional: `WHATSAPP_TEMPLATE_LANGUAGE` (default `en`, must match the template's
language code).

## Scheduler

`/api/cron/helpers` sends due follow-ups and closes expired requests. It uses
the same `x-benita-secret` header as the review reminders. Schedule it in the
database after this code is deployed (see
`supabase/migrations/20261209120100_connect_helpers_cron.sql`). It only calls
the app when something is due.

## Files

- `lib/helpers/parse.ts`: understanding needs, offers, urgency, places
- `lib/helpers/network.ts`: the whole loop and every message
- `lib/helpers/store.ts`, `supabase-store.ts`: storage
- `lib/helpers/whatsapp-notifier.ts`: free-form vs template delivery
- `lib/helpers/server.ts`: live wiring
- `tests/helpers-network.test.ts`: the loop end to end
