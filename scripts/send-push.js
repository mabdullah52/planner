// Niyyah background push: checks prayer times and task reminders against the
// current time and sends a web-push notification when one is due, even if
// the app itself is fully closed. Runs on a GitHub Actions cron schedule.
//
// This is best-effort, not an exact-second alarm: the cron this runs on
// fires at most every 5 minutes (GitHub's own minimum), and GitHub does not
// guarantee scheduled workflows fire exactly on time -- a few minutes of
// slack either side of a prayer or reminder time is normal. The app's own
// in-page alarm (Settings > Prayer alarms) is still the precise one whenever
// the app happens to be open; this covers the rest of the time.
'use strict';
const webpush = require('web-push');
const fs = require('fs');
const path = require('path');

const GIST_ID = process.env.SYNC_GIST_ID;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:abdullahasimnaawaz@gmail.com';
const TZ = 'Asia/Karachi';
const STATE_PATH = path.join(__dirname, '..', 'data', 'push-state.json');
// How far back we'll look for a time we might have missed between runs.
// Keep this a bit wider than the cron interval to tolerate GitHub's own
// scheduling slack, without re-firing things we already sent today.
const WINDOW_MIN = 12;

const PRAY = [['fajr', 'Fajr'], ['zuhr', 'Zuhr'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['isha', 'Isha']];

function log(...a) { console.log(new Date().toISOString(), ...a); }

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch (e) { return { sentDay: '', sent: {} }; }
}
function saveState(st) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(st, null, 1) + '\n');
}

function nowInTz() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date());
  const g = (t) => parts.find(p => p.type === t).value;
  return { dateKey: `${g('year')}-${g('month')}-${g('day')}`, hhmm: `${g('hour')}:${g('minute')}` };
}
function minutesOf(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }
// true if `target` (HH:MM) falls within the last WINDOW_MIN minutes up to `now` (HH:MM), same day
function withinWindow(target, now) {
  const t = minutesOf(target), n = minutesOf(now);
  return t <= n && n - t <= WINDOW_MIN;
}

async function fetchGist(id) {
  const r = await fetch(`https://api.github.com/gists/${encodeURIComponent(id)}`, {
    headers: { 'accept': 'application/vnd.github+json', 'user-agent': 'niyyah-push-cron' }
  });
  if (!r.ok) throw new Error(`gist fetch failed: ${r.status}`);
  const g = await r.json();
  const f = (g.files || {})['planner.json'];
  if (!f) throw new Error('planner.json not found in gist');
  let txt = f.content;
  if (f.truncated && f.raw_url) txt = await (await fetch(f.raw_url)).text();
  return JSON.parse(txt);
}

async function fetchPrayerTimes(dateKey, lat, lng) {
  const [y, m, d] = dateKey.split('-');
  const ds = `${d}-${m}-${y}`;
  const url = `https://api.aladhan.com/v1/timings/${ds}?latitude=${lat}&longitude=${lng}&method=1&timezonestring=${encodeURIComponent(TZ)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`aladhan fetch failed: ${r.status}`);
  const j = await r.json();
  const t = j && j.data && j.data.timings;
  if (!t) throw new Error('no timings in aladhan response');
  const slice5 = (s) => String(s || '').slice(0, 5);
  return { fajr: slice5(t.Fajr), zuhr: slice5(t.Dhuhr), asr: slice5(t.Asr), maghrib: slice5(t.Maghrib), isha: slice5(t.Isha) };
}

async function send(sub, payload) {
  await webpush.sendNotification(
    { endpoint: sub.endpoint, keys: sub.keys },
    JSON.stringify(payload)
  );
}

async function main() {
  if (!GIST_ID || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    log('Missing SYNC_GIST_ID / VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY secrets; nothing to do.');
    return;
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const bundle = await fetchGist(GIST_ID);
  const sub = bundle.push;
  if (!sub || !sub.endpoint) { log('No push subscription in the gist yet; nothing to do.'); return; }

  const settingsCol = (bundle.cols || {}).planner || {};
  const settings = settingsCol.settings || Object.values(settingsCol)[0] || {};
  const tasks = Object.values((bundle.cols || {}).tasks || {});

  const { dateKey, hhmm } = nowInTz();
  let state = loadState();
  if (state.sentDay !== dateKey) state = { sentDay: dateKey, sent: {} };

  const toSend = [];

  // ---- prayers ----
  const alarm = settings.alarm || {};
  if (alarm.on && settings.lat != null && settings.lat !== '' && isFinite(+settings.lat)) {
    try {
      const times = await fetchPrayerTimes(dateKey, +settings.lat, +settings.lng);
      const jamaat = settings.jamaat || {};
      for (const [k, n] of PRAY) {
        const enabled = alarm.p ? alarm.p[k] !== false : true;
        if (!enabled) continue;
        const st = times[k];
        if (st && withinWindow(st, hhmm)) {
          const key = `p:${k}`;
          if (!state.sent[key]) toSend.push({ key, title: 'Niyyah', body: `${n} time \u2014 ${st}`, tag: key });
        }
        const jt = jamaat[k];
        if (alarm.jamaat && jt && withinWindow(jt, hhmm)) {
          const key = `pj:${k}`;
          if (!state.sent[key]) toSend.push({ key, title: 'Niyyah', body: `${n} jamaat \u2014 ${jt}`, tag: key });
        }
      }
    } catch (e) { log('prayer time lookup failed:', e.message); }
  }

  // ---- task reminders ----
  for (const t of tasks) {
    if (!t || t.done || !t.remNotif || !t.rem || !t.date) continue;
    const tm = t.start || '23:59';
    const due = new Date(`${t.date}T${tm}:00+05:00`); // Asia/Karachi is fixed UTC+5, no DST
    if (isNaN(due.getTime())) continue;
    const at = new Date(due.getTime() - t.rem * 60000);
    const atKey = `${TZ}`;
    const atParts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at);
    const atHHMM = `${atParts.find(p => p.type === 'hour').value}:${atParts.find(p => p.type === 'minute').value}`;
    const atDateParts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
    const atDateKey = `${atDateParts.find(p => p.type === 'year').value}-${atDateParts.find(p => p.type === 'month').value}-${atDateParts.find(p => p.type === 'day').value}`;
    if (atDateKey !== dateKey) continue;
    if (withinWindow(atHHMM, hhmm)) {
      const key = `t:${t.id}:${t.rem}`;
      if (!state.sent[key]) toSend.push({ key, title: 'Niyyah', body: t.title + (t.start ? ` \u2014 ${t.start}` : ' \u2014 today'), tag: key, url: './#today' });
    }
  }

  if (!toSend.length) { log('Nothing due.'); saveState(state); return; }

  for (const item of toSend) {
    try {
      await send(sub, { title: item.title, body: item.body, tag: item.tag, url: item.url || './' });
      state.sent[item.key] = true;
      log('sent:', item.key, item.body);
    } catch (e) {
      log('send failed for', item.key, e.statusCode || '', e.message);
      // A 404/410 means the subscription is gone (user uninstalled, cleared data, etc).
      // Don't mark as sent so we don't lose it, but don't keep retrying forever either --
      // leave it for the next run; if it keeps failing the endpoint is simply dead.
    }
  }
  saveState(state);
}

main().catch(e => { log('fatal:', e); process.exitCode = 1; });
