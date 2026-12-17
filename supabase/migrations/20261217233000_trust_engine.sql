-- The trust engine: every review, from the app and from WhatsApp, is read for the ten Trust DNA qualities and for scam
-- warning signs, then weighed into one trust score per business. Customers see the result (a rating, what a business
-- is known for, a warning when there is one); the score and the suggestions are for the founder's command centre,
-- where Emily (reviews) and Daniel (Trust & Safety) propose "verified" or "warning" and a person decides.

-- 1. Reading one review. Plain keyword reading, English and common Shona, so it is fast, free and explainable.
create or replace function public.review_signals(p_text text, p_rating numeric) returns jsonb
language sql immutable set search_path = public as $$
  with t as (select ' ' || lower(coalesce(p_text, '')) || ' ' as s),
  q(quality, pattern) as (values
    ('customer_service', '(customer service|service was|served us|attended to|helpful|assisted|vanobatsira|kubatsira)'),
    ('speed',            '(quick|fast|on time|same day|prompt|no delay|delay|slow|late|took (too )?long|waited|kunonoka|nokukurumidza|nekukurumidza)'),
    ('reliability',      '(reliable|dependable|kept (his|her|their) word|consistent|always (there|available)|unreliable|never came|no show|didn.t (come|show)|let (me|us) down)'),
    ('honesty',          '(honest|trustworthy|transparent|fair price|dishonest|lied|liar|cheat|overcharg|hidden (fee|charge)|scam|fraud|vakatendeseka|nhema)'),
    ('quality',          '(quality|well done|excellent work|good job|fixed (it|my|the)|properly|neat|poor work|badly done|broke again|shoddy|substandard)'),
    ('value',            '(value|cheap|affordable|reasonable|good price|worth (it|the)|expensive|overpriced|rip ?off|mutengo)'),
    ('friendliness',     '(friendly|kind|polite|warm|welcoming|respectful|rude|arrogant|shouted|unfriendly|vane hunhu|hunhu)'),
    ('professionalism',  '(professional|organised|organized|knows (his|her|their) (job|stuff)|expert|skilled|unprofessional|amateur)'),
    ('cleanliness',      '(clean|hygien|tidy|neat place|dirty|filthy|smell|unhygienic|tsvina)'),
    ('availability',     '(available|answer(ed|s|ing)? (the |my |our )?(phone|calls?)|picks? up|picked up|always open|respond|replied|unreachable|never answer|not answering|closed when|haaabate|haanyatsobata)')
  ),
  neg as (select '(not|never|no|didn.t|did not|wasn.t|was not|poor|bad|terrible|worst|awful|rude|slow|late|dirty|expensive|overpriced|unreliable|dishonest|unprofessional|unfriendly|unhygienic|unreachable|shoddy|delay|cheat|lied|scam|fraud|zvakaipa|hazvina)' as p),
  found as (
    select q.quality, (t.s ~ q.pattern) as hit,
      -- A quality is a complaint when the review is low, or the words around it are negative.
      (coalesce(p_rating, 3) <= 2 or (coalesce(p_rating, 3) <= 3 and t.s ~ (select p from neg))) as bad
    from q, t
  ),
  scam as (
    select array_remove(array[
      case when s ~ '(deposit|paid (upfront|in advance|first)|advance payment|took (my|our) money)' and s ~ '(never|didn.t|did not|no show|disappear|ran away|stopped answering|blocked|refund)' then 'took a deposit and did not deliver' end,
      case when s ~ '(scam|scammer|fraud|conman|con man|fake|tsotsi|mbavha|kubira|stole|stolen)' then 'called a scam or fraud' end,
      case when s ~ '(blocked (me|us)|stopped answering|switched off (his|her|their) phone|disappeared|vanished|ran away)' then 'disappeared or blocked the customer' end,
      case when s ~ '(no refund|won.t refund|refused to refund|never refunded|still waiting for (my|our) (money|refund))' then 'refused a refund' end,
      case when s ~ '(counterfeit|fake (parts|goods|product)|not original|second ?hand sold as new)' then 'sold fake goods' end
    ], null) as flags from t
  )
  select jsonb_build_object(
    'good', coalesce((select jsonb_agg(quality) from found where hit and not bad), '[]'),
    'bad', coalesce((select jsonb_agg(quality) from found where hit and bad), '[]'),
    'scam', to_jsonb((select flags from scam))
  );
