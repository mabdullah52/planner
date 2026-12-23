// Regression tests for the trial-countdown and Gumroad license logic in
// www/index.html (the "selling: free trial, then a Gumroad license key"
// block). This is the one part of the app with direct financial exposure:
// a bug here either locks out a paying user or lets the trial run forever,
// and nothing else in the app would catch that today.
//
// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSource, makeSandbox } from './harness.mjs';

const SRC = loadSource();
const DAY = 864e5;

test('trialLeftLocal: a brand-new device gets the full trial and starts its clock', () => {
  const { ctx, store } = makeSandbox(SRC);
  const left = ctx.trialLeftLocal();
  assert.equal(left, 7);
  assert.ok(store.has('p27:first'), 'should persist a trial-start timestamp locally');
});

test('trialLeftLocal: counts down day by day and clamps at zero, never negative', () => {
  const { ctx, setNow, store } = makeSandbox(SRC);
  const start = 1_700_000_000_000;
  setNow(start);
  store.set('p27:first', String(start));

  setNow(start + 3 * DAY);
  assert.equal(ctx.trialLeftLocal(), 4);

  setNow(start + 7 * DAY);
  assert.equal(ctx.trialLeftLocal(), 0);

  setNow(start + 40 * DAY);
  assert.equal(ctx.trialLeftLocal(), 0, 'must not go negative long after the trial ends');
});

test('trialLeftDb: a brand-new account with no prior local trial starts fresh and records it once', () => {
  const { ctx, setDocCalls } = makeSandbox(SRC);
  const left = ctx.trialLeftDb();
  assert.equal(left, 7);
  assert.equal(setDocCalls.length, 1);
  assert.equal(setDocCalls[0].c, 'meta');
  assert.equal(setDocCalls[0].id, 'trial');

  // Calling it again in the same session must not re-create the trial doc —
  // that's the TRIALCREATING guard, and without it a races could keep
  // resetting the account's trial clock.
  ctx.trialLeftDb();
  assert.equal(setDocCalls.length, 1, 'must only create the account trial doc once per session');
});

test('trialLeftDb: migrates an existing LOCAL trial clock instead of granting a fresh 7 days on first sign-in', () => {
  // This is the exact scenario the source comment calls out: someone used
  // the app for a few days locally, then signs in for the first time. They
  // must not get a brand-new 7-day clock just because an account now exists.
  const { ctx, setNow, store, setDocCalls } = makeSandbox(SRC);
  const localStart = 1_700_000_000_000;
  store.set('p27:first', String(localStart));
  setNow(localStart + 2 * DAY);

  const left = ctx.trialLeftDb();
  assert.equal(left, 5, 'should continue the local clock (2 of 7 days already used), not restart at 7');
  assert.equal(setDocCalls.length, 1);
  assert.equal(setDocCalls[0].data.first, localStart, 'the account doc should be seeded with the pre-existing local start time');
});

test('trialLeftDb: once the account already has a trial start, a different device\'s local clock is ignored', () => {
  const { ctx, setNow, store, setDocCalls } = makeSandbox(SRC);
  const accountStart = 1_700_000_000_000;
  ctx.S.meta.trial = { first: accountStart };
  // A different (later) local clock on this particular device must not win.
  store.set('p27:first', String(accountStart + 5 * DAY));
  setNow(accountStart + 1 * DAY);

  const left = ctx.trialLeftDb();
  assert.equal(left, 6, 'must be based on the account\'s own trial start, not this device\'s local one');
  assert.equal(setDocCalls.length, 0, 'must not overwrite an existing account-level trial start');
});

test('trialLeft: dispatches to the account clock when signed in, and the local clock otherwise', () => {
  const start = 1_700_000_000_000;

  const signedOut = makeSandbox(SRC, { mode: 'local', fbuid: null });
  signedOut.setNow(start + 7 * DAY);
  signedOut.ctx.S.meta.trial = { first: start }; // would read as "trial over" if this were (wrongly) used
  assert.equal(signedOut.ctx.trialLeft(), 7, 'signed out: must use the local clock, not stray account data');

  const signedIn = makeSandbox(SRC, { mode: 'db', fbuid: 'uid123' });
  signedIn.ctx.S.meta.trial = { first: start };
  signedIn.setNow(start + 7 * DAY);
  assert.equal(signedIn.ctx.trialLeft(), 0, 'signed in: must use the account clock');
});

test('licState: "off" whenever running inside the Claude host, regardless of trial or license state', () => {
  const { ctx } = makeSandbox(SRC, { claudeHost: true });
  assert.equal(ctx.licState(), 'off');
});

test('licState: signed out, no key saved -> trial while days remain, then locked', () => {
  const inTrial = makeSandbox(SRC);
  assert.equal(inTrial.ctx.licState(), 'trial');

  const expired = makeSandbox(SRC);
  const longAgo = 1_700_000_000_000;
  expired.store.set('p27:first', String(longAgo));
  expired.setNow(longAgo + 30 * DAY);
  assert.equal(expired.ctx.licState(), 'locked');
});

