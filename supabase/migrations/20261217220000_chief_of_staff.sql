-- The chief of staff: every department reports its numbers, Benita reads them all and writes the founder a briefing.
-- Read only by the server (service role) and the founder's admin page; nothing here is exposed to customers.

create table if not exists public.connect_chief_briefings (
  id bigint generated always as identity primary key,
  day date not null,
  text text not null,
  report jsonb not null,
  quality jsonb,
  sent_to text[] not null default '{}',
  status text not null default 'drafted' check (status in ('drafted', 'sent', 'waiting', 'failed')),
  created_at timestamptz not null default now()
);
create index if not exists connect_chief_briefings_day on public.connect_chief_briefings (day desc, created_at desc);
alter table public.connect_chief_briefings enable row level security;
revoke all on public.connect_chief_briefings from anon, authenticated;

-- One call, every department's numbers. Test numbers (+2637000...) and test searches are left out.
create or replace function public.team_report() returns jsonb
language sql stable security definer set search_path = public as $$
  with real as (select id, created_at from whatsapp_identities where phone_number not like '+2637000%'),
  search as (select * from connect_search_log where journey <> 'test'),
  day_start as (select date_trunc('day', now() at time zone 'Africa/Harare') at time zone 'Africa/Harare' as t)
  select jsonb_build_object(
    'generatedAt', now(),
    'people', jsonb_build_object(
      'total', (select count(*) from real),
      'newToday', (select count(*) from real, day_start where real.created_at > day_start.t),
      'new7d', (select count(*) from real where created_at > now() - interval '7 days'),
      'activeNow', (select count(distinct c.whatsapp_identity_id) from conversations c join real r on r.id = c.whatsapp_identity_id where c.last_message_at > now() - interval '15 minutes'),
      'active24h', (select count(distinct c.whatsapp_identity_id) from conversations c join real r on r.id = c.whatsapp_identity_id where c.last_message_at > now() - interval '24 hours'),
      'active7d', (select count(distinct c.whatsapp_identity_id) from conversations c join real r on r.id = c.whatsapp_identity_id where c.last_message_at > now() - interval '7 days'),
      'messages24h', (select count(*) from conversation_messages where direction = 'inbound' and created_at > now() - interval '24 hours'),
      'messages7d', (select count(*) from conversation_messages where direction = 'inbound' and created_at > now() - interval '7 days')
    ),
    'frontDesk', jsonb_build_object(
      'unclear7d', (select count(*) from search where journey = 'unclear' and created_at > now() - interval '7 days'),
      'asked7d', (select count(*) from search where journey = 'ask' and created_at > now() - interval '7 days'),
      'aiCalls24h', (select count(*) from connect_runtime_events where name = 'request_understood' and attributes->>'kind' = 'ai_call' and occurred_at > now() - interval '24 hours'),
      'aiFailures24h', (select count(*) from connect_runtime_events where name = 'ai_call_failed' and occurred_at > now() - interval '24 hours'),
      'aiModel', (select attributes->>'model' from connect_runtime_events where name = 'request_understood' and attributes->>'kind' = 'ai_call' order by occurred_at desc limit 1),
      'topUnclear', coalesce((select jsonb_agg(q) from (select left(query_text, 80) q from search where journey = 'unclear' and query_text is not null order by created_at desc limit 5) x), '[]')
    ),
    'directory', jsonb_build_object(
      'businesses', (select count(*) from businesses),
      'waitingCheck', (select count(*) from trusthub_connect_businesses where status = 'pending'),
      'searches24h', (select count(*) from search where journey = 'find' and created_at > now() - interval '24 hours'),
      'searches7d', (select count(*) from search where journey = 'find' and created_at > now() - interval '7 days'),
      'foundRate7d', (select round(100.0 * count(*) filter (where result_count > 0) / nullif(count(*), 0)) from search where journey = 'find' and created_at > now() - interval '7 days'),
      'notFound7d', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'total', total)) from (select coalesce(category, 'something') || coalesce(' in ' || city, '') as label, count(*) total from search where result_count = 0 and journey = 'find' and created_at > now() - interval '7 days' group by 1 order by 2 desc limit 5) x), '[]'),
      'claimedByOwners', (select count(distinct business_id) from business_owners)
    ),
    'reviews', jsonb_build_object(
      'total', (select count(*) from trusthub_connect_reviews where status <> 'rejected'),
      'new7d', (select count(*) from trusthub_connect_reviews where created_at > now() - interval '7 days'),
      'waitingCheck', (select count(*) from trusthub_connect_reviews where status = 'pending'),
      'verified', (select count(*) from trusthub_connect_reviews where verified_visit),
      'cardsActive', (select count(*) from connect_review_cards where status = 'active'),
      'cardTaps7d', (select count(*) from connect_card_taps where tapped_at > now() - interval '7 days')
    ),
    'safety', jsonb_build_object(
      'reports7d', (select count(*) from connect_scam_reports where created_at > now() - interval '7 days'),
      'open', (select count(*) from connect_scam_reports where status in ('open', 'pending', 'new')),
      'numbersReported', (select count(distinct reported_phone) from connect_scam_reports)
    ),
    'matchmaker', jsonb_build_object(
      'helpers', (select count(*) from connect_helpers where status = 'active'),
      'helpersNew7d', (select count(*) from connect_helpers where created_at > now() - interval '7 days'),
      'needs7d', (select count(*) from connect_needs where created_at > now() - interval '7 days'),
      'matched7d', (select count(*) from connect_needs where chosen_helper_id is not null and created_at > now() - interval '7 days'),
      'alerts7d', (select count(*) from connect_need_alerts where sent_at > now() - interval '7 days'),
      'answered7d', (select count(*) from connect_need_alerts where responded_at > now() - interval '7 days'),
      'unmatchedServices', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'total', total)) from (select service_label || coalesce(' in ' || city, '') label, count(*) total from connect_needs where chosen_helper_id is null and created_at > now() - interval '30 days' group by 1 order by 2 desc limit 5) x), '[]')
    ),
    'market', jsonb_build_object(
      'vehicles', (select count(*) from trusthub_connect_listings where category = 'Vehicles' and status <> 'rejected'),
      'property', (select count(*) from trusthub_connect_listings where category = 'Property' and status <> 'rejected'),
      'jobs', (select count(*) from trusthub_connect_listings where category = 'Jobs' and status <> 'rejected'),
      'byPeople7d', (select count(*) from trusthub_connect_listings where source_key is null and created_at > now() - interval '7 days'),
      'houseSearches7d', (select count(*) from search where journey = 'houses' and created_at > now() - interval '7 days')
    ),
    'analyst', jsonb_build_object(
      'topSearches7d', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'total', total)) from (select coalesce(category, query_text, 'search') label, count(*) total from search where created_at > now() - interval '7 days' group by 1 order by 2 desc limit 5) x), '[]'),
      'topCities7d', coalesce((select jsonb_agg(jsonb_build_object('label', city, 'total', total)) from (select city, count(*) total from search where city is not null and created_at > now() - interval '7 days' group by 1 order by 2 desc limit 5) x), '[]')
    ),
    'money', jsonb_build_object(
      'paymentsConfirmed', (select count(*) from biz_payments where status = 'confirmed'),
      'paymentsWaiting', (select count(*) from biz_payments where status in ('pending', 'submitted')),
      'agents', (select count(*) from connect_agents where active),
      'referred', (select count(*) from connect_referrals),
      'ownerClaimsWaiting', (select count(*) from business_claims where status in ('pending','contacted','call_again'))
    ),
    'quality', (select jsonb_build_object('at', occurred_at, 'result', attributes) from connect_runtime_events where name = 'quality_check' order by occurred_at desc limit 1),
    'lastBriefing', (select jsonb_build_object('at', created_at, 'status', status) from connect_chief_briefings order by created_at desc limit 1)
  );
$$;
revoke all on function public.team_report() from public, anon, authenticated;
grant execute on function public.team_report() to service_role;

-- The nightly test result lives with the briefing it was written for.
create or replace function public.team_quality_latest() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('at', created_at, 'result', quality) from connect_chief_briefings where quality is not null order by created_at desc limit 1;
$$;
revoke all on function public.team_quality_latest() from public, anon, authenticated;
grant execute on function public.team_quality_latest() to service_role;

-- When a founder last wrote to TrustHub: WhatsApp only allows a free-form message within 24 hours of that.
create or replace function public.founder_last_inbound(p_phone text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select max(m.created_at) from conversation_messages m
  join conversations c on c.id = m.conversation_id
  join whatsapp_identities w on w.id = c.whatsapp_identity_id
  where m.direction = 'inbound' and regexp_replace(w.phone_number, '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g');
$$;
revoke all on function public.founder_last_inbound(text) from public, anon, authenticated;
grant execute on function public.founder_last_inbound(text) to service_role;
