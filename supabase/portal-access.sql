-- Staff portal access.
-- Only emails in public.portal_allowed_emails can receive a portal OTP and read
-- reservations. Each email can be linked to one or several portals in
-- public.portal_allowed_portals: 'main' (all shops and the admin tools) and/or
-- any shop. The portal pages show a switcher when an email has more than one.
--
-- Re-run this whole file after changing the allowlist; it is safe to re-run.

create table if not exists public.portal_allowed_emails (
  email      text primary key,
  branch     text,
  created_at timestamptz not null default now()
);

-- Older installs created the table without the branch column.
alter table public.portal_allowed_emails add column if not exists branch text;

-- Which portals each email may open. 'main' is the full portal; anything else
-- is one shop. An email can be linked to several portals at once.
create table if not exists public.portal_allowed_portals (
  email      text not null,
  portal     text not null check (portal in ('main', 'exclusive1', 'langnuong1980s', 'bodevegetarian')),
  created_at timestamptz not null default now(),
  primary key (email, portal)
);

alter table public.portal_allowed_portals enable row level security;
revoke all on table public.portal_allowed_portals from public, anon, authenticated;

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

-- Portal used to decide main-portal-only actions: 'main' when the email has the
-- full portal, otherwise its first shop. Used by the Edge Functions, which run
-- as the service role and cannot read auth.jwt().
create or replace function public.portal_email_branch(p_email text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when exists (
             select 1 from public.portal_allowed_portals p
              where lower(p.email) = lower(btrim(coalesce(p_email, '')))
                and p.portal = 'main'
           ) then 'main'
           when exists (
             select 1 from public.portal_allowed_portals p
              where lower(p.email) = lower(btrim(coalesce(p_email, '')))
           ) then (
             select p.portal from public.portal_allowed_portals p
              where lower(p.email) = lower(btrim(coalesce(p_email, '')))
                and p.portal <> 'main'
              order by p.portal
              limit 1
           )
           else coalesce((
             select case
                      when lower(btrim(coalesce(a.branch, ''))) in
                           ('exclusive1', 'langnuong1980s', 'bodevegetarian')
                        then lower(btrim(a.branch))
                      else 'main'
                    end
               from public.portal_allowed_emails a
              where lower(a.email) = lower(btrim(coalesce(p_email, '')))
              limit 1
           ), 'main')
         end;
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

-- Portals granted to the signed-in email. An email can have several: 'main'
-- (all shops and the admin tools) and/or any shop branch. The portal pages show
-- a switcher when more than one is granted.
drop function if exists public.portal_staff_access();

create or replace function public.portal_staff_access()
returns table (allowed boolean, portals text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_portals text[];
begin
  v_email := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));

  if not public.portal_email_allowed(v_email) then
    return query select false, array[]::text[];
    return;
  end if;

  select array_agg(t.portal order by t.rank, t.portal)
    into v_portals
    from (
      select distinct p.portal,
             case when p.portal = 'main' then 0 else 1 end as rank
        from public.portal_allowed_portals p
       where lower(p.email) = v_email
    ) t;

  -- Projects that have not run the grant seed yet fall back to the old
  -- single-branch column: a null branch meant the main portal.
  if v_portals is null then
    select array_agg(case when lower(btrim(coalesce(a.branch, ''))) in
                         ('exclusive1', 'langnuong1980s', 'bodevegetarian')
                       then lower(btrim(a.branch))
                       else 'main' end)
      into v_portals
      from public.portal_allowed_emails a
     where lower(a.email) = v_email;
  end if;

  return query select true, coalesce(v_portals, array['main']::text[]);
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
  v_portals text[];
  v_main boolean;
begin
  select a.allowed, a.portals into v_allowed, v_portals from public.portal_staff_access() a;
  if not coalesce(v_allowed, false) then
    raise exception 'Not authorized';
  end if;

  -- Main-portal staff can read any branch or all of them. Shop-only staff are
  -- pinned to one of their own shops, whatever p_branch asks for.
  v_main := 'main' = any(v_portals);
  if not v_main then
    if p_branch is null or not (p_branch = any(v_portals)) then
      select q into p_branch from unnest(v_portals) q where q <> 'main' order by q limit 1;
    end if;
    if p_branch is null then
      raise exception 'Not authorized';
    end if;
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

-- To give a staff member one shop's portal, add a grant. Shop values are
-- exclusive1 (BBQ & Exclusive), langnuong1980s and bodevegetarian.
-- insert into public.portal_allowed_portals (email, portal)
-- values ('bbq-staff@example.com', 'exclusive1')
-- on conflict do nothing;

-- To link one account to several portals (the pages then show a switcher):
-- insert into public.portal_allowed_portals (email, portal) values
--   ('manager@example.com', 'main'),
--   ('manager@example.com', 'bodevegetarian')
-- on conflict do nothing;

-- To remove one portal from an email:
-- delete from public.portal_allowed_portals
--  where lower(email) = lower('manager@example.com') and portal = 'bodevegetarian';

-- To remove access completely:
-- delete from public.portal_allowed_portals where lower(email) = lower('staff@example.com');
-- delete from public.portal_allowed_emails where lower(email) = lower('staff@example.com');

-- Seed the new grants table from the old single-branch column the first time.
do $$
begin
  if not exists (select 1 from public.portal_allowed_portals) then
    insert into public.portal_allowed_portals (email, portal)
    select lower(btrim(a.email)),
           case when lower(btrim(coalesce(a.branch, ''))) in
                     ('exclusive1', 'langnuong1980s', 'bodevegetarian')
                then lower(btrim(a.branch))
                else 'main'
           end
      from public.portal_allowed_emails a
    on conflict do nothing;
  end if;
end;
$$;
