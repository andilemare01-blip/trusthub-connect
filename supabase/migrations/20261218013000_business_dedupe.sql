-- One business, one record. The same place arrives from several sources (OpenStreetMap, directories, Overture,
-- people), each with part of the truth. Copies of the same business are merged into one main record: nothing is
-- lost (gaps are filled from the copy, every review, owner, card and claim moves over), the copy is archived so the
-- merge can be undone, and two businesses that both have an owner are never merged automatically.

create table if not exists public.businesses_merged (
  id uuid primary key,
  kept_id uuid not null,
  row jsonb not null,
  reason text not null,
  merged_at timestamptz not null default now()
);
alter table public.businesses_merged enable row level security;
revoke all on public.businesses_merged from anon, authenticated;

-- A knowledge record whose business was merged into another stays out of search.
alter table public.knowledge_records add column if not exists merged_into uuid;

-- Pairs Benita could not settle on her own: the founder answers "same business?" in HQ.
create table if not exists public.business_duplicate_candidates (
  a uuid not null,
  b uuid not null,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'same', 'different')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (a, b)
);
alter table public.business_duplicate_candidates enable row level security;
revoke all on public.business_duplicate_candidates from anon, authenticated;

-- "Chicken Inn Zimbabwe (Pvt) Ltd" and "Chicken Inn" are the same name.
create or replace function public.business_norm_name(p text) returns text
language sql immutable set search_path = public as $$
  select lower(regexp_replace(regexp_replace(coalesce(p, ''), '\m(zimbabwe|zim|pvt|ltd|private|limited|the|t/a|branch)\M', '', 'gi'), '[^a-zA-Z0-9]+', '', 'g'));
$$;

