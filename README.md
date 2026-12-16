# Frontier AI tracker

A free, self-updating website that tracks the AI race:
- who leads, with a replay of each lab's best model over the year
- every model release since 2022, by company and year
- which AI to use, benchmark results and prices
- AI you can run on your own computer
- a daily AI News page, ranked by importance

Every 30 minutes, a scheduled GitHub job updates the data:
1. It downloads Epoch AI's capability scores (https://epoch.ai/data/eci_scores.csv).
2. It reads the news feeds listed in `scripts/feeds.json`: the labs' blogs and tech news sites.
3. It asks a free AI to write plain-English summaries, label topics, rank importance and drop politics.
4. It saves the results to `data/state.json`. The website reads that file.

Without an AI key, step 3 falls back to simple keyword rules. That works, but filtering and summaries are rougher.

## One-time setup (about 10 minutes, all free)

1. **Create a GitHub account** at https://github.com if you don't have one.

2. **Create a new public repository**, for example named `frontier`, and upload everything in this folder to it.
   - The repository must be public for free GitHub Pages.
   - Include the hidden `.github` folder.

3. **Turn on the website:** go to the repository's **Settings → Pages**.
   - Under "Build and deployment", choose **Deploy from a branch**.
   - Pick the branch **main** and the folder **/ (root)**, then save.
   - After a minute or two your site is live at `https://<your-username>.github.io/frontier/`.

4. **Get a free AI key** (recommended):
   - Go to https://aistudio.google.com/apikey, sign in with a Google account and click **Create API key**.
   - Optional backup: create a free key at https://console.groq.com/keys.

5. **Add the key to GitHub:** go to **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `GEMINI_API_KEY`. Value: your key.
   - If you made a Groq key, add it too, named `GROQ_API_KEY`.
   - Never put keys in the files themselves. Secrets stay private, even in a public repository.

6. **Start the first update:** go to **Actions → Update data → Run workflow**.
   - After that it runs by itself every 30 minutes.
   - GitHub can start scheduled runs a few minutes late.

## Good to know

- **Free limits:** Google's and Groq's free plans have daily limits. Each update uses one AI request, and only when there are new articles, so 48 updates a day stays well within them. On the free plans, providers may use what you send to improve their models. That's fine here, since it's all public news.
- **Changing the AI model:** if Google renames or retires its model, open **Settings → Secrets and variables → Actions → Variables** and set `GEMINI_MODEL` to a current model name. Groq uses `GROQ_MODEL` the same way.
- **Adding or removing news sources:** edit `scripts/feeds.json`.
- **Installing as an app:** visitors can install the site from the browser's install button or menu: "Install" in Chrome or Edge, "Add to Home Screen" on phones.
- **Running an update on your own computer:** `node scripts/update.mjs` (Node 20 or newer).
- **Not included yet:** the "Ask Claude" box and the benchmark-test updates from the Claude version. The current HLE, ARC-AGI-2 and GPQA results are kept as they are.
