# 2027 Planner

Your planner as a web app (installable from the browser) and an Android app. AI features use your own Groq key; data syncs between devices through a private GitHub Gist.

No personal data is stored in this repository. Your plan lives on your devices and in your private Gist; your keys stay on each device.

## One-time setup

1. Create a new **public** repository on GitHub (for example `planner`) and upload everything in this folder, including the hidden `.github` folder.
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open the **Actions** tab. The "Build web app and Android app" run starts on its own (or press **Run workflow**). It takes about 5 to 8 minutes.

When it finishes:

- **Web app:** `https://<your-username>.github.io/<repo-name>/`. In Chrome, use **Install app** (laptop) or **Add to Home screen** (phone).
- **Android app:** on your phone, open `https://github.com/<your-username>/<repo-name>/releases/download/latest/2027-planner.apk`, then open the file and allow installing from your browser when Android asks.

## Inside the app

1. **Settings → Your own AI key:** choose **Groq**, paste your key from console.groq.com, tap **Test the key**. The default model is `openai/gpt-oss-120b`; **List my models** shows what your key can use.
2. **Settings → Sync between your devices:** make a GitHub token at github.com/settings/tokens with only the **gist** permission. Paste it on your first device and save; a Gist ID appears. On every other device paste the same token and that Gist ID.
3. **Restore backup** to bring in your plan from the Claude version (Settings there → Download backup).

## Updating

Change files in `www/` and push to `main`; both apps rebuild. Reinstall the APK from the same link to update the phone app.
