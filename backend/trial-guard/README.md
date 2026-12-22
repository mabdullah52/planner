# Trial guard

Stops a visitor from resetting Niyyah's 7-day trial just by reinstalling the
app, clearing their browser's site data, or opening a private window. Right
now the trial clock lives only in `localStorage`, which any of those actions
wipe clean. This Worker gives it somewhere else to live — outside the
visitor's own browser — so the real first-seen date survives all of that.

It is **not** perfect: a different browser, or a fresh device, will still
look "new." Nothing running purely client-side (which this mostly still is)
can close that gap completely without real user accounts. This closes the
easy, one-click version of the problem.

## Deploy it (free, ~5 minutes, no credit card)

1. Go to **dash.cloudflare.com/sign-up** and create a free account (email +
   password — just you, nothing for Claude to do here).
2. In the dashboard sidebar: **Workers & Pages** → **Create** → **Create
   Worker**. Give it any name (e.g. `niyyah-trial-guard`) and deploy the
   default "Hello World" template — you'll replace the code next.
3. Click **Edit code** (the Quick Edit button). Delete everything in the
   editor and paste in the contents of `worker.js` from this folder. Click
   **Deploy**.
4. Back on the Worker's page, go to **Settings** → **Variables** → **KV
   Namespace Bindings** → **Add binding**.
   - Variable name: `TRIAL_KV` (must match exactly — the code refers to
     `env.TRIAL_KV`)
   - KV namespace: click **Create a namespace**, name it anything (e.g.
     `niyyah-trial`), then select it.
   - Save, and deploy again if asked.
5. Copy the Worker's URL from the top of its dashboard page — it looks like
   `https://niyyah-trial-guard.<your-subdomain>.workers.dev`.
6. Send that URL back and it gets set as `TG_URL` in `www/index.html` (one
   line, currently empty — that's the only wiring left). Until that line is
   filled in, this whole feature is a no-op and the app behaves exactly as
   it does today.

## What it does NOT do

- It doesn't touch the license-key check. That already calls Gumroad's own
  server to verify a key, and re-checks every 14 days, so a forged "unlocked"
  state in localStorage gets caught (just not instantly).
- It doesn't require any account from your actual visitors — it's invisible
  to them, keyed off a rough device fingerprint, not an email or login.
