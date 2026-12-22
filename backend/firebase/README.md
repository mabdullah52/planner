# Firebase accounts

Real sign-in and cross-device sync, replacing the GitHub-token/Gist setup
with "sign in with Google." It also closes two gaps the old setup had:

- **Trial reset on reinstall** — the trial's start date now lives in your
  account (Firestore), not your browser, and the security rules below let it
  be written once and never again. Clearing site data or reinstalling the
  app no longer helps, because the account remembers.
- **Forged "unlocked" state** — license status is never something the
  browser can declare true to itself. Only the GitHub Action, using a
  credential the browser never has, is allowed to write it (see the rules
  file and `scripts/firebase-sync.js`).

Everything below uses Firebase's free (Spark) plan — Authentication and
Firestore don't need a card. (Cloud Functions do, which is exactly why this
design avoids them — see the two secrets below instead.)

## 1. Create the project (~2 minutes, no card)

1. Go to **console.firebase.google.com** → **Add project**. Name it anything
   (e.g. "niyyah"). You can skip Google Analytics (not needed).
2. In the left sidebar: **Build → Authentication** → **Get started** →
   enable the **Google** sign-in provider → Save.
3. **Build → Firestore Database** → **Create database** → **Start in
   production mode** → pick any region close to you → Enable.

## 2. Add the security rules

1. In Firestore, open the **Rules** tab.
2. Delete what's there and paste in the full contents of
   `backend/firebase/firestore.rules` from this repo.
3. Click **Publish**.

This is the part that actually enforces everything above — not the app's
JavaScript, which anyone can read, but this server-side rule file, which
nobody can read past.

## 3. Register a web app and get the config

1. Project **Settings (gear icon) → General** → scroll to "Your apps" →
   click the **</>** (web) icon → give it a nickname → **Register app**.
   You don't need Firebase Hosting.
2. You'll see a `firebaseConfig` object like:
   ```js
   { apiKey: "...", authDomain: "...", projectId: "...", storageBucket: "...", messagingSenderId: "...", appId: "..." }
   ```
   **This is not a secret** — it's the same object Firebase's own docs say
   is safe to ship in client-side code (it just names which project to
   talk to; the Rules file above is what actually protects the data).
   Send me this object (paste it in chat) and I'll drop it into
   `FIREBASE_CONFIG` in `www/index.html` — that's the one line that turns
   this whole feature on.

## 4. Create a service-account key (for the GitHub Action only)

This one IS a real credential — unlike the config above, don't send me
this one. It goes straight into GitHub, same as the other secrets you've
already added.

1. Project **Settings → Service accounts** tab → **Generate new private
   key** → confirm. A `.json` file downloads.
2. Open that file, copy its *entire contents*.
3. On GitHub: your repo → **Settings → Secrets and variables → Actions →
   New repository secret** → name it exactly `FIREBASE_SERVICE_ACCOUNT_JSON`
   → paste the whole JSON file as the value → Add secret.
4. Delete the downloaded `.json` file from your computer afterwards —
   GitHub now has the only copy it needs.

## That's everything

Once steps 1–4 are done and you've sent me the config object from step 3,
I'll wire it in and push. From then on: open the app, tap "Sign in with
Google," and your plan, your trial, and your license all travel with that
account — on your phone, your laptop, wherever you sign in.

The old GitHub-token/Gist sync and the Cloudflare trial-guard still work
exactly as before for anyone who skips sign-in ("Use this device only") —
nothing is forced.
