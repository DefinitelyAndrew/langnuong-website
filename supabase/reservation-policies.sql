-- Reservation booking window, enforced on every write.
-- Run this after reservations.sql. It applies to every path that creates or
-- moves a booking (the booking page RPCs, the reschedule RPC and any manual SQL),
-- because it sits on the table itself.
--
-- Rules:
--   * the slot must be inside the branch's opening hours;
--   * the slot must be more than 1 hour before closing time.

create or replace function public.enforce_reservation_booking_window()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open int;
  v_close int;
  v_last int;  -- closing time minus the 1-hour cutoff
  v_slot int;
begin
  if new.branch is null
     or new.branch not in ('exclusive1', 'langnuong1980s', 'bodevegetarian')
     or new.reserved_time is null
     or new.reserved_time !~ '^([01][0-9]|2[0-3]):(00|30)$' then
    return new;
  end if;

  -- Only check when the slot or branch is being set/changed, so unrelated
  -- updates (status, notes) never fail because of an old booking.
  if tg_op = 'UPDATE'
     and (new.reserved_date, new.reserved_time, new.branch)
         is not distinct from (old.reserved_date, old.reserved_time, old.branch) then
    return new;
  end if;

  v_slot := (split_part(new.reserved_time, ':', 1)::int * 60)
            + split_part(new.reserved_time, ':', 2)::int;
  if new.branch = 'exclusive1' then
    v_open := 15 * 60; v_close := 6 * 60;
  else
    v_open := 10 * 60; v_close := 22 * 60;
  end if;

  -- Wrap the cutoff for venues that close after midnight (15:00-06:00).
  v_last := (v_close - 60 + 1440) % 1440;
  if v_close <= v_open then
    if not (v_slot >= v_open or v_slot < v_last) then
      raise exception 'Reservation time is outside opening hours';
    end if;
  else
    if not (v_slot >= v_open and v_slot < v_last) then
      raise exception 'Reservation time is outside opening hours';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_reservation_booking_window() from public, anon, authenticated;

drop trigger if exists reservations_booking_window on public.reservations;
create trigger reservations_booking_window
  before insert or update of reserved_date, reserved_time, branch
  on public.reservations
  for each row
  execute function public.enforce_reservation_booking_window();
