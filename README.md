# Rolecall

Know the company before the interview. Type a company name and Rolecall reads their public site and recent news, then builds a short study plan with expandable lessons and pop quizzes (multiple choice, true/false, matching, and scenario questions with images). Progress is saved in your browser.

The pilot company is **GovTech Singapore**, tuned for Product / Project Management interviews. A researched GovTech pack ships with the repo, so you can use it without an API key.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. There are no dependencies to install.

```bash
git clone https://github.com/Blerber/rolecall.git
cd rolecall
npm start
```

Open http://localhost:3000.

## Turn on live generation

1. Create an API key at https://console.anthropic.com (Settings, API keys). A pack costs a few cents.
2. Copy `.env.example` to `.env` and paste your key after `ANTHROPIC_API_KEY=`.
3. Restart `npm start`, then use **Add a company** on the home page.

`.env` is gitignored, so your key is never committed. The server only listens on `127.0.0.1`.

## How it works

- `server.js` fetches the company's homepage and a few about/product pages, pulls recent headlines from Google News RSS, and asks Claude to write a JSON study pack using only that material.
- Packs are saved to `data/companies/<slug>.json` (gitignored except the GovTech sample).
- Images are hotlinked from the company's own pages at runtime and are not stored in the repo. If one fails to load, a neutral tile is shown.
- Each question can carry a source link so you can check facts.

## Caveats

- Some sites block scraping; generation then fails or has thin material. Pass a different website URL in the form.
- Quiz content is generated from public sources and can be wrong. Check it against the sources before an interview.
- The GovTech pack was researched on 13 Dec 2026. Figures change, so recheck them before an interview.
