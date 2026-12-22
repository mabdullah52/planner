// Niyyah trial guard.
//
// Problem it solves: the app's 7-day trial is normally tracked only in the
// visitor's own browser storage (localStorage). That means reinstalling the
// app, clearing site data, or using a private window resets the clock to a
// fresh 7 days -- trivially, with no account or technical knowledge needed.
//
// This Worker gives the app somewhere outside the visitor's own browser to
// remember "I've seen this device before, and here's when its trial really
// started." It's keyed by a best-effort device fingerprint (not a perfect
// identifier -- a different browser or a reinstalled OS will still look
// "new" -- but it closes the one-tap "clear storage, get another week" loop).
//
// Deploy: Cloudflare Workers (free tier, no card required) + a KV namespace
// bound as TRIAL_KV. See ../README.md for the exact click-by-click steps.

const ALLOWED_ORIGINS = new Set([
  'https://mabdullah52.github.io',
  'http://localhost:8080',
]);

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://mabdullah52.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Vary': 'Origin',
  };
}

function isValidFp(fp) {
  return typeof fp === 'string' && /^[a-f0-9]{16,64}$/i.test(fp);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers });
    }

    let body;
    try { body = await request.json(); } catch (e) {
      return new Response(JSON.stringify({ error: 'bad json' }), { status: 400, headers: { ...headers, 'content-type': 'application/json' } });
    }

    const fp = body && body.fp;
    if (!isValidFp(fp)) {
      return new Response(JSON.stringify({ error: 'bad fingerprint' }), { status: 400, headers: { ...headers, 'content-type': 'application/json' } });
    }

    const key = 'fp:' + fp.toLowerCase();
    const existing = await env.TRIAL_KV.get(key);

    if (existing) {
      // Already seen this device -- return the ORIGINAL first-seen time,
      // never a newer one, however often this is called.
      const rec = JSON.parse(existing);
      return new Response(JSON.stringify({ first: rec.first }), { status: 200, headers: { ...headers, 'content-type': 'application/json' } });
    }

    // First time we've seen this fingerprint. Trust the client's own
    // "first" if it sent one (so a device that's already partway through
    // its local trial doesn't get an extra few days back by registering
    // late), otherwise use now.
    const clientFirst = body && Number.isFinite(body.clientFirst) ? Math.min(body.clientFirst, Date.now()) : Date.now();
    await env.TRIAL_KV.put(key, JSON.stringify({ first: clientFirst, seenAt: Date.now() }));
    return new Response(JSON.stringify({ first: clientFirst }), { status: 200, headers: { ...headers, 'content-type': 'application/json' } });
  },
};
