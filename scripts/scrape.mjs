// Collects every 100%-off item listed on itch.io's "on sale" pages into assets/items.json.
// Usage: node scripts/scrape.mjs   (Node 20+, no dependencies)
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const HOST = "https://itch.io";
const CATEGORIES = ["games", "game-assets", "tools", "books", "comics", "physical-games", "soundtracks", "game-mods", "misc"];
const PAGE_SIZE = 36; // itch.io returns at most 36 cells per page
const DELAY_MS = 1000; // be polite between requests: itch.io answers bursts with HTTP 429
const MAX_WAIT_MS = 120_000;
const OUT = new URL("../assets/items.json", import.meta.url);
const PLATFORMS = { "icon-windows8": "Windows", "icon-apple": "macOS", "icon-tux": "Linux", "icon-android": "Android", web_flag: "Web" };
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decode = (s = "") =>
  s
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) =>
      e[0] !== "#" ? (ENTITIES[e.toLowerCase()] ?? m) : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))),
    )
    .trim();

// itch.io shuffles attribute order, so find the tag first, then read attributes from it.
const tagWithClass = (html, el, cls) => html.match(new RegExp(`<${el}\\b[^>]*\\sclass="${cls}"[^>]*>`))?.[0];
const attr = (tag, name) => tag?.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const textAfter = (html, tag) => (tag ? html.slice(html.indexOf(tag) + tag.length).match(/^([^<]*)/)[1] : "");
const httpsOnly = (url) => (url?.startsWith("https://") ? url : null);

/** Parses one browse-grid cell. Returns null unless it is a -100% sale. */
export function parseCell(html) {
  if (!/class="sale_tag[^"]*">\s*-100%\s*</.test(html)) return null;
  const titleTag = tagWithClass(html, "a", "title game_link");
  const saleTag = tagWithClass(html, "a", "price_tag meta_tag sale");
  const link = httpsOnly(attr(titleTag, "href"));
  if (!link || !saleTag) return null;

  const authorTag = html.match(/class="game_author"[^>]*>\s*(<a\b[^>]*>)/)?.[1];
  return {
    id: attr(html.match(/^<div\b[^>]*>/)?.[0], "data-game_id"),
    link,
    img_link: httpsOnly(html.match(/\sdata-lazy_src="([^"]*)"/)?.[1]) ?? "",
    title: decode(textAfter(html, titleTag)),
    description: decode(textAfter(html, tagWithClass(html, "div", "game_text"))),
    author: decode(textAfter(html, authorTag)),
    genre: decode(textAfter(html, tagWithClass(html, "div", "game_genre"))),
    platforms: Object.entries(PLATFORMS).filter(([cls]) => html.includes(cls)).map(([, name]) => name),
    sales_link: attr(saleTag, "href"),
  };
}

/** Reads the sale window from a /s/... page: init_Sale('#sale_1', {"start_date":"…","end_date":"…"}) */
export function parseSaleDates(html) {
  return {
    start_date: html.match(/"start_date":"([^"]+)"/)?.[1] ?? null,
    end_date: html.match(/"end_date":"([^"]+)"/)?.[1] ?? null,
  };
}

/** Reads the pre-sale price ("$9.99", "1.00€") from a game's /data.json. Null if missing or malformed. */
export function parseOriginalPrice(json) {
  try {
    const price = JSON.parse(json).original_price;
    return typeof price === "string" && price.length <= 16 && /\d/.test(price) ? price : null;
  } catch {
    return null;
  }
}

/** How long to wait before retry number `attempt`: 5s doubling up to 2 minutes, or the server's Retry-After seconds if longer. */
export const retryDelay = (attempt, retryAfter) =>
  Math.min(Math.max(5000 * 2 ** (attempt - 1), Number(retryAfter) * 1000 || 0), MAX_WAIT_MS);

/** Last run's record of an item, if it is still in the same sale and that sale is still running (so nothing needs looking up). */
export const stillValid = (known, item, now = Date.now()) =>
  known?.sales_link === item.sales_link && Date.parse(known.end_date) > now ? known : null;

