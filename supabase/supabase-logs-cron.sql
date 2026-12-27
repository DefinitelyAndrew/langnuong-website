-- Schedules the supabase-logs Edge Function to run every 5 minutes via pg_cron.
-- Run this once in the Supabase SQL editor (Database → SQL Editor).
--
-- Prerequisites:
--   1. pg_cron must be enabled (Database → Extensions → pg_cron).
--   2. The supabase-logs Edge Function must be deployed.
--   3. SUPABASE_PROJECT_REF must be set as an Edge Function secret.

select cron.schedule(
  'supabase-logs-poll',          -- job name (unique)
  '*/5 * * * *',                 -- every 5 minutes
  $$
  select net.http_post(
    url    := current_setting('app.supabase_url') || '/functions/v1/supabase-logs',
    headers := jsonb_build_object(
      'Content-Type',       'application/json',
      'Authorization',      'Bearer ' || current_setting('app.service_role_key')
    ),
    body   := '{}'::jsonb
  );
  $$
);
