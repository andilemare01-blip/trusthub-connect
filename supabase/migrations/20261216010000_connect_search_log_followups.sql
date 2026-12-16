-- Benita's next-day follow-up: a search that found nothing is re-checked and, when something turns up, the person is messaged once.
alter table public.connect_search_log add column if not exists followed_up_at timestamptz;
alter table public.connect_search_log add column if not exists followup_found integer;
comment on column public.connect_search_log.followed_up_at is 'When Benita messaged the person with results for a search that had found nothing.';
create index if not exists connect_search_log_unanswered_idx on public.connect_search_log (created_at desc) where result_count = 0 and followed_up_at is null;