test('licState: signed out, a verified key saved locally -> paid, trial days left or not', () => {
  const { ctx, store } = makeSandbox(SRC);
  store.set('p27:lic', JSON.stringify({ ok: true, key: 'ABC-123', email: 'x@example.com' }));
  assert.equal(ctx.licState(), 'paid');
});

test('licState: signed in, account already marked licensed -> paid even if this device has nothing saved', () => {
  const { ctx } = makeSandbox(SRC, { mode: 'db', fbuid: 'uid1' });
  ctx.S.meta.license = { licensed: true };
  assert.equal(ctx.licState(), 'paid');
});

test('licState: signed in, a key verified on THIS device propagates to the account once (not repeatedly)', () => {
  const { ctx, store, setDocCalls } = makeSandbox(SRC, { mode: 'db', fbuid: 'uid1' });
  store.set('p27:lic', JSON.stringify({ ok: true, key: 'ABC-123', email: 'x@example.com' }));

  assert.equal(ctx.licState(), 'paid');
  assert.equal(setDocCalls.length, 1, 'should push the locally verified key up to the account');
  assert.equal(setDocCalls[0].id, 'licenseRequest');
  assert.equal(setDocCalls[0].data.key, 'ABC-123');

  // Calling again with the account now already holding the same key must
  // not keep re-writing it on every render.
  ctx.licState();
  assert.equal(setDocCalls.length, 1, 'must not repeatedly rewrite the same licenseRequest');
});

test('licState: signed in, a pending account-level verification shows as "verifying" for 30 minutes, then falls through', () => {
  const fresh = makeSandbox(SRC, { mode: 'db', fbuid: 'uid1' });
  fresh.setNow(1_700_000_000_000);
  fresh.ctx.S.meta.licenseRequest = { key: 'X', at: 1_700_000_000_000 };
  assert.equal(fresh.ctx.licState(), 'verifying');

  const stale = makeSandbox(SRC, { mode: 'db', fbuid: 'uid1' });
  stale.ctx.S.meta.licenseRequest = { key: 'X', at: 0 };
  stale.setNow(31 * 60000);
  assert.equal(stale.ctx.licState(), 'trial', 'a stale pending check must not block the trial/locked decision forever');
});

test('licVerify: a valid, unused key verifies successfully', async () => {
  const { ctx, setFetchImpl } = makeSandbox(SRC);
  setFetchImpl(async () => ({
    ok: true,
    json: async () => ({ success: true, uses: 1, purchase: { email: 'buyer@example.com' } }),
  }));
  const r = await ctx.licVerify('GOOD-KEY', true);
  // Compared field-by-field rather than with deepEqual: the result object was
  // built inside the vm sandbox, so it has a different realm's Object
  // prototype than a plain object literal written here — deepStrictEqual
  // treats that as unequal even when every own property matches.
  assert.equal(r.ok, true);
  assert.equal(r.email, 'buyer@example.com');
});

test('licVerify: a key Gumroad does not recognise is rejected with its message, or a sane fallback', async () => {
  const { ctx, setFetchImpl } = makeSandbox(SRC);
  setFetchImpl(async () => ({ ok: true, json: async () => ({ success: false }) }));
  const noMsg = await ctx.licVerify('BAD-KEY', true);
  assert.equal(noMsg.ok, false);
  assert.equal(noMsg.msg, 'That key was not found.');

  setFetchImpl(async () => ({ ok: true, json: async () => ({ success: false, message: 'custom reason' }) }));
  const withMsg = await ctx.licVerify('BAD-KEY', true);
  assert.equal(withMsg.ok, false);
  assert.equal(withMsg.msg, 'custom reason');
});

test('licVerify: a refunded/chargebacked/disputed purchase is rejected even if Gumroad still calls it a success', async () => {
  const { ctx, setFetchImpl } = makeSandbox(SRC);
  setFetchImpl(async () => ({
    ok: true,
    json: async () => ({ success: true, uses: 1, purchase: { refunded: true } }),
  }));
  const r = await ctx.licVerify('KEY', true);
  assert.equal(r.ok, false);
  assert.match(r.msg, /refunded/);
});

test('licVerify: a key already in use on too many devices is rejected only when incrementing (a plain lookup is not blocked)', async () => {
  const { ctx, setFetchImpl } = makeSandbox(SRC);
  setFetchImpl(async () => ({
    ok: true,
    json: async () => ({ success: true, uses: 6, purchase: {} }),
  }));
  const incrementing = await ctx.licVerify('KEY', true);
  assert.equal(incrementing.ok, false);
  assert.match(incrementing.msg, /5 devices/);

  // Characterises the current behaviour: inc=false (a non-incrementing
  // lookup) does not enforce the device cap. If that's ever meant to
  // change, this test should fail loudly rather than silently pass.
  const lookupOnly = await ctx.licVerify('KEY', false);
  assert.equal(lookupOnly.ok, true);
});

test('licVerify: a malformed response body does not throw, and fails closed', async () => {
  const { ctx, setFetchImpl } = makeSandbox(SRC);
  setFetchImpl(async () => ({ ok: true, json: async () => { throw new Error('not json'); } }));
  const r = await ctx.licVerify('KEY', true);
  assert.equal(r.ok, false);
});