$$;

-- 2. One list of every review, whichever app it came from. WhatsApp reviews that already copied into the app are
--    read from the app's table only, so nothing is counted twice.
create or replace view public.trust_all_reviews as
  select r.id::text review_id, r.business_id_uuid business_id, r.rating::numeric rating, r.comment review_text,
    coalesce(r.verified_visit, false) verified_visit, r.user_id reviewer, r.created_at,
    (select count(*) filter (where lower(h.value) in ('helpful', 'yes', 'up', '1', 'true')) - count(*) filter (where lower(h.value) in ('not_helpful', 'unhelpful', 'no', 'down', '-1', 'false')) from review_helpfulness h where h.review_id = r.id) helpful, 'app' channel
  from reviews r where r.business_id_uuid is not null and r.rating between 1 and 5
  union all
  select c.id::text, coalesce(c.directory_business_id, b.id), c.rating::numeric, c.review_text,
    coalesce(c.verified_visit, false), 'whatsapp:' || coalesce(c.whatsapp_identity_id::text, c.id::text), c.created_at, 0, 'whatsapp'
  from trusthub_connect_reviews c
  left join businesses b on c.directory_business_id is null and b.source = 'trusthub_connect' and b.source_id = c.business_id::text
  where c.status in ('published', 'pending') and c.rating between 1 and 5
    and not exists (select 1 from connect_review_app_sync s where s.connect_review_id = c.id)
    and coalesce(c.directory_business_id, b.id) is not null;
revoke all on public.trust_all_reviews from anon, authenticated;