-- "359 Mopani Rd" and "359 Mopani Drive, Chiredzi" are the same address: the street number and the street's first word.
create or replace function public.business_addr_key(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(lower(coalesce((regexp_match(coalesce(p, ''), '(\d+[a-z]?)\s+([A-Za-z]{3,})'))[1] || ' ' || (regexp_match(coalesce(p, ''), '(\d+[a-z]?)\s+([A-Za-z]{3,})'))[2], '')), '');
$$;

create or replace function public.business_distance_m(la1 float8, lo1 float8, la2 float8, lo2 float8) returns float8
language sql immutable as $$
  select case when la1 is null or la2 is null then null else 111000 * sqrt(power(la1 - la2, 2) + power((lo1 - lo2) * cos(radians(la1)), 2)) end;
$$;

-- Where a merged business now lives.
create or replace function public.business_resolve(p uuid) returns uuid
language sql stable set search_path = public as $$
  with recursive r(id, depth) as (select p, 0 union all select m.kept_id, r.depth + 1 from businesses_merged m join r on m.id = r.id where r.depth < 10)
  select id from r order by depth desc limit 1;
$$;

-- How good a record is as the main one: an owner beats everything, then reviews, then the details it holds.
create or replace function public.business_keep_score(p uuid) returns int
language sql stable set search_path = public as $$
  select (case when exists (select 1 from business_owners o where o.business_id = b.id) then 10000 else 0 end)
    + (case when exists (select 1 from business_claims c where c.business_id = b.id) then 5000 else 0 end)
    + (select count(*)::int * 100 from reviews r where r.business_id_uuid = b.id)
    + (select count(*)::int * 100 from connect_review_cards c where c.business_id = b.id)
    + (case when nullif(b.phone, '') is not null then 20 else 0 end)
    + (case when b.latitude is not null then 10 else 0 end)
    + (case when nullif(b.address, '') is not null then 5 else 0 end)
  from businesses b where b.id = p;
$$;

-- Was this record's category guessed by an open dataset (Overture)? Then another source's category is better.
create or replace function public.business_from_overture(b public.businesses) returns boolean
language sql stable set search_path = public as $$
  select b.source = 'overture' or (b.source = 'knowledge_records' and exists (
    select 1 from knowledge_records k join knowledge_sources s on s.id = k.source_id where k.id::text = b.source_id and s.source_key = 'overture'));
$$;

create or replace function public.business_merge(p_keep uuid, p_drop uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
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
    -- the plainer name: "Chicken Inn", not "Chicken Inn Zimbabwe"
    name = case when business_norm_name(d.name) = business_norm_name(k.name) and length(d.name) < length(k.name) then d.name else k.name end,
    -- an open dataset's category guess gives way to another source's
    category = case when business_from_overture(k) and not business_from_overture(d) and d.category is not null then d.category else coalesce(k.category, d.category) end,
    subcategory = case when business_from_overture(k) and not business_from_overture(d) and d.category is not null then coalesce(d.subcategory, k.subcategory) else coalesce(k.subcategory, d.subcategory) end,
    phone = coalesce(nullif(k.phone, ''), d.phone),
    latitude = coalesce(k.latitude, d.latitude), longitude = coalesce(k.longitude, d.longitude),
    address = coalesce(nullif(k.address, ''), d.address), area = coalesce(nullif(k.area, ''), d.area),
    website = coalesce(nullif(k.website, ''), d.website), description = coalesce(k.description, d.description),
    opening_hours = coalesce(k.opening_hours, d.opening_hours), province = coalesce(k.province, d.province)
  where id = p_keep;

  -- Reviews first: a trigger copies reviews.business_id (text) into business_id_uuid on every update.
  update reviews set business_id = p_keep::text where business_id = p_drop::text or business_id_uuid = p_drop;
  -- Everything that points at the copy now points at the main record. Settings-like rows the main record already
  -- has (one per business) are left on the copy and go with it.
  for fk in
    select c.conrelid::regclass tbl, a.attname col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f' and c.confrelid = 'public.businesses'::regclass and c.conrelid <> 'public.business_trust'::regclass
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', fk.tbl, fk.col, fk.col) using p_keep, p_drop;
    exception when unique_violation then
      execute format('delete from %s where %I = $1', fk.tbl, fk.col) using p_drop;
    end;
  end loop;
  update trusthub_connect_review_requests set business_id = p_keep::text where business_id = p_drop::text;
  update knowledge_records set merged_into = p_keep where d.source = 'knowledge_records' and id::text = d.source_id;
  delete from business_trust where business_id = p_drop;
  delete from businesses where id = p_drop;
  update businesses set reviews_count = (select count(*) from reviews where business_id_uuid = p_keep) where id = p_keep;
  update business_duplicate_candidates set status = 'same', decided_at = coalesce(decided_at, now()) where (a = p_drop or b = p_drop) and status = 'open';
  return true;
end $$;

-- Undo: the copy comes back as it was. Reviews and claims stay with the main record.
create or replace function public.business_unmerge(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare m businesses_merged;
begin
  select * into m from businesses_merged where id = p_id;
  if m.id is null then return false; end if;
  insert into businesses select * from jsonb_populate_record(null::businesses, m.row) on conflict do nothing;
  update knowledge_records set merged_into = null where merged_into = m.kept_id and id::text = m.row->>'source_id';
  delete from businesses_merged where id = p_id;
  return true;
end $$;

-- Finds copies in one town and merges the sure ones; pairs it can't settle wait for the founder.
create or replace function public.business_dedupe_city(p_city text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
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
end $$;

-- Obvious misfiles from open datasets: a name that plainly says what the business is wins over the dataset's guess.
create or replace function public.business_fix_categories() returns int
language plpgsql security definer set search_path = public as $$
declare fixed int;
begin
  with rules(pattern, category, subcategory) as (values
    ('\m(chicken|pizza|burger|takeaway|take away|restaurant|grill|eatery|kitchen|bakery|bakeries|cafe|caf\u00e9|coffee|butchery|fast food)\M', 'Food & Dining', null),
    ('\m(hotel|lodge|guest ?house|motel|b ?& ?b|backpackers|resort)\M', 'Accommodation & Tourism', null),
    ('\m(pharmacy|chemist|clinic|surgery|dental|dentist|hospital|medical cent(er|re))\M', 'Healthcare', null),
    ('\m(primary school|high school|secondary school|college|academy|creche|pre-?school|university)\M', 'Education', null),
    ('\m(church|ministries|ministry|mosque|cathedral|assembly of god)\M', 'Places of Worship', 'place of worship'),
    ('\m(panel beat\w*|garage|auto repairs?|mechanic\w*|tyres?|car wash)\M', 'Motoring', null),
    ('\m(salon|barber\w*|beauty|nails)\M', 'Services', 'hair & beauty'),
    ('\m(hardware)\M', 'Retail', 'hardware')
  ), matches as (
    select b.id, r.category, r.subcategory, count(*) over (partition by b.id) n
    from businesses b join rules r on lower(b.name) ~ r.pattern
    where business_from_overture(b) or b.source in ('overture')
  )
  update businesses b set category = m.category, subcategory = coalesce(m.subcategory, b.subcategory)
  from matches m where m.id = b.id and m.n = 1 and b.category is distinct from m.category;
  get diagnostics fixed = row_count;
  return fixed;
end $$;

revoke all on function public.business_merge(uuid, uuid, text), public.business_unmerge(uuid), public.business_dedupe_city(text), public.business_fix_categories() from public, anon, authenticated;
grant execute on function public.business_merge(uuid, uuid, text), public.business_unmerge(uuid), public.business_dedupe_city(text), public.business_fix_categories() to service_role;
