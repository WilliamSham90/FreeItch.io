# itch Sale

Every item on [itch.io](https://itch.io) that is currently 100% off, in one filterable page.

- `scripts/scrape.mjs` walks itch.io's "on sale" pages for every category, keeps the `-100%` items, reads each sale's start/end date and each item's original price (from its `data.json`), and writes them to `assets/items.json`.
- `.github/workflows/static.yml` runs the scraper every 6 hours (and on every push to `main`) and deploys the site to GitHub Pages.
- The site itself is plain HTML/CSS/JS with [GSAP](https://gsap.com) for animation.

## Run locally

```sh
node scripts/scrape.mjs          # refresh assets/items.json (Node 20+, ~5 minutes)
node --test scripts/scrape.test.mjs   # parser tests
python -m http.server            # then open http://localhost:8000
```

Based on [Freetchio](https://github.com/ShaigroRB/freetchio) by Shaigro.