-- 3. The trust of each reviewed business, refreshed on a schedule.
create table if not exists public.business_trust (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  score numeric not null,
  rating numeric not null,
  reviews int not null,
  reviewers int not null,
  verified_visits int not null,
  known_for text[] not null default '{}',
  complaints text[] not null default '{}',
  scam_flags int not null default 0,
  scam_reasons text[] not null default '{}',
  last_review_at timestamptz,
  suggestion text check (suggestion in ('verify', 'warn')),
  suggestion_reason text,
  status text not null default 'none' check (status in ('none', 'verified', 'warning')),
  decided_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.business_trust enable row level security;
revoke all on public.business_trust from anon, authenticated;
-- The app may show a business's rating, what it is known for and a warning; the score and suggestions stay private.
create or replace view public.business_trust_public as
  select business_id, round(rating, 1) rating, reviews, verified_visits, known_for, complaints,
    (status = 'verified') verified, (status = 'warning') warning
  from public.business_trust;
grant select on public.business_trust_public to anon, authenticated;

create or replace function public.trust_refresh() returns jsonb
language plpgsql security definer set search_path = public as $$
declare changed int;
begin
  with rv as (
    select a.*, public.review_signals(a.review_text, a.rating) sig,
      -- How much one review counts: a verified visit counts double, helpful votes add up to half, an experienced
      -- reviewer counts a little more, and old reviews fade (never below 40%).
      (1 + case when a.verified_visit then 1 else 0 end)
        * (1 + least(greatest(a.helpful, 0), 5) * 0.1)
        * (case when coalesce(p.trust_points, 0) >= 700 then 1.5 when coalesce(p.trust_points, 0) >= 300 then 1.3 when coalesce(p.trust_points, 0) >= 100 then 1.15 else 1 end)
        * greatest(0.4, exp(-extract(epoch from now() - a.created_at) / 86400 / 365)) as w
    from trust_all_reviews a
    left join profiles p on p.user_id::text = a.reviewer
  ),
  per as (
    select business_id,
      count(*) reviews, count(distinct reviewer) reviewers, count(*) filter (where verified_visit) verified_visits,
      sum(w) weight, sum(w * rating) weighted, avg(rating) rating, max(created_at) last_review_at
    from rv group by business_id
  ),
  q as (
    select business_id, kind, quality, count(*) n from (
      select business_id, 'good' kind, jsonb_array_elements_text(sig->'good') quality from rv
      union all select business_id, 'bad', jsonb_array_elements_text(sig->'bad') from rv
    ) x group by 1, 2, 3
  ),
  scam as (
    select business_id, count(*) filter (where jsonb_array_length(sig->'scam') > 0) flagged,
      array(select distinct jsonb_array_elements_text(r2.sig->'scam') from rv r2 where r2.business_id = rv.business_id) reasons
    from rv group by business_id
  ),
  scored as (
    select per.*,
      -- A Bayesian average: three imaginary middling reviews keep one 5-star review from making a business perfect.
      round(((3 * 3.5 + per.weighted) / (3 + per.weight) - 1) / 4 * 100, 1) score,
      coalesce((select array_agg(quality order by n desc) from (select quality, n from q where q.business_id = per.business_id and kind = 'good' order by n desc limit 3) g), '{}') known_for,
      coalesce((select array_agg(quality order by n desc) from (select quality, n from q where q.business_id = per.business_id and kind = 'bad' order by n desc limit 3) b), '{}') complaints,
      coalesce(scam.flagged, 0) scam_flags, coalesce(scam.reasons, '{}') scam_reasons
    from per left join scam on scam.business_id = per.business_id
  ),
  upserted as (
    insert into business_trust as bt (business_id, score, rating, reviews, reviewers, verified_visits, known_for, complaints, scam_flags, scam_reasons, last_review_at, suggestion, suggestion_reason, updated_at)
    select business_id, greatest(0, least(100, score)), rating, reviews, reviewers, verified_visits, known_for, complaints, scam_flags, scam_reasons, last_review_at,
      case
        when scam_flags >= 2 or (scam_flags >= 1 and rating <= 2) then 'warn'
        when reviewers >= 3 and score < 35 then 'warn'
        when reviewers >= 3 and score >= 75 and scam_flags = 0 and (verified_visits >= 1 or reviewers >= 5) then 'verify'
      end,
      case
        when scam_flags >= 1 then scam_flags || ' review(s) describe: ' || array_to_string(scam_reasons, ', ')
        when reviewers >= 3 and score < 35 then reviewers || ' people rate them poorly' || case when cardinality(complaints) > 0 then ' (' || array_to_string(complaints, ', ') || ')' else '' end
        when reviewers >= 3 and score >= 75 then reviewers || ' people rate them highly, ' || verified_visits || ' verified visit(s)' || case when cardinality(known_for) > 0 then ', known for ' || array_to_string(known_for, ', ') else '' end
      end, now()
    from scored
    on conflict (business_id) do update set score = excluded.score, rating = excluded.rating, reviews = excluded.reviews, reviewers = excluded.reviewers,
      verified_visits = excluded.verified_visits, known_for = excluded.known_for, complaints = excluded.complaints, scam_flags = excluded.scam_flags,
      scam_reasons = excluded.scam_reasons, last_review_at = excluded.last_review_at,
      -- A suggestion the founder already acted on is not raised again unless things change direction.
      suggestion = case when bt.status = 'verified' and excluded.suggestion = 'verify' then null when bt.status = 'warning' and excluded.suggestion = 'warn' then null else excluded.suggestion end,
      suggestion_reason = excluded.suggestion_reason, updated_at = now()
    returning 1
  )
  select count(*) into changed from upserted;
  -- The app's own trust score column follows, so its lists and rankings use the same number.
  update businesses b set trust_score = bt.score from business_trust bt where bt.business_id = b.id and b.trust_score is distinct from bt.score;
  return jsonb_build_object('businesses', changed);
end $$;
revoke all on function public.trust_refresh() from public, anon, authenticated;
grant execute on function public.trust_refresh() to service_role;

-- 4. The founder's decision on a suggestion. Verified lifts the business to "TrustHub verified" everywhere.
create or replace function public.trust_decide(p_business uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('none', 'verified', 'warning') then raise exception 'Unknown status'; end if;
  update business_trust set status = p_status, suggestion = null, decided_at = now() where business_id = p_business;
  update knowledge_records k set verification_status = case when p_status = 'verified' then 'community_verified' else 'unverified' end
    from businesses b where b.id = p_business and b.source = 'knowledge_records' and k.id::text = b.source_id;
end $$;
revoke all on function public.trust_decide(uuid, text) from public, anon, authenticated;
grant execute on function public.trust_decide(uuid, text) to service_role;

-- 5. Reviews of a business someone added on WhatsApp follow it when the founder approves it into the directory.
create or replace function public.connect_reviews_follow_approved_business() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source = 'trusthub_connect' and new.source_id ~ '^[0-9a-f-]{36}$' then
    update trusthub_connect_reviews set directory_business_id = new.id, business_id = null where business_id = new.source_id::uuid;
  end if;
  return new;
end $$;
drop trigger if exists connect_reviews_follow_approved_business on public.businesses;
create trigger connect_reviews_follow_approved_business after insert on public.businesses
  for each row execute function public.connect_reviews_follow_approved_business();

-- Emily's and Daniel's suggestions, waiting for the founder in the command centre (and the availability fix to
-- review_signals, applied in the same live migration "trust_queue").
create or replace function public.trust_queue() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'reviewedBusinesses', (select count(*) from business_trust),
    'verified', (select count(*) from business_trust where status = 'verified'),
    'warnings', (select count(*) from business_trust where status = 'warning'),
    'toVerify', (select count(*) from business_trust where suggestion = 'verify'),
    'toWarn', (select count(*) from business_trust where suggestion = 'warn'),
    'items', coalesce((select jsonb_agg(x order by x.priority, x.reviews desc) from (
      select t.business_id, b.name, b.city, b.category, t.suggestion, t.suggestion_reason reason, t.score, round(t.rating, 1) rating, t.reviews, t.verified_visits,
        t.known_for, t.complaints, t.status, case when t.suggestion = 'warn' then 0 else 1 end priority
      from business_trust t join businesses b on b.id = t.business_id where t.suggestion is not null limit 50) x), '[]')
  );
$$;
revoke all on function public.trust_queue() from public, anon, authenticated;
grant execute on function public.trust_queue() to service_role;
select cron.schedule('trust-refresh', '*/30 * * * *', 'select public.trust_refresh()');

-- "Not now" in the command centre (live migration "trust_not_now"): a verify suggestion waits 30 days, a warning 7 days.
do $do$
declare d text := pg_get_functiondef('public.trust_refresh'::regproc);
begin
  d := replace(d,
    'suggestion = case when bt.status = ''verified'' and excluded.suggestion = ''verify'' then null',
    'suggestion = case when bt.status = ''none'' and bt.decided_at > now() - interval ''30 days'' and excluded.suggestion = ''verify'' then null when bt.status = ''none'' and bt.decided_at > now() - interval ''7 days'' and excluded.suggestion = ''warn'' then null when bt.status = ''verified'' and excluded.suggestion = ''verify'' then null');
  execute d;
end $do$;

-- PENDING (not yet applied live; waiting for the founder to approve): the public view runs with the reader's rights; only the public
-- columns are readable (never the score, suggestions or scam detail).
grant select (business_id, rating, reviews, verified_visits, known_for, complaints, status) on public.business_trust to anon, authenticated;
drop policy if exists "public trust summary" on public.business_trust;
create policy "public trust summary" on public.business_trust for select to anon, authenticated using (true);
alter view public.business_trust_public set (security_invoker = on);