async function get(url, tries = 8) {
  for (let attempt = 1; ; attempt++) {
    await sleep(DELAY_MS);
    let error, retryAfter;
    let retry = attempt < tries;
    try {
      const res = await fetch(url, {
        headers: { "user-agent": "itch Sale (+https://github.com/WilliamSham90/FreeItch.io)" },
        signal: AbortSignal.timeout(30_000), // a hung connection would otherwise stall until the CI job times out
      });
      if (res.ok) return await res.text(); // awaited here so a connection dropped mid-body is retried too
      if (res.status === 404) return null; // past the last page
      error = new Error(`HTTP ${res.status}`);
      retry &&= res.status === 429 || res.status >= 500; // any other status won't change on a retry
      retryAfter = res.headers.get("retry-after");
    } catch (err) {
      error = err; // network blip or timeout
    }
    if (!retry) throw new Error(`${error.message} for ${url}`, { cause: error });
    const wait = retryDelay(attempt, retryAfter);
    console.log(`${error.message} for ${url}, retrying in ${wait / 1000}s`);
    await sleep(wait);
  }
}

// Last run's items by id. In GitHub Actions the checked-out file is old, so use the live site's copy
// (GitHub Pages' default address, which redirects to a custom domain if one is set).
async function loadPrevious() {
  const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? "").split("/");
  try {
    const json = owner ? await get(`https://${owner}.github.io/${repo}/assets/items.json`, 2) : await readFile(OUT, "utf8");
    return new Map(JSON.parse(json).items.map((item) => [item.id, item]));
  } catch {
    return new Map(); // first run, site unreachable or unreadable file: look everything up
  }
}

async function scrapeCategory(category, saleDates, previous) {
  const found = new Map();
  for (let page = 1; ; page++) {
    const body = await get(`${HOST}/${category}/on-sale?format=json&page=${page}`);
    if (!body) break;
    const { content, num_items } = JSON.parse(body);
    for (const cell of content.split(/(?=<div\b[^>]*\sdata-game_id=")/)) {
      const item = parseCell(cell);
      if (item?.id) found.set(item.id, { ...item, category });
    }
    if (num_items < PAGE_SIZE) break;
  }

  const now = Date.now();
  const items = [];
  let reused = 0;
  for (const item of found.values()) {
    const { sales_link } = item;
    // Reusing last run's dates and price saves two requests per item, which is most of what got the scraper rate limited.
    const known = stillValid(previous.get(item.id), item, now);
    if (known) reused++;
    else if (!saleDates.has(sales_link)) saleDates.set(sales_link, parseSaleDates((await get(HOST + sales_link)) ?? ""));
    const { start_date, end_date } = known ?? saleDates.get(sales_link);
    if (!end_date || Date.parse(end_date) <= now) continue;
    // The original price is a nice-to-have: give up on it quickly so one failed lookup can't sink the whole scrape.
    const original_price = known?.original_price ?? parseOriginalPrice((await get(`${item.link}/data.json`, 4).catch(() => null)) ?? "");
    items.push({ ...item, start_date, end_date, original_price });
  }
  const priced = items.filter((item) => item.original_price).length;
  console.log(`${category}: ${items.length} free, ${priced} with an original price, ${reused} reused from the last run`);
  return items;
}

async function main() {
  const previous = await loadPrevious();
  const saleDates = new Map(); // many items share one sale page
  const items = [];
  for (const category of CATEGORIES) items.push(...(await scrapeCategory(category, saleDates, previous)));

  // Zero results almost certainly means itch.io changed its markup; fail instead of publishing an empty site.
  if (items.length === 0) throw new Error("No 100% off items found. Check whether itch.io changed its HTML.");

  await writeFile(OUT, JSON.stringify({ updated_at: new Date().toISOString(), items }));
  console.log(`Wrote ${items.length} items to ${fileURLToPath(OUT)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
