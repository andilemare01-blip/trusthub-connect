-- Benita's daily accuracy check (benita_freshness), its snapshot table, and expiry of approved web listings.
-- Applied to the live project on 16 Dec 2026 as migrations benita_daily_accuracy_check,
-- benita_daily_accuracy_check_news_column and benita_expire_approved_web_listings; see those for the full function bodies.
-- Schedules (pg_cron): benita-freshness 04:05 UTC daily; benita-gaps-afternoon 13:23 UTC; benita-gap-followups 05:45 and 15:45 UTC
-- (calls /api/cron/gap-followups only when an unanswered search from the last 46 hours is waiting).
create table if not exists public.benita_freshness_log (
  day date primary key,
  report jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.benita_freshness_log enable row level security;
