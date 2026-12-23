# Shared AI proxy

Lets every visitor to the deployed app get a real coach reply -- not the
built-in canned tips -- without each of them having to go get and paste in
their own API key, and without your key ever being visible to them.

It does this by holding your API key only on Cloudflare's servers, as an
encrypted secret. Visitors' browsers talk to this Worker; the Worker talks to
the real AI provider using the hidden key; only the answer text comes back.
Nobody who opens dev tools on the deployed site, or looks at the GitHub repo,
ever sees the key itself.

Because the key is now shared by everyone who visits, two daily caps are
built in (edit the numbers at the top of `worker.js` if you want them
different):
- 20 messages a day per visitor (same rough device fingerprint the trial
  guard already uses)
- 300 messages a day total, across every visitor combined

Once either cap is hit for the day, that visitor just sees "add your own key
in Settings, or try again tomorrow" -- the app does not break, it just stops
offering free shared replies until the next day (UTC).

## Which key to put behind this

**Use a genuinely free-tier key here, not a paid one.** A free Groq key or a
free Google Gemini key (from Google AI Studio) costs nothing no matter how
much the daily caps above get used. An Anthropic key is billed per request,
so if you put one behind a *public, shared* proxy like this, a busy day could
run up a real bill even with the caps in place. Keep Anthropic (or any paid
key) for the personal "Your own AI key" box in Settings, where each person's
own key only ever gets used on their own device.

## Deploy it (free, ~5 minutes, no credit card)

1. Go to **dash.cloudflare.com/sign-up** and create a free account, or reuse
   the one from `backend/trial-guard` if you already made it.
2. **Workers & Pages** → **Create** → **Create Worker**. Name it anything
   (e.g. `niyyah-ai-proxy`) and deploy the default template -- you'll replace
   the code next.
3. Click **Edit code** (Quick Edit). Delete everything in the editor and
   paste in the contents of `worker.js` from this folder. Click **Deploy**.
4. Back on the Worker's page, go to **Settings** → **Variables**:
   - **KV Namespace Bindings** → **Add binding**. Variable name `AI_KV`
     (must match exactly), and either create a new namespace (e.g.
     `niyyah-ai`) or reuse one you already have.
   - **Environment Variables** → **Add variable**, three times:
     - `AI_PROVIDER` = `groq` (or `gemini`) -- plain text, not a secret.
     - `AI_KEY` = your actual API key -- click **Encrypt** so it's stored as
       a secret, never shown again in plain text.
     - `AI_MODEL` (optional) = a specific model name, e.g.
       `openai/gpt-oss-120b` for Groq. Leave it out to use the same default
       the app's own client code uses.
   - Save, and deploy again if asked.
5. Copy the Worker's URL from the top of its dashboard page -- it looks like
   `https://niyyah-ai-proxy.<your-subdomain>.workers.dev`.
6. Send that URL back and it gets set as `AI_PROXY_URL` in `www/index.html`
   (one line, currently empty -- that's the only wiring left). Until it's
   filled in, this whole feature is a no-op and the app behaves exactly as it
   does today: visitors with no personal key see the built-in tips.

## What it does NOT do

- It doesn't replace the personal-key option in Settings -- that stays, and
  is still the better choice for anyone who wants faster or unlimited use,
  since it isn't sharing a quota with every other visitor.
- It doesn't give a visitor anything that lets them recover the real key --
  the Worker only ever returns answer text, never the request it made or any
  header it sent.
- It doesn't protect against a determined, large-scale scraping attack --
  the per-device cap is keyed on a fingerprint, not a login, so someone
  willing to spoof a new fingerprint on every request could still make many
  requests. The global daily cap is the real backstop: whatever happens, the
  key can only ever be used `GLOBAL_DAILY_CAP` times a day before this Worker
  stops forwarding requests at all, worst case.
