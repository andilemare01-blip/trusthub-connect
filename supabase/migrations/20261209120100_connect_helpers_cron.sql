-- Runs the helpers follow-ups every 5 minutes, only when something is due:
-- a "how did it go?" question, or an open request whose time ran out.
select cron.schedule('connect-helpers-followups', '*/5 * * * *', $job$
  select net.http_get(
    url := 'https://trusthub-connect.vercel.app/api/cron/helpers',
    headers := jsonb_build_object('x-benita-secret', (select value from public.benita_settings where key = 'cron_secret')),
    timeout_milliseconds := 30000)
  where exists (select 1 from public.connect_needs where status = 'matched' and followup_sent_at is null and followup_due_at <= now())
     or exists (select 1 from public.connect_needs where status = 'open' and expires_at <= now());
$job$);
