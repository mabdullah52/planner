// Niyyah AI proxy.
//
// Problem it solves: the app's AI coach normally needs each visitor to paste
// their own API key into Settings. That's the safe default -- a key only
// ever sits on that one person's device -- but it means a first-time visitor
// gets canned tips instead of a personal answer until they go get a key of
// their own.
//
// This Worker lets the app's owner share ONE key with every visitor, without
// that key ever reaching a place a visitor's browser (or GitHub) could read
// it. The real key lives only as an encrypted secret on Cloudflare's servers.
// The client sends this Worker a question, the Worker calls the real AI
// provider with the hidden key, and sends back the answer text only -- never
// the key itself.
//
// Two caps keep one shared key from being drained or abused by strangers:
//  - a daily cap per visitor (keyed on the same rough device fingerprint the
//    trial guard already uses), so one person can't eat the whole day's quota
//  - a daily cap across everyone combined, so total usage -- and, for a paid
//    provider, total spend -- has a hard ceiling no matter how many people
//    show up at once
//
// Deploy: Cloudflare Workers (free tier, no card required) + a KV namespace
// bound as AI_KV, same pattern as backend/trial-guard. See README.md in this
// folder for the exact click-by-click steps, including where the real
// provider key goes (as an encrypted Cloudflare secret, never in this file).

const ALLOWED_ORIGINS = new Set([
  'https://mabdullah52.github.io',
  'http://localhost:8080',
  // The Android app (Capacitor) serves its bundled www/ files from a virtual
  // origin, not from mabdullah52.github.io -- without these, every request
  // from the installed app fails CORS and looks to the app like "could not
  // reach the free AI service", even though the Worker itself is fine.
  'https://localhost',
  'capacitor://localhost',
]);

const PER_DEVICE_DAILY_CAP = 20;
const GLOBAL_DAILY_CAP = 300;
const MAX_TOKENS = 1024;

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://mabdullah52.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Vary': 'Origin',
  };
}

function todayKey() {
  return new Date().toISOString().slice(0, 10); // UTC date -- caps reset at midnight UTC
}

function isValidFp(fp) {
  return typeof fp === 'string' && /^[a-f0-9]{16,64}$/i.test(fp);
}

function jsonResponse(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, 'content-type': 'application/json' } });
}

// Returns true if the caller is still under the cap (and books one use), false if not.
async function bumpAndCheck(kv, key, cap) {
  const cur = parseInt((await kv.get(key)) || '0', 10);
  if (cur >= cap) return false;
  await kv.put(key, String(cur + 1), { expirationTtl: 60 * 60 * 26 }); // a little over a day
  return true;
}

// Mirrors the three provider branches the app's own client-side keyCall()
// uses for a personal key, so the Worker can stand in for any of them --
// the app's client code never needs to know which provider is behind this.
async function callProvider(env, turns) {
  const provider = env.AI_PROVIDER || 'groq';
  const model = env.AI_MODEL || '';

  if (provider === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.AI_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model || 'claude-haiku-5-5', max_tokens: MAX_TOKENS, messages: turns }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    return (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('');
  }

  if (provider === 'gemini') {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model || 'gemini-flash-latest') + ':generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.AI_KEY },
      body: JSON.stringify({ contents: turns.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })) }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    return (((j.candidates || [])[0] || {}).content || { parts: [] }).parts.map(x => x.text || '').join('');
  }

  // groq, or any other OpenAI-compatible endpoint set via AI_BASE
  const base = (provider === 'groq' ? 'https://api.groq.com/openai/v1' : (env.AI_BASE || '')).replace(/\/+$/, '');
  const r = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.AI_KEY },
    body: JSON.stringify({ model: model || (provider === 'groq' ? 'openai/gpt-oss-120b' : ''), messages: turns, max_tokens: MAX_TOKENS }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
  return ((((j.choices || [])[0] || {}).message) || {}).content || '';
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return jsonResponse({ error: 'method not allowed' }, 405, headers);
    if (!env.AI_KEY) return jsonResponse({ error: 'This proxy has no AI key configured yet.' }, 500, headers);

    let body;
    try { body = await request.json(); } catch (e) { return jsonResponse({ error: 'bad json' }, 400, headers); }

    const turns = Array.isArray(body && body.turns) ? body.turns.slice(-16) : null;
    if (!turns || !turns.length) return jsonResponse({ error: 'no message' }, 400, headers);

    const fp = isValidFp(body && body.fp) ? body.fp.toLowerCase() : 'unknown';
    const day = todayKey();

    if (env.AI_KV) {
      const globalOk = await bumpAndCheck(env.AI_KV, 'g:' + day, GLOBAL_DAILY_CAP);
      if (!globalOk) {
        return jsonResponse({ error: "Today's shared AI quota is used up. Add your own free key in Settings, or try again tomorrow." }, 429, headers);
      }
      const deviceOk = await bumpAndCheck(env.AI_KV, 'd:' + day + ':' + fp, PER_DEVICE_DAILY_CAP);
      if (!deviceOk) {
        return jsonResponse({ error: "You've used today's free share. Add your own free key in Settings for unlimited use, or try again tomorrow." }, 429, headers);
      }
    }

    try {
      const text = await callProvider(env, turns);
      return jsonResponse({ text }, 200, headers);
    } catch (e) {
      return jsonResponse({ error: String((e && e.message) || e) }, 502, headers);
    }
  },
};
