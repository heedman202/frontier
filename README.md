# Frontier AI tracker

A free, self-updating website that tracks the AI race:
- who leads, with a replay of each lab's best model over the year
- every model release since 2022, by company and year
- which AI to use, benchmark results and prices
- AI you can run on your own computer
- a daily AI News page, ranked by importance

Every 15 minutes, a GitHub job updates the data. It runs in a loop and restarts itself, because GitHub's own timer often skips runs. Each round:
1. **Capability scores:** downloads Epoch AI's index, with uncertainty ranges (https://epoch.ai/data/eci_scores.csv).
2. **Test results:**
   - Humanity's Last Exam (Diamond) from Scale SEAL.
   - ARC-AGI-2, GPQA Diamond, SWE-bench Verified, FrontierMath and METR's task horizons from Epoch AI's benchmark data (https://epoch.ai/data/benchmark_data.zip, CC BY).
3. **Prices:** reads current API prices from OpenRouter's public model list.
4. **Local models:** looks for new open models from major labs on Hugging Face, and estimates the memory each one needs.
5. **News:** reads the feeds in `scripts/feeds.json`. Gemini (free plan) writes plain-English summaries, explains why a story matters, marks rumors as "Reported", ranks importance and drops politics and duplicates.
6. **Safety check:** `scripts/validate.mjs` checks the new data and throws it away if anything looks broken, so the site keeps the last good version.

If a source is down, that step is skipped and its last good data stays. Without an AI key, news falls back to simple keyword rules, and new local models wait until the AI is available.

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
   - After that it keeps itself running, updating every 15 minutes.

## Good to know

- **Free limits:** Google's and Groq's free plans have daily limits. Each update uses one AI request, and only when there are new articles, so 96 updates a day stays well within them. On the free plans, providers may use what you send to improve their models. That's fine here, since it's all public news.
- **Changing the AI model:** if Google renames or retires its model, open **Settings → Secrets and variables → Actions → Variables** and set `GEMINI_MODEL` to a current model name. Groq uses `GROQ_MODEL` the same way.
- **Adding or removing news sources:** edit `scripts/feeds.json`.
- **Installing as an app:** visitors can install the site from the browser's install button or menu: "Install" in Chrome or Edge, "Add to Home Screen" on phones.
- **Running an update on your own computer:** `node scripts/update.mjs` (Node 20 or newer).
- **Not included:** the "Ask Claude" chat box from the Claude version.
