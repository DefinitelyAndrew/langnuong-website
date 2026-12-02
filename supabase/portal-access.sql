-- Staff portal access.
-- Only emails in public.portal_allowed_emails can receive a portal OTP and read
-- reservations. Each email can be tied to one shop (branch); emails without a
-- branch get the main portal and can see every shop.
--
-- Re-run this whole file after changing the allowlist; it is safe to re-run.

create table if not exists public.portal_allowed_emails (
  email      text primary key,
  branch     text,
  created_at timestamptz not null default now()
);

-- Older installs created the table without the branch column.
alter table public.portal_allowed_emails add column if not exists branch text;

alter table public.portal_allowed_emails enable row level security;
revoke all on table public.portal_allowed_emails from public, anon, authenticated;

create or replace function public.portal_email_allowed(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.portal_allowed_emails
     where lower(email) = lower(btrim(coalesce(p_email, '')))
  );
$$;

revoke all on function public.portal_email_allowed(text) from public, anon, authenticated;
grant execute on function public.portal_email_allowed(text) to service_role;

-- Branch assigned to an email, or null for the main portal. Used by the Edge
-- Functions, which run as the service role and cannot read auth.jwt().
create or replace function public.portal_email_branch(p_email text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when lower(btrim(coalesce(branch, ''))) in
                ('exclusive1', 'langnuong1980s', 'bodevegetarian')
             then lower(btrim(branch))
           else null
         end
    from public.portal_allowed_emails
   where lower(email) = lower(btrim(coalesce(p_email, '')))
   limit 1;
$$;

revoke all on function public.portal_email_branch(text) from public, anon, authenticated;
grant execute on function public.portal_email_branch(text) to service_role;

-- Called by the signed-in portal page. Returns false for any email that is not
-- on the allowlist, including ordinary shop accounts.
create or replace function public.portal_check_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.portal_email_allowed(coalesce(auth.jwt() ->> 'email', ''));
$$;

revoke all on function public.portal_check_access() from public, anon;
grant execute on function public.portal_check_access() to authenticated;

-- Access level for the signed-in email: allowed plus the shop it is limited to.
-- branch is null for the main portal (all shops and the admin tools).
create or replace function public.portal_staff_access()
returns table (allowed boolean, branch text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text;
begin
  select nullif(lower(btrim(coalesce(a.branch, ''))), '')
    into v_branch
    from public.portal_allowed_emails a
   where lower(a.email) = lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
   limit 1;

  if not found then
    return query select false, null::text;
    return;
  end if;

  -- Anything that is not one of the shops falls back to the main portal.
  if v_branch not in ('exclusive1', 'langnuong1980s', 'bodevegetarian') then
    v_branch := null;
  end if;

  return query select true, v_branch;
end;
$$;

revoke all on function public.portal_staff_access() from public, anon;
grant execute on function public.portal_staff_access() to authenticated;

-- Reservation list for the staff portal. Shop staff always get only their own
-- branch, whatever p_branch they pass; the main portal can filter or see all.
drop function if exists public.portal_list_reservations(integer);

create or replace function public.portal_list_reservations(
  p_limit integer default 200,
  p_branch text default null
)
returns table (
  reference     text,
  branch        text,
  guest_name    text,
  email         text,
  phone         text,
  guests        integer,
  reserved_date date,
  reserved_time text,
  status        text,
  notes         text,
  created_at    timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_allowed boolean;
  v_staff_branch text;
begin
  select a.allowed, a.branch into v_allowed, v_staff_branch from public.portal_staff_access() a;
  if not coalesce(v_allowed, false) then
    raise exception 'Not authorized';
  end if;

  if v_staff_branch is not null then
    p_branch := v_staff_branch;
  end if;

  return query
    select r.reference,
           r.branch,
           r.guest_name,
           r.email,
           r.phone,
           r.guests,
           r.reserved_date,
           r.reserved_time,
           r.status,
           r.notes,
           r.created_at
      from public.reservations r
     where p_branch is null or r.branch = p_branch
     order by r.reserved_date desc, r.reserved_time desc, r.created_at desc
     limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

revoke all on function public.portal_list_reservations(integer, text) from public, anon;
grant execute on function public.portal_list_reservations(integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Add the staff emails. Replace the example address before running.
-- ---------------------------------------------------------------------------
insert into public.portal_allowed_emails (email)
values ('andrewzhaoyunlong79@gmail.com')
on conflict (email) do nothing;

-- To add another main-portal staff member:
-- insert into public.portal_allowed_emails (email) values ('staff@example.com')
-- on conflict (email) do nothing;

-- To give a staff member one shop's portal, set their branch. Shop values are
-- exclusive1 (BBQ & Exclusive), langnuong1980s and bodevegetarian.
-- insert into public.portal_allowed_emails (email, branch)
-- values ('bbq-staff@example.com', 'exclusive1')
-- on conflict (email) do update set branch = excluded.branch;

-- To move someone back to the main portal:
-- update public.portal_allowed_emails set branch = null
--  where lower(email) = lower('staff@example.com');

-- To remove access:
-- delete from public.portal_allowed_emails where lower(email) = lower('staff@example.com');
