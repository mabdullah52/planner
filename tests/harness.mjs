// Test harness for the trial/license logic in www/index.html.
//
// www/index.html is one monolithic inline script with no build step and no
// module boundaries, so there is nothing to "import" in the normal sense.
// Instead, this harness pulls the exact trial/license block out of the real
// file by source markers and runs it in a fresh Node vm context per test,
// with a handful of stand-ins for the browser/Firebase globals it expects
// (localStorage, window.claude, fetch, setDoc, S, MODE, FBUID).
//
// This means a test failure here can mean one of two things: the trial/
// license logic actually broke, OR someone renamed/moved one of the marker
// lines below. If extraction itself fails, fix the markers first — don't
// just loosen the test.
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URLSearchParams } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = path.join(__dirname, '..', 'www', 'index.html');

function extract(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  if (start < 0) throw new Error('harness marker not found (start): ' + JSON.stringify(startMarker));
  const end = src.indexOf(endMarker, start);
  if (end < 0) throw new Error('harness marker not found (end): ' + JSON.stringify(endMarker));
  return src.slice(start, end);
}

export function loadSource() {
  return fs.readFileSync(INDEX_HTML, 'utf8');
}

// Builds the exact code string that gets run in the sandbox: the small
// lsGet() helper the trial code relies on, plus the whole
// "selling: free trial, then a Gumroad license key" block.
export function extractTrialLicenseCode(src) {
  const lsk = extract(src, "const LSK=", ';\n');
  const lsGet = extract(src, 'const lsGet=', ';\n');
  const block = extract(src,
    "const SALE={product:",
    'function acctInitialBadge(initial)');
  return lsk + ';\n' + lsGet + '\n' + block;
}

// Creates a fresh sandbox: its own localStorage, its own S store, its own
// TRIALCREATING guard. Nothing here is a copy of the app's real localStorage
// or Firestore-backed S — it's an in-memory stand-in good enough to drive
// the pure decision logic (trialLeftLocal/trialLeftDb/trialLeft/licVerify/
// licState) the same way the real globals would.
export function makeSandbox(src, { mode = 'local', fbuid = null, claudeHost = false } = {}) {
  const store = new Map();
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); },
  };
  const S = { meta: {} };
  const setDocCalls = [];
  const setDoc = (c, id, data) => {
    setDocCalls.push({ c, id, data });
    S[c] = S[c] || {};
    S[c][id] = Object.assign({}, data);
    return { c, id };
  };
  const fetchCalls = [];
  let fetchImpl = async () => { throw new Error('fetch not stubbed for this test'); };
  const fetchFn = (...args) => { fetchCalls.push(args); return fetchImpl(...args); };

  const context = {
    localStorage,
    S,
    MODE: mode,
    FBUID: fbuid,
    window: { claude: claudeHost ? { use: true } : undefined },
    setDoc,
    fetch: fetchFn,
    URLSearchParams,
    console,
  };
  vm.createContext(context);
  vm.runInContext(extractTrialLicenseCode(src), context, { filename: 'trial-license-block.js' });

  return {
    ctx: context,
    store,
    setDocCalls,
    fetchCalls,
    setFetchImpl: fn => { fetchImpl = fn; },
    // The trial/license code only ever calls Date.now(), never `new Date()`,
    // so a bare { now } stand-in is enough — no need to subclass the real
    // Date and worry about cross-realm identity.
    setNow: ts => { context.Date = { now: () => ts }; },
  };
}
