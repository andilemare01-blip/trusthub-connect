-- Dedupe follow-ups, as applied live on 18 Dec 2026 (supersedes the matching functions in 20261218013000_business_dedupe.sql):
--  * business_merge only drops rows from known side tables on a clash; anything else stops the merge.
--  * category fixes are set-based; kitchen/surgery are no longer clues; vets are Services.
--  * benita_search hides knowledge records merged into another business; benita_sync_businesses never re-creates
--    a merged copy and links a record that matches an existing business (same name within 200 m, or same phone).
--  * "Wrong details?" reports from WhatsApp, and the founder's "Same business?" decisions in HQ.
create index if not exists businesses_city_lower on public.businesses (lower(city));

create table if not exists public.connect_business_corrections (
  id uuid primary key default gen_random_uuid(),
  business_ids uuid[] not null,
  whatsapp_identity_id bigint references public.whatsapp_identities(id) on delete set null,
  note text not null check (char_length(note) between 2 and 500),
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
alter table public.connect_business_corrections enable row level security;
revoke all on public.connect_business_corrections from anon, authenticated;

CREATE OR REPLACE FUNCTION public.benita_search(p_query text, p_city text DEFAULT NULL::text, p_limit integer DEFAULT 10, p_kinds text[] DEFAULT ARRAY['place'::text, 'listing'::text], p_extra_terms text[] DEFAULT '{}'::text[])
 RETURNS TABLE(kind text, id uuid, business_id uuid, name text, category text, subcategory text, city text, area text, phone text, whatsapp text, website text, address text, price_text text, intent text, tier text, tier_label text, source_key text, source_url text, score numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  own text[] := public.benita_terms(p_query, '{}');
  t text[] := public.benita_terms(p_query, p_extra_terms);
  n int := greatest(coalesce(array_length(own,1),0),1);
  -- A result must match most of the person's own words: 1 of 1, 2 of 2, 2 of 3, 3 of 4...
  need int := greatest(1, ceil(greatest(coalesce(array_length(own,1),0),1) * 0.6)::int);
  c text := public.benita_resolve_town(p_city);
begin
  if coalesce(array_length(t,1),0) = 0 then return; end if;
  return query
  with places as (
    select 'place'::text kind, k.id, bm.id business_id, k.name, k.category, k.subcategory, k.city, k.area,
      k.phone, k.whatsapp, k.website, k.address, null::text price_text, null::text intent,
      case
        when k.provenance_state = 'VERIFIED' or k.verification_status in ('business_verified','admin_verified','community_verified') then 'verified'
        when k.claimed_status in ('claimed','owner_verified') then 'claimed'
        when k.provenance_state in ('OBSERVED','DECLARED') then 'listed'
        else 'discovered' end tier,
      s.source_key, k.source_url,
      lower(coalesce(k.search_text, k.name)) hay
    from knowledge_records k
    left join knowledge_sources s on s.id = k.source_id
    left join lateral (select b.id from businesses b where b.source = 'knowledge_records' and b.source_id = k.id::text limit 1) bm on true
    where k.country_code = 'ZW' and 'place' = any(p_kinds)
      and (c is null or k.city ilike c or k.area ilike c)
      and coalesce(k.operating_status,'') not in ('closed','permanently_closed') and k.merged_into is null
    union all
    select 'place', b.id, b.id, b.name, b.category, b.subcategory, b.city, b.area, b.phone, null, b.website, b.address, null, null,
      'listed', coalesce(b.source,'trusthub'), null,
      lower(coalesce(b.name,'') || ' ' || coalesce(b.category,'') || ' ' || coalesce(b.subcategory,'') || ' ' || coalesce(b.description,'') || ' ' || coalesce(b.area,''))
    from businesses b
    where coalesce(b.source,'') <> 'knowledge_records' and b.country = 'Zimbabwe' and 'place' = any(p_kinds)
      and (c is null or b.city ilike c or b.area ilike c)
    union all
    select 'listing', l.id, null, l.title, l.category, l.subcategory, l.city, l.area, l.phone, l.whatsapp_url, l.source_url, null, l.price_text, l.intent,
      case when l.status = 'approved' then 'listed' else 'discovered' end,
      coalesce(l.source_key, l.source_channel), l.source_url,
      lower(coalesce(l.title,'') || ' ' || coalesce(l.category,'') || ' ' || coalesce(l.subcategory,'') || ' ' || coalesce(l.description,'') || ' ' || coalesce(l.area,''))
    from trusthub_connect_listings l
    where 'listing' = any(p_kinds) and l.status not in ('rejected','expired')
      and (l.expires_at is null or l.expires_at > now())
      and (c is null or l.city ilike c or l.area ilike c)
  ), scored as (
    select p.*,
      least((select sum(word_similarity(w, p.hay)) from unnest(t) w)::numeric / n, 1) as sim,
      (select max(word_similarity(w, p.hay)) from unnest(t) w) as best,
      -- Synonyms stand in for the word they expand, so coverage is counted over the person's own words or any synonym.
      (select count(*) from unnest(own) w where word_similarity(w, p.hay) >= 0.6)
        + case when exists (select 1 from unnest(t) w where not (w = any(own)) and word_similarity(w, p.hay) >= 0.6)
                 and (select count(*) from unnest(own) w where word_similarity(w, p.hay) >= 0.6) = 0 then 1 else 0 end as hits
    from places p
  ), ranked as (
    select s.*, round(s.sim + public.benita_tier_rank(s.tier) * 0.04 + case when s.phone is not null then 0.03 else 0 end, 4) as total
    from scored s
    where s.best >= 0.55 and s.hits >= need
  ), unique_rows as (
    select distinct on (r.kind, lower(regexp_replace(r.name, '[^[:alnum:]]+', '', 'g')), lower(coalesce(r.city,'')))
      r.* from ranked r
    order by r.kind, lower(regexp_replace(r.name, '[^[:alnum:]]+', '', 'g')), lower(coalesce(r.city,'')), public.benita_tier_rank(r.tier) desc, r.total desc
  )
  select u.kind, u.id, u.business_id, u.name, u.category, u.subcategory, u.city, u.area, u.phone, u.whatsapp, u.website, u.address,
    u.price_text, u.intent, u.tier, public.benita_tier_label(u.tier), u.source_key, u.source_url, u.total
  from unique_rows u
  order by u.total desc, u.name
  limit least(greatest(coalesce(p_limit,10),1),50);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.benita_sync_businesses(p_since timestamp with time zone DEFAULT (now() - '2 days'::interval))
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare inserted int; updated int;
begin
  with src as (
    select k.id, k.name, k.category, k.subcategory, k.city, k.area, k.address, k.phone, k.website, k.latitude, k.longitude, k.province,
      left(k.description, 500) description, k.opening_hours
    from knowledge_records k
    where k.country_code = 'ZW' and k.updated_at >= p_since and k.city is not null and k.merged_into is null
      and not exists (select 1 from businesses e where lower(e.city) = lower(k.city) and (
        (business_norm_name(e.name) = business_norm_name(k.name) and coalesce(business_distance_m(e.latitude, e.longitude, k.latitude, k.longitude), 1e9) < 200)
        or (length(right(regexp_replace(coalesce(k.phone, ''), '\D', '', 'g'), 9)) = 9 and right(regexp_replace(coalesce(e.phone, ''), '\D', '', 'g'), 9) = right(regexp_replace(coalesce(k.phone, ''), '\D', '', 'g'), 9))))
      and k.record_type in ('business','service','healthcare','school')
  ), ins as (
    insert into businesses (name, category, subcategory, city, area, address, phone, website, latitude, longitude, province, description, opening_hours, country, community_key, source, source_id)
    select s.name, s.category, s.subcategory, s.city, s.area, s.address, s.phone, s.website, s.latitude, s.longitude, s.province, s.description,
      case when s.opening_hours ? 'osm' then s.opening_hours->>'osm' else null end,
      'Zimbabwe', 'ZW:' || lower(s.city), 'knowledge_records', s.id::text
    from src s
    on conflict (source, source_id) do nothing
    returning 1
  )
  select count(*) into inserted from ins;

  update businesses b set
    category = coalesce(b.category, k.category), subcategory = coalesce(b.subcategory, k.subcategory),
    area = coalesce(b.area, k.area), address = coalesce(b.address, k.address), phone = coalesce(b.phone, k.phone),
    website = coalesce(b.website, k.website), latitude = coalesce(b.latitude, k.latitude), longitude = coalesce(b.longitude, k.longitude)
  from knowledge_records k
  where b.source = 'knowledge_records' and b.source_id = k.id::text and k.updated_at >= p_since
    and (b.category is null or b.area is null or b.phone is null or b.latitude is null);
  get diagnostics updated = row_count;
  return jsonb_build_object('inserted', inserted, 'filled', updated);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_clean_address(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select nullif(string_agg(part, ', ' order by n), '') from (
    select trim(part) part, n, row_number() over (partition by lower(trim(part)) order by n) k
    from unnest(string_to_array(coalesce(p, ''), ',')) with ordinality as t(part, n) where trim(part) <> '') x where k = 1;
$function$
;

CREATE OR REPLACE FUNCTION public.business_dedupe_city(p_city text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare r record; merged int := 0; queued int := 0; keep uuid; drop_id uuid;
begin
  for r in
    with b as (
      select id, name, business_norm_name(name) nk, latitude la, longitude lo, right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 9) ph,
        business_addr_key(address) ak, address, phone
      from businesses where lower(city) = lower(p_city) and country = 'Zimbabwe'
    ), sizes as (select nk, count(*) n from b group by nk)
    select a.id a_id, z.id z_id,
      business_distance_m(a.la, a.lo, z.la, z.lo) dist,
      (a.ph <> '' and length(a.ph) = 9 and a.ph = z.ph) same_phone,
      (a.ak is not null and a.ak = z.ak) same_addr,
      a.nk = z.nk same_name,
      similarity(lower(a.name), lower(z.name)) name_sim,
      s.n group_size,
      (a.la is null and nullif(a.phone, '') is null and nullif(a.address, '') is null) a_weak,
      (z.la is null and nullif(z.phone, '') is null and nullif(z.address, '') is null) z_weak
    from b a join b z on a.id < z.id and (a.nk = z.nk or (a.ph <> '' and length(a.ph) = 9 and a.ph = z.ph))
    left join sizes s on s.nk = a.nk
    where length(a.nk) >= 3
  loop
    if r.same_name and (coalesce(r.dist, 1e9) < 200 or r.same_phone or r.same_addr)
       or (not r.same_name and r.same_phone and r.name_sim >= 0.6)
       or (r.same_name and r.group_size = 2 and r.dist is null and (r.a_weak or r.z_weak)) then
      if business_keep_score(r.a_id) >= business_keep_score(r.z_id) then keep := r.a_id; drop_id := r.z_id; else keep := r.z_id; drop_id := r.a_id; end if;
      if business_merge(keep, drop_id, case when r.same_phone then 'same phone' when coalesce(r.dist, 1e9) < 200 then 'same name, same place' when r.same_addr then 'same name, same address' else 'same name, only one known location' end) then merged := merged + 1; end if;
    elsif r.same_name and r.dist is null then
      insert into business_duplicate_candidates (a, b, reason) values (r.a_id, r.z_id, 'same name in ' || p_city || ', one has no map location') on conflict do nothing;
      queued := queued + 1;
    end if;
  end loop;
  return jsonb_build_object('city', p_city, 'merged', merged, 'queued', queued);
end $function$
;

CREATE OR REPLACE FUNCTION public.business_fix_categories()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare fixed int;
begin
  with ov as (
    select b.id, b.name, b.category, b.subcategory from businesses b where b.source = 'overture'
    union all
    select b.id, b.name, b.category, b.subcategory from businesses b
      join knowledge_records k on b.source = 'knowledge_records' and k.id::text = b.source_id
      join knowledge_sources s on s.id = k.source_id and s.source_key = 'overture'
  ), rules(pattern, category, subcategory) as (values
    ('\m(chicken|pizza|burger|takeaway|take away|restaurant|grill|eatery|bakery|bakeries|cafe|coffee|butchery|fast food)\M', 'Food & Dining', null),
    ('\m(hotel|lodge|guest ?house|motel|backpackers|resort)\M', 'Accommodation & Tourism', null),
    ('\m(pharmacy|chemist|clinic|dental|dentist|hospital|medical cent(er|re))\M', 'Healthcare', null),
    ('\m(primary school|high school|secondary school|college|academy|creche|pre-?school|university)\M', 'Education', null),
    ('\m(church|ministries|ministry|mosque|cathedral|assembly of god)\M', 'Places of Worship', 'place of worship'),
    ('\m(panel beat\w*|garage|auto repairs?|mechanic\w*|tyres?|car wash)\M', 'Motoring', null),
    ('\m(salon|barber\w*|beauty|nails)\M', 'Services', 'hair & beauty'),
    ('\m(hardware)\M', 'Retail', 'hardware')
  ), matches as (
    select ov.id, r.category, r.subcategory, count(*) over (partition by ov.id) n
    from ov join rules r on lower(ov.name) ~ r.pattern where lower(ov.name) !~ '\m(vet|veterinary)'
  )
  update businesses b set category = m.category, subcategory = coalesce(m.subcategory, b.subcategory)
  from matches m where m.id = b.id and m.n = 1 and b.category is distinct from m.category;
  get diagnostics fixed = row_count;
  return fixed;
end $function$
;

CREATE OR REPLACE FUNCTION public.business_keep_score(p uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select (case when exists (select 1 from business_owners o where o.business_id = b.id) then 10000 else 0 end)
    + (case when exists (select 1 from business_claims c where c.business_id = b.id) then 5000 else 0 end)
    + (select count(*)::int * 100 from reviews r where r.business_id_uuid = b.id)
    + (select count(*)::int * 100 from connect_review_cards c where c.business_id = b.id)
    + (case when nullif(b.phone, '') is not null then 20 else 0 end)
    + (case when b.latitude is not null then 10 else 0 end)
    + (case when nullif(b.address, '') is not null then 5 else 0 end)
  from businesses b where b.id = p;
$function$
;

CREATE OR REPLACE FUNCTION public.business_merge(p_keep uuid, p_drop uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k businesses; d businesses; fk record;
begin
  p_keep := business_resolve(p_keep); p_drop := business_resolve(p_drop);
  if p_keep is null or p_drop is null or p_keep = p_drop then return false; end if;
  select * into k from businesses where id = p_keep;
  select * into d from businesses where id = p_drop;
  if k.id is null or d.id is null then return false; end if;
  if exists (select 1 from business_owners where business_id = p_keep) and exists (select 1 from business_owners where business_id = p_drop) then return false; end if;

  insert into businesses_merged (id, kept_id, row, reason) values (d.id, k.id, to_jsonb(d), p_reason) on conflict (id) do nothing;

  update businesses set
    name = case when business_norm_name(d.name) = business_norm_name(k.name) and length(d.name) < length(k.name) then d.name else k.name end,
    category = case when business_from_overture(k) and not business_from_overture(d) and d.category is not null then d.category else coalesce(k.category, d.category) end,
    subcategory = case when business_from_overture(k) and not business_from_overture(d) and d.category is not null then coalesce(d.subcategory, k.subcategory) else coalesce(k.subcategory, d.subcategory) end,
    phone = coalesce(nullif(k.phone, ''), d.phone),
    latitude = coalesce(k.latitude, d.latitude), longitude = coalesce(k.longitude, d.longitude),
    address = coalesce(nullif(k.address, ''), d.address), area = coalesce(nullif(k.area, ''), d.area),
    website = coalesce(nullif(k.website, ''), d.website), description = coalesce(k.description, d.description),
    opening_hours = coalesce(k.opening_hours, d.opening_hours), province = coalesce(k.province, d.province)
  where id = p_keep;

  update reviews set business_id = p_keep::text where business_id = p_drop::text or business_id_uuid = p_drop;
  for fk in
    select c.conrelid::regclass tbl, a.attname col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f' and c.confrelid = 'public.businesses'::regclass and c.conrelid <> 'public.business_trust'::regclass
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', fk.tbl, fk.col, fk.col) using p_keep, p_drop;
    exception when unique_violation or raise_exception or check_violation then
      -- Only rows that are copies of what the main record has (settings, opening hours) or practice data
      -- (Trust Battles) may be dropped; reviews, owners, claims, cards and payments never are.
      if fk.tbl::text in ('trust_battles', 'trust_battle_votes', 'trust_battle_records', 'business_hours', 'biz_ai_settings', 'biz_subscriptions', 'biz_insights', 'business_information_updates') then
        execute format('delete from %s where %I = $1', fk.tbl, fk.col) using p_drop;
      else
        raise;
      end if;
    end;
  end loop;
  update trusthub_connect_review_requests set business_id = p_keep::text where business_id = p_drop::text;
  update knowledge_records set merged_into = p_keep where d.source = 'knowledge_records' and d.source_id ~ '^[0-9a-f-]{36}$' and id = d.source_id::uuid;
  delete from business_trust where business_id = p_drop;
  delete from businesses where id = p_drop;
  update businesses set reviews_count = (select count(*) from reviews where business_id_uuid = p_keep) where id = p_keep;
  update business_duplicate_candidates set status = 'same', decided_at = coalesce(decided_at, now()) where (a = p_drop or b = p_drop) and status = 'open';
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.correction_decide(p_id uuid, p_status text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update connect_business_corrections set status = p_status, decided_at = now() where id = p_id and p_status in ('done','dismissed');
$function$
;

CREATE OR REPLACE FUNCTION public.data_quality_queue()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'merged', (select count(*) from businesses_merged),
    'pairsOpen', (select count(*) from business_duplicate_candidates where status = 'open'),
    'correctionsOpen', (select count(*) from connect_business_corrections where status = 'open'),
    'pairs', coalesce((select jsonb_agg(p) from (
      select c.a, c.b, c.reason,
        jsonb_build_object('id', x.id, 'name', x.name, 'category', x.category, 'city', x.city, 'area', x.area, 'address', x.address, 'phone', x.phone, 'map', x.latitude is not null, 'reviews', x.reviews_count) x,
        jsonb_build_object('id', y.id, 'name', y.name, 'category', y.category, 'city', y.city, 'area', y.area, 'address', y.address, 'phone', y.phone, 'map', y.latitude is not null, 'reviews', y.reviews_count) y
      from business_duplicate_candidates c join businesses x on x.id = business_resolve(c.a) join businesses y on y.id = business_resolve(c.b)
      where c.status = 'open' and x.id <> y.id order by x.city, x.name limit 30) p), '[]'),
    'corrections', coalesce((select jsonb_agg(q) from (
      select r.id, r.note, r.created_at, (select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'city', b.city, 'address', b.address, 'phone', b.phone)) from businesses b where b.id = any(r.business_ids)) businesses
      from connect_business_corrections r where r.status = 'open' order by r.created_at desc limit 30) q), '[]')
  );
$function$
;

CREATE OR REPLACE FUNCTION public.duplicate_decide(p_a uuid, p_b uuid, p_same boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x uuid := business_resolve(p_a); y uuid := business_resolve(p_b); merged boolean := false;
begin
  if p_same and x <> y then
    if business_keep_score(x) >= business_keep_score(y) then merged := business_merge(x, y, 'founder: same business');
    else merged := business_merge(y, x, 'founder: same business'); end if;
  end if;
  update business_duplicate_candidates set status = case when p_same then 'same' else 'different' end, decided_at = now() where a = p_a and b = p_b;
  return merged;
end $function$
;

revoke all on function public.data_quality_queue() from public, anon, authenticated;
grant execute on function public.data_quality_queue() to service_role;
revoke all on function public.duplicate_decide(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.duplicate_decide(uuid, uuid, boolean) to service_role;
revoke all on function public.correction_decide(uuid, text) from public, anon, authenticated;
grant execute on function public.correction_decide(uuid, text) to service_role;
