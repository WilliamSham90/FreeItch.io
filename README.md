# itch Sale

Every item on [itch.io](https://itch.io) that is currently 100% off, in one filterable page.

- `scripts/scrape.mjs` walks itch.io's "on sale" pages for every category, keeps the `-100%` items, reads each sale's start/end date and each item's original price (from its `data.json`), and writes them to `assets/items.json`. Items it already knows from the previous run (in GitHub Actions: from the live site) are not looked up again, and it waits and retries when itch.io rate limits it (HTTP 429).
- `.github/workflows/static.yml` runs the scraper every 6 hours (and on every push to `main`) and deploys the site to GitHub Pages.
- The site itself is plain HTML/CSS/JS with [GSAP](https://gsap.com) for animation (3.15.0, copied into `assets/vendor/` so the page doesn't depend on a CDN).

GitHub pauses scheduled workflows in repositories with no commits for 60 days. If the deals stop updating, open the Actions tab, pick the workflow and press **Enable workflow**.

## Run locally

```sh
node scripts/scrape.mjs          # refresh assets/items.json (Node 20+; slowest the first time, about one request a second)
node --test scripts/scrape.test.mjs   # scraper tests
python -m http.server            # then open http://localhost:8000
```

Based on [Freetchio](https://github.com/ShaigroRB/freetchio) by Shaigro.
