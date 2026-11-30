/* Site-wide status notices.
 *
 * Reads the public Statuspage summary and shows any open incident or scheduled
 * maintenance as a card in the bottom-right corner (full width along the bottom
 * on phones). Dismissals are stored per notice: closing a card hides that update
 * until it changes, and "Don't show again" retires that one event for good.
 * Neither choice touches any other incident or maintenance.
 */
(function () {
  var SUMMARY_URL = 'https://langnuong.statuspage.io/api/v2/summary.json';
  var STATUS_PAGE = 'https://langnuong.statuspage.io/';
  var DISMISS_COOKIE = 'ln_status_dismissed';
  var DISMISS_DAYS = 180;
  /* Stored instead of an update signature: never show this event again. */
  var FOREVER = '*';
  var MAX_CARDS = 3;
  var TIME_ZONE = 'Asia/Singapore';
  var TIME_ZONE_LABEL = 'SGT';

  var ICON_INCIDENT =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 21 20H3L12 3.2Z"/>' +
    '<path d="M12 9.4v5"/><circle cx="12" cy="17.2" r=".9" fill="currentColor" stroke="none"/></svg>';
  var ICON_MAINTENANCE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/>' +
    '<path d="M12 11v5.4"/><circle cx="12" cy="7.6" r=".9" fill="currentColor" stroke="none"/></svg>';

  var STYLES =
    '.ln-status-banners{position:fixed;right:20px;bottom:20px;z-index:99990;display:flex;' +
    'flex-direction:column;gap:12px;width:360px;max-width:calc(100vw - 40px);pointer-events:none}' +
    '.ln-status-card{pointer-events:auto;position:relative;display:flex;gap:14px;' +
    'padding:18px 46px 18px 18px;border-radius:10px;color:#fff;' +
    'box-shadow:0 14px 34px rgba(0,0,0,.24);text-align:left}' +
    '.ln-status-card--incident{background:#dd7a1e}' +
    '.ln-status-card--maintenance{background:#3f9fd8}' +
    '.ln-status-icon{flex:0 0 auto;width:24px;height:24px;margin-top:2px;color:#fff}' +
    '.ln-status-icon svg{display:block;width:100%;height:100%;fill:none;stroke:currentColor;' +
    'stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}' +
    '.ln-status-body{min-width:0}' +
    '.ln-status-title{margin:0 0 6px;font-weight:700;font-size:1rem;line-height:1.35;color:#fff}' +
    '.ln-status-meta{margin:0 0 10px;font-size:.9rem;line-height:1.4;color:rgba(255,255,255,.93)}' +
    '.ln-status-actions{margin:0;display:flex;align-items:center;gap:16px;flex-wrap:wrap}' +
    '.ln-status-link{color:#fff;font-weight:700;font-size:.95rem;text-decoration:underline;' +
    'text-underline-offset:2px}' +
    '.ln-status-link:hover{color:#fff}' +
    '.ln-status-mute{background:none;border:0;padding:0;color:#fff;opacity:.9;' +
    'font:inherit;font-size:.82rem;text-decoration:underline;text-underline-offset:2px;' +
    'cursor:pointer}' +
    '.ln-status-mute:hover{opacity:1}' +
    '.ln-status-close{position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;' +
    'border-radius:6px;background:transparent;color:#fff;font:inherit;font-size:1.5rem;' +
    'line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}' +
    '.ln-status-close:hover{background:rgba(255,255,255,.18)}' +
    '.ln-status-link:focus-visible,.ln-status-mute:focus-visible,.ln-status-close:focus-visible' +
    '{outline:2px solid #fff;outline-offset:2px}' +
    '@media (max-width:640px){.ln-status-banners{left:12px;right:12px;bottom:12px;width:auto;' +
    'max-width:none}.ln-status-card{padding:16px 44px 16px 16px}.ln-status-title{font-size:.97rem}}';

  function readCookie(name) {
    var jar;
    try {
      jar = document.cookie ? document.cookie.split('; ') : [];
    } catch (error) {
      return '';
    }
    for (var i = 0; i < jar.length; i++) {
      var eq = jar[i].indexOf('=');
      if (eq < 0) continue;
      if (decodeURIComponent(jar[i].slice(0, eq)) === name) {
        return decodeURIComponent(jar[i].slice(eq + 1));
      }
    }
    return '';
  }

  function writeCookie(name, value, days) {
    var parts = [
      name + '=' + encodeURIComponent(value),
      'path=/',
      'max-age=' + days * 86400,
      'SameSite=Lax'
    ];
    if (window.location.protocol === 'https:') parts.push('Secure');
    try {
      document.cookie = parts.join('; ');
    } catch (error) {
      /* Storage can be unavailable (private mode, blocked cookies): the banner
         still shows, it just cannot remember the dismissal. */
    }
  }

  function readDismissed() {
    try {
      var parsed = JSON.parse(readCookie(DISMISS_COOKIE) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function dismiss(id, signature) {
    var map = readDismissed();
    map[id] = signature;
    var keys = Object.keys(map);
    while (keys.length > 20) {
      delete map[keys.shift()];
    }
    writeCookie(DISMISS_COOKIE, JSON.stringify(map), DISMISS_DAYS);
  }

  function isDismissed(dismissed, notice) {
    var stored = dismissed[notice.id];
    return stored === FOREVER || stored === notice.signature;
  }

  function relativeTime(iso) {
    var then = Date.parse(iso);
    if (isNaN(then)) return '';
    var minutes = Math.round((Date.now() - then) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + (minutes === 1 ? ' minute ago' : ' minutes ago');
    var hours = Math.round(minutes / 60);
    if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    var days = Math.round(hours / 24);
    return days + (days === 1 ? ' day ago' : ' days ago');
  }

  function dateParts(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return null;
    var dateText = new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric'
    }).format(date);
    var timeText = new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false
    }).format(date);
    return { date: dateText, time: timeText };
  }

  function windowText(startIso, endIso) {
    var start = dateParts(startIso);
    if (!start) return '';
    var end = dateParts(endIso);
    if (!end) return start.date + ' at ' + start.time + ' ' + TIME_ZONE_LABEL;
    if (start.date === end.date) {
      return start.date + ' from ' + start.time + ' to ' + end.time + ' ' + TIME_ZONE_LABEL;
    }
    return start.date + ' ' + start.time + ' to ' + end.date + ' ' + end.time + ' ' + TIME_ZONE_LABEL;
  }

  function incidentNotice(incident) {
    var updated = incident.updated_at || incident.created_at;
    var relative = relativeTime(updated);
    return {
      id: 'incident:' + incident.id,
      signature: updated || incident.status || '',
      kind: 'incident',
      title: incident.name,
      meta: relative ? 'Last updated ' + relative : 'In progress'
    };
  }

  function maintenanceNotice(maintenance) {
    var signature = maintenance.updated_at || maintenance.scheduled_for || maintenance.status || '';
    var meta;
    if (maintenance.status === 'in_progress') {
      var end = dateParts(maintenance.scheduled_until);
      meta = 'In progress' + (end ? ' until ' + end.time + ' ' + TIME_ZONE_LABEL : ' now');
    } else {
      meta = windowText(maintenance.scheduled_for, maintenance.scheduled_until) || 'Scheduled';
    }
    return {
      id: 'maintenance:' + maintenance.id,
      signature: signature,
      kind: 'maintenance',
      title: maintenance.name,
      meta: meta
    };
  }

  function collect(data) {
    var notices = [];
    var incidents = data && data.incidents ? data.incidents : [];
    var maintenance = data && data.scheduled_maintenances ? data.scheduled_maintenances : [];
    var i;

    for (i = 0; i < incidents.length; i++) {
      var status = incidents[i].status;
      if (status === 'investigating' || status === 'identified' || status === 'monitoring') {
        notices.push(incidentNotice(incidents[i]));
      }
    }
    for (i = 0; i < maintenance.length; i++) {
      if (maintenance[i].status === 'scheduled' || maintenance[i].status === 'in_progress') {
        notices.push(maintenanceNotice(maintenance[i]));
      }
    }

    var dismissed = readDismissed();
    return notices.filter(function (notice) {
      return !isDismissed(dismissed, notice);
    }).slice(0, MAX_CARDS);
  }

  function card(notice) {
    var article = document.createElement('article');
    article.className = 'ln-status-card ln-status-card--' + notice.kind;
    article.setAttribute('role', 'status');
    article.innerHTML =
      '<span class="ln-status-icon">' +
      (notice.kind === 'maintenance' ? ICON_MAINTENANCE : ICON_INCIDENT) +
      '</span>' +
      '<div class="ln-status-body">' +
      '<p class="ln-status-title"></p>' +
      '<p class="ln-status-meta"></p>' +
      '<p class="ln-status-actions">' +
      '<a class="ln-status-link" target="_blank" rel="noopener noreferrer">View latest updates</a>' +
      '<button type="button" class="ln-status-mute">Don\'t show again</button>' +
      '</p></div>' +
      '<button type="button" class="ln-status-close" aria-label="Dismiss this update">&times;</button>';

    article.querySelector('.ln-status-title').textContent = notice.title;
    article.querySelector('.ln-status-meta').textContent = notice.meta;
    article.querySelector('.ln-status-link').setAttribute('href', STATUS_PAGE);

    article.querySelector('.ln-status-close').addEventListener('click', function () {
      dismiss(notice.id, notice.signature);
      article.remove();
      prune();
    });
    // Only this notice is retired; other incidents and maintenance still show.
    article.querySelector('.ln-status-mute').addEventListener('click', function () {
      dismiss(notice.id, FOREVER);
      article.remove();
      prune();
    });

    return article;
  }

  function prune() {
    var root = document.getElementById('lnStatusBanners');
    if (root && !root.querySelector('.ln-status-card')) root.remove();
  }

  function show(notices) {
    if (!notices.length) return;

    var style = document.createElement('style');
    style.textContent = STYLES;
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.id = 'lnStatusBanners';
    root.className = 'ln-status-banners';
    root.setAttribute('aria-label', 'Service updates');

    for (var i = 0; i < notices.length; i++) {
      root.appendChild(card(notices[i]));
    }
    document.body.appendChild(root);
  }

  function init() {
    // Retire the old site-wide mute: those visitors muted everything at once,
    // which is no longer what the button does.
    try {
      document.cookie = 'ln_status_muted=; max-age=0; path=/';
    } catch (error) {}

    fetch(SUMMARY_URL, { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('status ' + response.status);
        return response.json();
      })
      .then(function (data) {
        show(collect(data));
      })
      .catch(function () {
        /* Status data is optional: never break the page for it. */
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
