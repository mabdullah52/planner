// Niyyah Firebase-account users: server-side license verification and
// background push, run on the same GitHub Actions cron as the Gist-based
// send-push.js. This script is a no-op (and does not touch Gist/local
// users at all) until FIREBASE_SERVICE_ACCOUNT_JSON is configured.
//
// Why this exists: the app's license/trial state must not be something the
// browser can simply declare true to itself. For signed-in (Firestore)
// users, the authoritative `licensed` flag is only ever written here, with
// an admin credential the browser never has -- the client can ask to be
// unlocked (by writing a `licenseRequest` doc) but cannot unlock itself.
'use strict';
const admin = require('firebase-admin');
const webpush = require('web-push');

const SA_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:abdullahasimnaawaz@gmail.com';
const GUMROAD_PRODUCT_ID = 'QZxxDd-7Tr-qPW_R4TZTOA=='; // same public product id embedded in www/index.html
const TZ = 'Asia/Karachi';
const WINDOW_MIN = 12;
const LICENSE_RECHECK_MS = 14 * 864e5; // re-confirm an already-licensed account every 14 days

const PRAY = [['fajr', 'Fajr'], ['zuhr', 'Zuhr'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['isha', 'Isha']];

function log(...a) { console.log(new Date().toISOString(), '[firebase]', ...a); }

function nowInTz() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date());
  const g = (t) => parts.find(p => p.type === t).value;
  return { dateKey: `${g('year')}-${g('month')}-${g('day')}`, hhmm: `${g('hour')}:${g('minute')}` };
}
function minutesOf(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }
function withinWindow(target, now) {
  const t = minutesOf(target), n = minutesOf(now);
  return t <= n && n - t <= WINDOW_MIN;
}

async function verifyGumroad(key) {
  const b = new URLSearchParams({ product_id: GUMROAD_PRODUCT_ID, license_key: key, increment_uses_count: 'false' });
  const r = await fetch('https://api.gumroad.com/v2/licenses/verify', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: b.toString()
  });
  let j = {}; try { j = await r.json(); } catch (e) { /* ignore */ }
  if (!j.success) return { ok: false };
  const p = j.purchase || {};
  if (p.refunded || p.chargebacked || p.disputed) return { ok: false };
  return { ok: true, email: p.email || '' };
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

async function main() {
  if (!SA_JSON) { log('Missing FIREBASE_SERVICE_ACCOUNT_JSON secret; nothing to do.'); return; }
  let sa;
  try { sa = JSON.parse(SA_JSON); } catch (e) { log('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.'); return; }
  admin.initializeApp({ credential: admin.credential.cert(sa) });
  const db = admin.firestore();

  if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const metaSnap = await db.collectionGroup('meta').get();
  const byUid = {};
  metaSnap.forEach(doc => {
    const uid = doc.ref.parent.parent.id;
    (byUid[uid] = byUid[uid] || {})[doc.id] = doc.data();
  });
  const uids = Object.keys(byUid);
  log(`found ${uids.length} account(s)`);

  const { dateKey, hhmm } = nowInTz();

  for (const uid of uids) {
    const meta = byUid[uid];
    const userCol = db.collection('users').doc(uid);

    // ---- license verification (never trust the client's own claim) ----
    try {
      const req = meta.licenseRequest;
      const lic = meta.license;
      const stale = !lic || (lic.checkedAt || 0) < (req && req.at || 0) || (lic.licensed && Date.now() - (lic.checkedAt || 0) > LICENSE_RECHECK_MS);
      if (req && req.key && stale) {
        const r = await verifyGumroad(req.key);
        await userCol.collection('meta').doc('license').set({ licensed: r.ok, email: r.ok ? r.email : null, checkedAt: Date.now() });
        log(uid.slice(0, 8), r.ok ? 'license confirmed' : 'license rejected');
      }
    } catch (e) { log(uid.slice(0, 8), 'license check failed:', e.message); }

    // ---- push notifications ----
    try {
      const sub = meta.push;
      if (!sub || !sub.endpoint || !VAPID_PRIVATE_KEY) continue;
      const settingsDoc = await userCol.collection('planner').doc('settings').get();
      const settings = settingsDoc.exists ? settingsDoc.data() : {};
      const tasksSnap = await userCol.collection('tasks').get();
      const tasks = tasksSnap.docs.map(d => d.data());

      const pushStateRef = userCol.collection('meta').doc('pushState');
      const pushStateDoc = await pushStateRef.get();
      let state = pushStateDoc.exists ? pushStateDoc.data() : { day: '', sent: {} };
      if (state.day !== dateKey) state = { day: dateKey, sent: {} };

      const toSend = [];
      const alarm = settings.alarm || {};
      if (alarm.on && settings.lat != null && settings.lat !== '' && isFinite(+settings.lat)) {
        try {
          const times = await fetchPrayerTimes(dateKey, +settings.lat, +settings.lng);
          const jamaat = settings.jamaat || {};
          for (const [k, n] of PRAY) {
            const enabled = alarm.p ? alarm.p[k] !== false : true;
            if (!enabled) continue;
            const st = times[k];
            if (st && withinWindow(st, hhmm)) { const key = `p:${k}`; if (!state.sent[key]) toSend.push({ key, title: 'Niyyah', body: `${n} time \u2014 ${st}`, tag: key }); }
            const jt = jamaat[k];
            if (alarm.jamaat && jt && withinWindow(jt, hhmm)) { const key = `pj:${k}`; if (!state.sent[key]) toSend.push({ key, title: 'Niyyah', body: `${n} jamaat \u2014 ${jt}`, tag: key }); }
          }
        } catch (e) { log(uid.slice(0, 8), 'prayer time lookup failed:', e.message); }
      }
      for (const t of tasks) {
        if (!t || t.done || !t.remNotif || !t.rem || !t.date) continue;
        const tm = t.start || '23:59';
        const due = new Date(`${t.date}T${tm}:00+05:00`);
        if (isNaN(due.getTime())) continue;
        const at = new Date(due.getTime() - t.rem * 60000);
        const atParts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at);
        const atHHMM = `${atParts.find(p => p.type === 'hour').value}:${atParts.find(p => p.type === 'minute').value}`;
        const atDateParts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
        const atDateKey = `${atDateParts.find(p => p.type === 'year').value}-${atDateParts.find(p => p.type === 'month').value}-${atDateParts.find(p => p.type === 'day').value}`;
        if (atDateKey !== dateKey) continue;
        if (withinWindow(atHHMM, hhmm)) { const key = `t:${t.id}:${t.rem}`; if (!state.sent[key]) toSend.push({ key, title: 'Niyyah', body: t.title + (t.start ? ` \u2014 ${t.start}` : ' \u2014 today'), tag: key, url: './#today' }); }
      }

      for (const item of toSend) {
        try {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify({ title: item.title, body: item.body, tag: item.tag, url: item.url || './' }));
          state.sent[item.key] = true;
          log(uid.slice(0, 8), 'sent:', item.key);
        } catch (e) { log(uid.slice(0, 8), 'send failed for', item.key, e.statusCode || '', e.message); }
      }
      await pushStateRef.set(state);
    } catch (e) { log(uid.slice(0, 8), 'push check failed:', e.message); }
  }
}

main().catch(e => { log('fatal:', e); process.exitCode = 1; });
