#!/usr/bin/env bash
# Keep the Supabase project from pausing: the free plan pauses a project after
# 7 days without database activity. Run this on a schedule to call the public
# short-link function with the public anon key. The slug is not a real link,
# so the function touches the database and returns null without changing data.
set -euo pipefail

SUPABASE_URL="${SUPABASE_URL:-https://egggnxmzxbqdsqqlnvig.supabase.co}"
# Public anon key, also shipped in reservations/config.js.
SUPABASE_ANON_KEY="${SUPABASE_ANON_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVnZ2dueG16eGJxZHNxcWxudmlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk0NzMwMDQsImV4cCI6MjEwNTA0OTAwNH0.rIw7bMoBsBn2qBuau3fzuWWlGYFM9F58Qafi37Wy3NU}"

response_file="$(mktemp)"
trap 'rm -f "$response_file"' EXIT

status="$(curl --silent --show-error --output "$response_file" --write-out '%{http_code}' \
  --max-time 30 \
  --request POST \
  --header "apikey: ${SUPABASE_ANON_KEY}" \
  --header "Authorization: Bearer ${SUPABASE_ANON_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"p_slug":"keepalive-check"}' \
  "${SUPABASE_URL%/}/rest/v1/rpc/shortlink_resolve")"

body="$(cat "$response_file")"
echo "HTTP ${status}: ${body}"

if [[ "${status}" -lt 200 || "${status}" -ge 300 ]]; then
  echo "::error::Supabase keep-alive query failed with HTTP ${status}"
  exit 1
fi

echo "Supabase database is awake."
