-- TrustHub Connect: the helpers network.
--
-- People who can do a job register as helpers ("I'm a plumber in Avondale").
-- Someone who needs a job done posts a need ("I need a plumber in Avondale").
-- Matching helpers get an alert, answer "I can help", the requester chooses one,
-- and the bot follows up for a rating. Additive only: no existing table changes.
-- Server-only, like every other Connect table: RLS on, no client policies.

create table if not exists public.connect_helpers (
  id uuid primary key default gen_random_uuid(),
  whatsapp_identity_id bigint not null references public.whatsapp_identities(id) on delete cascade,
  display_name text,
  service_id text not null check (char_length(service_id) between 1 and 60),
  service_label text not null check (char_length(service_label) between 1 and 80),
  city text not null check (char_length(city) between 1 and 80),
  areas text[] not null default '{}',
  intro text check (intro is null or char_length(intro) <= 300),
  status text not null default 'active' check (status in ('active', 'paused', 'removed')),
  verified boolean not null default false,
  jobs_done integer not null default 0 check (jobs_done >= 0),
  rating_sum integer not null default 0 check (rating_sum >= 0),
  rating_count integer not null default 0 check (rating_count >= 0),
  alerts_received integer not null default 0 check (alerts_received >= 0),
  alerts_answered integer not null default 0 check (alerts_answered >= 0),
  last_alerted_at timestamptz,
  source_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (whatsapp_identity_id, service_id)
);
comment on table public.connect_helpers is 'TrustHub Connect: people registered to receive job alerts for a service in a town. Server-only.';
create index if not exists connect_helpers_match_idx on public.connect_helpers (service_id, lower(city)) where status = 'active';

create table if not exists public.connect_needs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^N[0-9]{5}$'),
  requester_identity_id bigint not null references public.whatsapp_identities(id) on delete cascade,
  service_id text not null check (char_length(service_id) between 1 and 60),
  service_label text not null check (char_length(service_label) between 1 and 80),
  city text not null check (char_length(city) between 1 and 80),
  area text check (area is null or char_length(area) <= 80),
  detail text check (detail is null or char_length(detail) <= 500),
  urgency text not null default 'flexible' check (urgency in ('now', 'today', 'week', 'flexible')),
  status text not null default 'open' check (status in ('open', 'matched', 'closed', 'expired', 'cancelled')),
  source_message_id text unique,
  alerted_count integer not null default 0 check (alerted_count >= 0),
  chosen_helper_id uuid references public.connect_helpers(id) on delete set null,
  chosen_at timestamptz,
  followup_due_at timestamptz,
  followup_sent_at timestamptz,
  outcome text check (outcome is null or outcome in ('done', 'not_done', 'no_show')),
  rating smallint check (rating is null or rating between 1 and 5),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
comment on table public.connect_needs is 'TrustHub Connect: a job someone needs done, sent to matching helpers. Server-only; the requester number is only shared with the helper they choose.';
create index if not exists connect_needs_open_idx on public.connect_needs (service_id, lower(city)) where status = 'open';
create index if not exists connect_needs_followup_idx on public.connect_needs (followup_due_at) where status = 'matched' and followup_sent_at is null;
create index if not exists connect_needs_requester_idx on public.connect_needs (requester_identity_id, created_at desc);

create table if not exists public.connect_need_alerts (
  id uuid primary key default gen_random_uuid(),
  need_id uuid not null references public.connect_needs(id) on delete cascade,
  helper_id uuid not null references public.connect_helpers(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent', 'failed', 'accepted', 'declined', 'chosen', 'expired')),
  channel text check (channel is null or channel in ('interactive', 'template')),
  provider_message_id text,
  sent_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (need_id, helper_id)
);
comment on table public.connect_need_alerts is 'TrustHub Connect: one row per helper alerted about a need, and how they answered. Server-only.';
create index if not exists connect_need_alerts_helper_idx on public.connect_need_alerts (helper_id, sent_at desc);

alter table public.connect_helpers enable row level security;
alter table public.connect_needs enable row level security;
alter table public.connect_need_alerts enable row level security;
revoke all on public.connect_helpers, public.connect_needs, public.connect_need_alerts from anon, authenticated;
