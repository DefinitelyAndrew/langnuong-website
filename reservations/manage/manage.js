// Shared logic for /reservations/manage/*.html — look up one reservation by its
// manage token, then cancel or move it. Every action is scoped to that single row.
(function () {
  const cfg = window.RESERVATION_CONFIG || {};
  const SUPABASE_URL = cfg.SUPABASE_URL || 'https://egggnxmzxbqdsqqlnvig.supabase.co';
  const SUPABASE_KEY = cfg.SUPABASE_KEY || 'sb_publishable_jostM0x7NIGiLikFjVHLwA_I_x0IpS8';
  const CONTACT_PHONE = cfg.CONTACT_PHONE || '9632 6039';
  const VENUE_NAME = cfg.VENUE_NAME || 'Lang Nuong Vietnam BBQ & Exclusive';
  const VENUE_ADDRESS = cfg.VENUE_ADDRESS || '271 Jalan Besar Road, Singapore 208941';
  const BRANCHES = window.RESERVATION_BRANCHES || {};
  // Moving a booking closes 1 hour 30 minutes before its reserved time, and any
  // new slot must also be at least 1 hour 30 minutes away.
  const MIN_LEAD_HOURS = 1.5;
  const RESCHEDULE_CUTOFF_HOURS = 1.5;
  // A moved booking also has to start more than an hour before closing.
  const BOOKING_CUTOFF_MINUTES = 60;
  const BOOKING_WINDOW_MONTHS = 6;

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function toMinutes(hhmm) {
    const parts = String(hhmm || '00:00').split(':');
    return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
  }
  function slotTimes(branchId) {
    const branch = Object.prototype.hasOwnProperty.call(BRANCHES, branchId) ? BRANCHES[branchId] : null;
    const openMin = branch && branch.openTime ? toMinutes(branch.openTime) : 0;
    const closeMin = branch && branch.closeTime ? toMinutes(branch.closeTime) : 24 * 60;
    const totalMinutes = ((closeMin - openMin + 1440) % 1440) || 1440;
    const slotCount = Math.floor(totalMinutes / 30);
    if (!slotCount) {
      return Array.from({ length: 48 }, (_, i) => {
        const minutes = i * 30;
        return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
      });
    }
    const out = [];
    for (let k = 0; k < slotCount; k++) {
      const minutes = (openMin + k * 30) % 1440;
      const untilClose = ((closeMin - minutes + 1440) % 1440) || 1440;
      if (untilClose <= BOOKING_CUTOFF_MINUTES) continue;
      out.push(String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0'));
    }
    return out;
  }
  function SLOT_TIMES_FOR(branchId) { return slotTimes(branchId); }

  let client = null;
  let current = null;

  function $(id) { return document.getElementById(id); }
  function show(id) { $(id).hidden = false; }
  function hide(id) { $(id).hidden = true; }

  function token() {
    return (new URLSearchParams(window.location.search).get('t') || '').trim();
  }

  function getClient() {
    if (client) return client;
    if (!window.supabase || !window.supabase.createClient) return null;
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    return client;
  }

  function setError(id, message) { $(id).textContent = message || ''; }

  function isoDate(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function parseIsoDate(value) {
    const parts = value.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function slotDateTime(dateValue, time) {
    const date = typeof dateValue === 'string' ? parseIsoDate(dateValue) : dateValue;
    const [hour, minute] = time.split(':').map(Number);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, 0, 0);
  }

  function hoursFromNow(dateValue, time) {
    return (slotDateTime(dateValue, time).getTime() - Date.now()) / 3600000;
  }

  function isSlotBookable(dateValue, time) {
    return hoursFromNow(dateValue, time) >= MIN_LEAD_HOURS;
  }

  function leadText(hours) {
    const whole = Math.floor(hours);
    const minutes = Math.round((hours - whole) * 60);
    const parts = [];
    if (whole) parts.push(whole + (whole === 1 ? ' hour' : ' hours'));
    if (minutes) parts.push(minutes + (minutes === 1 ? ' minute' : ' minutes'));
    return parts.join(' ') || '0 minutes';
  }

  function bookableTimes(dateValue) {
    const branchId = current && current.branch;
    return slotTimes(branchId).filter(t => isSlotBookable(dateValue, t));
  }

  function formatWhen(dateValue, time) {
    const date = parseIsoDate(dateValue);
    return DAYS[date.getDay()] + ', ' + date.getDate() + ' ' + MONTHS[date.getMonth()] + ' ' + date.getFullYear() + ' · ' + time;
  }

  function addToCalendar(row, provider) {
    if (!window.ReservationCalendar) return;
    if (window.ReservationCalendar.addToCalendar) {
      window.ReservationCalendar.addToCalendar(row, provider);
    } else {
      window.ReservationCalendar.download(row);
    }
  }

  function branchFor(row) {
    const branch = Object.prototype.hasOwnProperty.call(BRANCHES, row.branch)
      ? BRANCHES[row.branch]
      : null;
    return branch || {
      address: VENUE_ADDRESS,
      phone: CONTACT_PHONE
    };
  }

  function renderSummary(row) {
    const branch = branchFor(row);
    $('summaryRef').textContent = row.reference;
    $('summaryWhen').textContent = row.reserved_label && row.reserved_label.trim()
      ? row.reserved_label + ' · ' + row.reserved_time
      : formatWhen(row.reserved_date, row.reserved_time);
    $('summaryGuests').textContent = row.guests + (row.guests === 1 ? ' guest' : ' guests');
    $('summaryWhere').textContent = branch.address;
    document.querySelectorAll('[data-contact-phone]').forEach(function (element) {
      element.textContent = branch.phone;
    });
    if ($('summaryName')) $('summaryName').textContent = row.guest_name;
  }

  function load() {
    const value = token();
    hide('loading');
    if (!value) { show('notFound'); return Promise.resolve(null); }

    const sb = getClient();
    if (!sb) {
      show('notFound');
      setError('error', 'We could not reach the booking system. Please call ' + CONTACT_PHONE + '.');
      return Promise.resolve(null);
    }

    return sb.rpc('reservation_get', { p_token: value }).then(function (result) {
      if (result.error || !result.data) { show('notFound'); return null; }
      current = result.data;
      renderSummary(current);
      if (current.status === 'cancelled') { show('closed'); return current; }
      show('summary');
      return current;
    });
  }

  function mountCancelPage() {
    load().then(function (row) {
      if (!row) return;
      if (row.status === 'cancelled') return;
      show('actions');

      $('cancelBtn').addEventListener('click', async function () {
        const button = this;
        button.disabled = true;
        button.textContent = 'Cancelling…';
        setError('error', '');
        const result = await getClient().rpc('reservation_cancel', { p_token: token() });
        button.disabled = false;
        button.textContent = 'Cancel this reservation';

        if (result.error) { setError('error', result.error.message); return; }
        if (result.data === 'cancelled') {
          hide('summary');
          hide('actions');
          show('done');
          return;
        }
        const messages = {
          already_cancelled: 'This reservation has already been cancelled.',
          in_past: 'This reservation is in the past, so it cannot be cancelled online. Please call us.',
          not_found: 'We could not find this reservation.'
        };
        setError('error', messages[result.data] || 'We could not cancel this reservation. Please call ' + branchFor(row).phone + '.');
      });
    });
  }

  function mountReschedulePage() {
    load().then(function (row) {
      if (!row) return;
      if (row.status === 'cancelled') return;
      if (hoursFromNow(row.reserved_date, row.reserved_time) < RESCHEDULE_CUTOFF_HOURS) {
        show('tooLate');
        return;
      }
      show('actions');

      const dateInput = $('newDate');
      const timeSelect = $('newTime');
      const saveBtn = $('saveBtn');
      const calendarGrid = $('calGrid');
      const monthLabel = $('calMonth');
      const prevBtn = $('calPrev');
      const nextBtn = $('calNext');
      const selectedNote = $('calSelected');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const minDate = today;
      const maxDate = new Date(today.getFullYear(), today.getMonth() + BOOKING_WINDOW_MONTHS, today.getDate());

      let selectedDate = row.reserved_date || isoDate(minDate);
      if (parseIsoDate(selectedDate) < minDate || parseIsoDate(selectedDate) > maxDate) {
        selectedDate = isoDate(minDate);
      }
      dateInput.value = selectedDate;

      let viewYear = parseIsoDate(selectedDate).getFullYear();
      let viewMonth = parseIsoDate(selectedDate).getMonth();

      function dayHasTimes(date) {
        return bookableTimes(isoDate(date)).length > 0;
      }

      function dateLabel(value) {
        const date = parseIsoDate(value);
        return DAYS[date.getDay()] + ', ' + date.getDate() + ' ' + MONTHS[date.getMonth()] + ' ' + date.getFullYear();
      }

      function renderCalendar() {
        monthLabel.textContent = MONTHS[viewMonth] + ' ' + viewYear;
        prevBtn.disabled = viewYear === minDate.getFullYear() && viewMonth === minDate.getMonth();
        nextBtn.disabled = viewYear === maxDate.getFullYear() && viewMonth === maxDate.getMonth();

        calendarGrid.innerHTML = '';
        const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

        for (let blank = 0; blank < firstWeekday; blank++) {
          const spacer = document.createElement('span');
          spacer.className = 'cal-spacer';
          spacer.setAttribute('aria-hidden', 'true');
          calendarGrid.appendChild(spacer);
        }

        for (let day = 1; day <= daysInMonth; day++) {
          const date = new Date(viewYear, viewMonth, day);
          const value = isoDate(date);
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'cal-day';
          button.textContent = String(day);
          button.setAttribute('aria-label', dateLabel(value));
          button.setAttribute('aria-pressed', value === selectedDate ? 'true' : 'false');
          if (value === selectedDate) button.classList.add('is-selected');
          if (value === isoDate(today)) button.classList.add('is-today');
          if (date < minDate || date > maxDate || !dayHasTimes(date)) button.disabled = true;
          button.addEventListener('click', function () { selectDate(value); });
          calendarGrid.appendChild(button);
        }
      }

      function selectDate(value) {
        selectedDate = value;
        dateInput.value = value;
        const date = parseIsoDate(value);
        viewYear = date.getFullYear();
        viewMonth = date.getMonth();
        selectedNote.textContent = dateLabel(value);
        renderCalendar();
        refreshTimes();
      }

      prevBtn.addEventListener('click', function () {
        viewMonth -= 1;
        if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
        renderCalendar();
      });

      nextBtn.addEventListener('click', function () {
        viewMonth += 1;
        if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
        renderCalendar();
      });

      function refreshTimes() {
        const value = dateInput.value;
        const previous = timeSelect.value;
        const times = value ? bookableTimes(value) : [];
        timeSelect.innerHTML = '';
        times.forEach(function (t) {
          const option = document.createElement('option');
          option.value = t;
          option.textContent = t;
          timeSelect.appendChild(option);
        });
        if (row.reserved_date === value && times.indexOf(row.reserved_time) >= 0) {
          timeSelect.value = row.reserved_time;
        } else if (times.indexOf(previous) >= 0) {
          timeSelect.value = previous;
        }
        const nothing = times.length === 0;
        timeSelect.disabled = nothing;
        saveBtn.disabled = nothing;
        $('slotNotice').textContent = nothing
          ? 'No timeslots available on that date. Please pick another day.'
          : times.length + (times.length === 1 ? ' timeslot available.' : ' timeslots available.');
      }

      selectedNote.textContent = dateLabel(selectedDate);
      renderCalendar();
      refreshTimes();

      let calendarRow = row;
      $('calendarActions').addEventListener('click', event => {
        const button = event.target.closest('[data-calendar-provider]');
        if (button) addToCalendar(calendarRow, button.dataset.calendarProvider);
      });

      saveBtn.addEventListener('click', async function () {
        const date = dateInput.value;
        const time = timeSelect.value;
        if (!date || !time) { setError('error', 'Pick a date and time first.'); return; }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        setError('error', '');
        const result = await getClient().rpc('reservation_reschedule', { p_token: token(), p_date: date, p_time: time });
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save new time';

        if (result.error) { setError('error', result.error.message); return; }
        if (result.data === 'rescheduled') {
          hide('summary');
          hide('actions');
          calendarRow = Object.assign({}, row, { reserved_date: date, reserved_time: time });
          $('doneWhen').textContent = formatWhen(date, time);
          show('done');
          return;
        }
        const messages = {
          too_soon: 'That time is less than ' + leadText(MIN_LEAD_HOURS) + ' away. Please pick a later slot.',
          too_late: 'This booking starts in less than ' + leadText(RESCHEDULE_CUTOFF_HOURS) + ', so it can no longer be moved online. Please call us.',
          cancelled: 'This reservation has been cancelled, so it cannot be moved.',
          not_found: 'We could not find this reservation.',
          invalid_time: 'That time is not valid.'
        };
        setError('error', messages[result.data] || 'We could not move this reservation. Please call ' + branchFor(row).phone + '.');
      });
    });
  }

  window.Manage = {
    mountCancelPage: mountCancelPage,
    mountReschedulePage: mountReschedulePage,
    calendarFile: function (row) { return window.ReservationCalendar.build(row); },
    formatWhen: formatWhen,
    bookableTimes: bookableTimes,
    isoDate: isoDate,
    venue: { name: VENUE_NAME, address: VENUE_ADDRESS }
  };
})();
