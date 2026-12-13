/**
 * Model.gs — pure bulletin logic. No Google services are used here, so this
 * file can be unit-tested outside Apps Script (see test/run.js).
 * Dates are always plain 'yyyy-MM-dd' strings to avoid time-zone surprises.
 */

var BULLETIN_HEADER_LABELS = ['presiding', 'conducting', 'chorister', 'music director',
  'organist', 'accompanist', 'pianist', 'prelude', 'prelude musician'];
var BULLETIN_SKIP_LABELS = ['speaker assignment', 'topic', 'theme'];
var BULLETIN_BLANK_VALUES = ['', 'n/a', 'na', 'none', '-', '--'];

var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function normLabel(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[.:#]/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanValue(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
}

function isBlankValue(v) {
  return BULLETIN_BLANK_VALUES.indexOf(cleanValue(v).toLowerCase()) !== -1;
}

/**
 * False for prayer entries that are placeholders rather than a person: blank, "TBD", "TBA",
 * "?", "(TRW)", "Pending", "To be assigned", a short all-caps code, and the like.
 */
function looksLikeName_(v) {
  var s = cleanValue(v);
  if (isBlankValue(s) || !/[A-Za-z]/.test(s)) return false;
  if (/^[(\[].*[)\]]$/.test(s)) return false; // "(TRW)", "[ask Bro. X]"
  var t = s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  var compact = t.replace(/ /g, ''); // "T.B.D." -> "tbd"
  if (/^(tbd|tba|tbc|tbt|pending|unassigned|open|needed|need|none|unknown|ask|someone|volunteer|byinvitation)$/.test(compact) ||
      /^to be (determined|announced|assigned|confirmed)/.test(t)) return false;
  if (/^[A-Z]{2,4}\.?$/.test(s)) return false; // "TBD", "TRW": codes, not names
  return true;
}

/** "286. Oh, What Songs of the Heart" -> {number:'286', title:'Oh, What Songs of the Heart'} */
function parseHymn(v, hymnTitles) {
  var m = cleanValue(v).match(/^#?\s*(\d{1,4})\s*[.:)\-–—]?\s*(.*)$/);
  if (!m) return null;
  var title = m[2].replace(/^["“']+|["”']+$/g, '').trim();
  if (!title && hymnTitles) title = hymnTitles[m[1]] || '';
  return { number: m[1], title: title };
}

/** Gospel Library link for a hymn number (opens in the app on phones), or '' if unknown. */
function hymnUrl(number) {
  var links = typeof HYMN_LINKS === 'undefined' ? {} : HYMN_LINKS;
  var p = links[String(number).replace(/^0+/, '')];
  if (!p) return '';
  var book = p.charAt(0) === 'h' ? 'music/hymns-for-home-and-church/' : 'manual/hymns/';
  return 'https://www.churchofjesuschrist.org/study/' + book + p.slice(2) + '?lang=eng';
}

function hymnLabel_(L) {
  if (/sac/.test(L)) return 'Sacrament Hymn';
  if (/clos/.test(L)) return 'Closing Hymn';
  if (/^op|open/.test(L)) return 'Opening Hymn';
  if (/int|rest|music/.test(L)) return 'Intermediate Hymn';
  return null;
}

function isIntermediate_(L) {
  return /int|rest|music/.test(L) && !/sac|clos|^op|open/.test(L);
}

function speakerLabel_(L) {
  if (/youth/.test(L)) return 'Youth Speaker';
  if (/primary/.test(L)) return 'Primary Speaker';
  return 'Speaker';
}

/**
 * Turns the label/value rows of the "Current Week" tab into a bulletin agenda.
 * rows: [[label, value], ...] in the order they appear on the sheet.
 * Returns {header:[{label,value}], topic, isFastSunday, items:[...]} where each item is
 *   {type:'hymn', label, number, title} | {type:'person', label, value} |
 *   {type:'music', label, value}        | {type:'section', text}
 */
function buildAgenda(rows, opts) {
  opts = opts || {};
  var header = [];
  var items = [];
  var topic = '';
  var label, L, value, i;

  for (i = 0; i < rows.length; i++) {
    if (normLabel(rows[i][0]) === 'topic') topic = cleanValue(rows[i][1]);
  }
  var isFast = /testimon/i.test(topic) || rows.some(function (r) {
    return /fast sunday/i.test(cleanValue(r[1]));
  });

  if (opts.presiding) header.push({ label: 'Presiding', value: cleanValue(opts.presiding) });

  var testimoniesAdded = false;
  function addTestimonies() {
    if (!testimoniesAdded) items.push({ type: 'section', text: 'Bearing of Testimonies' });
    testimoniesAdded = true;
  }

  for (i = 0; i < rows.length; i++) {
    label = cleanValue(rows[i][0]);
    L = normLabel(label);
    value = cleanValue(rows[i][1]);
    if (!L || BULLETIN_SKIP_LABELS.indexOf(L) !== -1) continue;

    if (BULLETIN_HEADER_LABELS.indexOf(L) !== -1) {
      if (!isBlankValue(value) && !(L === 'presiding' && opts.presiding)) {
        header.push({ label: /prelude/.test(L) ? 'Prelude' : label, value: value });
      }
      continue;
    }

    if (/speaker|adult|talk|testimon/.test(L)) {
      if (isFast) { addTestimonies(); continue; }
      if (isBlankValue(value)) continue;
      items.push({ type: 'person', label: speakerLabel_(L), value: value });
      continue;
    }

    if (/hymn|music/.test(L)) {
      if (isBlankValue(value)) continue;
      if (isFast && isIntermediate_(L)) continue;
      var h = parseHymn(value, opts.hymnTitles);
      if (h) {
        items.push({ type: 'hymn', label: hymnLabel_(L) || label, number: h.number, title: h.title,
          url: hymnUrl(h.number) });
      } else {
        items.push({ type: 'music', label: isIntermediate_(L) ? 'Musical Number' : label, value: value });
      }
      if (/sac/.test(L)) items.push({ type: 'section', text: 'Administration of the Sacrament' });
      continue;
    }

    var isPrayer = /invocation|benediction|prayer/.test(L);
    if (isPrayer && !looksLikeName_(value)) value = 'By Invitation';
    if (isBlankValue(value)) continue;
    items.push({ type: 'person', label: label, value: value });
    if (/invocation|opening prayer/.test(L)) {
      items.push({ type: 'section', text: 'Ward & Stake Business' });
    }
  }

  // Fast Sunday with no speaker rows on the sheet: testimonies go before the closing hymn.
  if (isFast && !testimoniesAdded) {
    var at = items.length;
    for (i = 0; i < items.length; i++) {
      if (items[i].label === 'Closing Hymn') { at = i; break; }
    }
    items.splice(at, 0, { type: 'section', text: 'Bearing of Testimonies' });
  }

  // Nothing scheduled (e.g. Stake or General Conference): show the topic as a notice.
  var hasProgram = items.some(function (it) { return it.type !== 'section'; });
  if (!hasProgram && topic) items = [{ type: 'section', text: topic }];

  return { header: header, topic: topic, isFastSunday: isFast, items: items };
}

/** True if this announcement belongs in the bulletin for the given Sunday (rules below). */
function isAnnouncementActive(a, sundayYmd) {
  if (cleanValue(a.status).toLowerCase() !== 'approved') return false;
  if (!cleanValue(a.title) && !cleanValue(a.details)) return false;
  var through = a.runThrough || a.eventDate || '';
  if (a.runFrom && sundayYmd < a.runFrom) return false;
  if (through && sundayYmd > through) return false;
  if (a.eventDate && a.eventDate < sundayYmd) return false;
  return true;
}

/**
 * Picks the announcements to show for a given Sunday.
 * Each row: {status, order, title, details, eventDate, runFrom, runThrough, contact}
 * Rules: must be Approved; Run From/Run Through bound the Sundays it appears;
 * a blank Run Through falls back to the Event Date; events already past are hidden.
 */
function selectAnnouncements(rows, sundayYmd) {
  var picked = rows.filter(function (a) { return isAnnouncementActive(a, sundayYmd); });
  // Chronological: soonest event first, undated items last. On the same date, earlier
  // start times come first (untimed/all-day items lead). Order only breaks the remaining
  // ties (same date and time, or among undated items).
  picked.sort(function (a, b) {
    var ea = a.eventDate || '9999', eb = b.eventDate || '9999';
    if (ea !== eb) return ea < eb ? -1 : 1;
    var ta = sortTime_(a.startTime), tb = sortTime_(b.startTime);
    if (ta !== tb) return ta < tb ? -1 : 1;
    var oa = a.order === '' || a.order == null ? Infinity : Number(a.order);
    var ob = b.order === '' || b.order == null ? Infinity : Number(b.order);
    if (oa !== ob) return oa - ob;
    return cleanValue(a.title) < cleanValue(b.title) ? -1 : 1;
  });
  return picked.map(function (a) {
    return {
      title: cleanValue(a.title),
      details: String(a.details == null ? '' : a.details).trim(),
      when: a.eventDate ? formatYmd(a.eventDate, 'long') + (timeRange(a.startTime, a.endTime) ? ' · ' + timeRange(a.startTime, a.endTime) : '') : '',
      contact: cleanValue(a.contact),
      link: cleanLink(a.link) || '',
    };
  });
}

/** "09:00" from "9:00" or "09:00" so times sort as text; '' if there is no time. */
function sortTime_(t) {
  var m = String(t == null ? '' : t).match(/^(\d{1,2}):(\d{2})/);
  return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}

/**
 * A web link for an announcement: "signupgenius.com/x" -> "https://signupgenius.com/x".
 * Returns '' for blank, and null if it isn't a web address (so the caller can complain).
 */
function cleanLink(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s; // no scheme typed
  // http(s) only, no spaces, and a host with a dot ("calendar.app.google", "forms.gle").
  if (!/^https?:[/][/][^\s/?#]+\.[^\s/?#]+([/?#]\S*)?$/i.test(s)) return null;
  return s.slice(0, 500);
}

function ymdParts_(ymd) {
  var m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** 'long' -> "Saturday, October 17"; 'full' -> "Sunday, October 11, 2026"; 'short' -> "Sat, Oct 17" */
function formatYmd(ymd, style) {
  var p = ymdParts_(ymd);
  if (!p) return String(ymd || '');
  var dow = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  if (style === 'short') return DAY_NAMES[dow].slice(0, 3) + ', ' + MONTH_NAMES[p[1] - 1].slice(0, 3) + ' ' + p[2];
  var s = DAY_NAMES[dow] + ', ' + MONTH_NAMES[p[1] - 1] + ' ' + p[2];
  return style === 'full' ? s + ', ' + p[0] : s;
}

/**
 * The Sunday schedule as separate lines: the "Sunday Schedule" setting (one class per line,
 * split on new lines or ";") or, when that is blank, "Classes <time>"; then sacrament meeting.
 */
function scheduleLines(schedule, classesTime, meetingTime) {
  var lines = String(schedule == null ? '' : schedule).split(/\r?\n|;/).map(cleanValue).filter(String);
  if (!lines.length && cleanValue(classesTime)) lines.push('Classes ' + cleanValue(classesTime));
  if (cleanValue(meetingTime)) lines.push('Sacrament Meeting ' + cleanValue(meetingTime));
  return lines;
}

/** "Classes 10:00 AM  ·  Sacrament Meeting 11:15 AM" (either part may be blank). */
function scheduleLine(classesTime, meetingTime) {
  return [classesTime ? 'Classes ' + cleanValue(classesTime) : '',
    meetingTime ? 'Sacrament Meeting ' + cleanValue(meetingTime) : ''].filter(String).join('  ·  ');
}

/**
 * Stop date to store for a new submission: the one they chose; else none when an event date
 * will end it; else the first Sunday it runs, so one-off notices don't linger. (Clearing the
 * stop date later on the admin page makes an announcement run until archived.)
 */
function defaultRunThrough(runFrom, runThrough, eventDate, comingSunday) {
  if (runThrough || eventDate) return runThrough || '';
  return nextSundayYmd(runFrom || comingSunday);
}

/** The coming Sunday (today if today is Sunday). */
function nextSundayYmd(todayYmd) {
  var p = ymdParts_(todayYmd);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7);
  return d.toISOString().slice(0, 10);
}

/** "2026-11-01" plus 3 months -> "2027-02-01" (clamped to the month's last day: Nov 30 + 3 -> Feb 28). */
function addMonthsYmd(ymd, months) {
  var p = ymdParts_(ymd);
  var target = new Date(Date.UTC(p[0], p[1] - 1 + months, 1));
  var last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(p[2], last));
  return target.toISOString().slice(0, 10);
}

/**
 * Ward-website activities to add on publish: those starting on or before `untilYmd` that aren't
 * already in the sheet. `existing` is the sheet's rows ({source, title, eventDate}); an activity
 * counts as present if its feed id is in Source, or a row has the same title and date (someone
 * typed it in by hand).
 */
function newWardEvents(events, existing, untilYmd) {
  var ids = {}, keys = {};
  function key(title, ymd) { return cleanValue(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + '|' + ymd; }
  (existing || []).forEach(function (a) {
    if (a.source) ids[String(a.source)] = true;
    if (a.eventDate) keys[key(a.title, a.eventDate)] = true;
  });
  return (events || []).filter(function (e) {
    var ymd = String(e.start).slice(0, 10);
    if (ymd > untilYmd || ids[e.id] || keys[key(e.name, ymd)]) return false;
    keys[key(e.name, ymd)] = true; // the feed itself can list one activity twice
    return true;
  });
}

/* ----------------------------------------------------- ward website activities */
/*
 * The ward's page on local.churchofjesuschrist.org loads its activity list from an
 * unofficial JSON feed (a Yext "unit event details" document). These helpers turn that
 * feed into a simple list; if the Church changes it, the admin page just reports that
 * the list couldn't be loaded.
 */

var AUDIENCE_LABELS = {
  'EVERYONE': 'Everyone', 'WOMEN': 'Women', 'MEN': 'Men',
  'GIRLS_(11+)': 'Youth girls', 'BOYS_(11+)': 'Youth boys',
  'SINGLE_ADULT_(18-30)': 'Young single adults', 'SINGLE_ADULT_(31+)': 'Single adults 31+',
};

/** Upcoming scheduled activities from the feed, ward first then stake, sorted by start time. */
function wardFeedEvents(feed, todayYmd) {
  var doc = feed && feed.response && feed.response.docs && feed.response.docs[0];
  if (!doc) throw new Error('The ward website feed had no unit data.');
  var out = [];
  var seen = {};
  function take(list, source) {
    (list || []).forEach(function (e) {
      var start = String((e.time && e.time.start) || '');
      if (e.c_eventStatus !== 'SCHEDULED' || !start || start.slice(0, 10) < todayYmd) return;
      var dupe = cleanValue(e.name).toLowerCase() + '|' + start;
      if (seen[dupe]) return;
      seen[dupe] = true;
      var addr = e.address || {};
      out.push({
        id: String(e.id),
        source: source,
        name: cleanValue(e.name),
        start: start,
        end: String((e.time && e.time.end) || ''),
        allDay: !!e.c_isAllDayEvent,
        audience: (e.c_audienceCategory || []).map(function (a) {
          return AUDIENCE_LABELS[a] || String(a).toLowerCase().replace(/_/g, ' ');
        }).join(', '),
        description: String(e.description || '').trim(),
        where: [addr.line1, addr.city].filter(Boolean).join(', '),
        url: String(e.c_eventPagesURL || ''),
      });
    });
  }
  take(doc.c_linkedEvents, 'Ward');
  (doc.c_unitParent || []).forEach(function (p) { take(p.c_linkedEvents, 'Stake'); });
  out.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
  return out;
}

/** "7:00 PM" from "2026-10-28T19:00". */
function clockTime(isoLocal) {
  var m = String(isoLocal).match(/T(\d{2}):(\d{2})/);
  return m ? timeLabel(m[1] + ':' + m[2]) : '';
}

/** "7:00 PM" from "19:00" (or "" if it isn't a time). */
function timeLabel(hhmm) {
  var m = String(hhmm == null ? '' : hhmm).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  var h = Number(m[1]);
  return (h % 12 || 12) + ':' + m[2] + ' ' + (h < 12 ? 'AM' : 'PM');
}

/** "7:00 PM – 8:30 PM", "7:00 PM", or "" for an announcement's optional From/To times. */
function timeRange(start, end) {
  var a = timeLabel(start), b = timeLabel(end);
  if (!a) return '';
  return b && b !== a ? a + ' – ' + b : a;
}

/** When/where lines plus the description, ready for an announcement's Details. */
function eventAnnouncementDetails(ev) {
  var lines = [];
  if (ev.allDay) lines.push('All day');
  if (ev.where) lines.push('Where: ' + ev.where);
  if (ev.audience && ev.audience !== 'Everyone') lines.push('For: ' + ev.audience);
  if (ev.description) lines.push('', ev.description);
  return lines.join(String.fromCharCode(10)).slice(0, 1500);
}

/** Start/end "HH:mm" for a feed activity (blank for all-day or multi-day ones). */
function eventTimes(ev) {
  if (ev.allDay) return { start: '', end: '' };
  var start = String(ev.start).slice(11, 16);
  var end = ev.end && ev.end.slice(0, 10) === ev.start.slice(0, 10) ? String(ev.end).slice(11, 16) : '';
  return { start: start, end: end };
}
