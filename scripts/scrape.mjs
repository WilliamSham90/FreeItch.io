// Collects every 100%-off item listed on itch.io's "on sale" pages into assets/items.json.
// Usage: node scripts/scrape.mjs   (Node 20+, no dependencies)
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const HOST = "https://itch.io";
const CATEGORIES = ["games", "game-assets", "tools", "books", "comics", "physical-games", "soundtracks", "game-mods", "misc"];
const PAGE_SIZE = 36; // itch.io returns at most 36 cells per page
const DELAY_MS = 250; // be polite between requests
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

async function get(url, tries = 5) {
  for (let attempt = 1; ; attempt++) {
    await sleep(DELAY_MS);
    try {
      const res = await fetch(url, { headers: { "user-agent": "itch Sale (+https://github.com/WilliamSham90/FreeItch.io)" } });
      if (res.ok) return res.text();
      if (res.status === 404) return null; // past the last page
      if (attempt >= tries) throw new Error(`HTTP ${res.status} for ${url}`);
    } catch (err) {
      if (attempt >= tries) throw err;
    }
    await sleep(2000 * attempt); // 429 / 5xx / network blip: back off and retry
  }
}

async function scrapeCategory(category, saleDates) {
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
  for (const { sales_link, ...item } of found.values()) {
    if (!saleDates.has(sales_link)) saleDates.set(sales_link, parseSaleDates((await get(HOST + sales_link)) ?? ""));
    const dates = saleDates.get(sales_link);
    if (!dates.end_date || Date.parse(dates.end_date) <= now) continue;
    // The original price is a nice-to-have: one failed lookup shouldn't sink the whole scrape.
    const data = await get(`${item.link}/data.json`).catch(() => null);
    items.push({ ...item, ...dates, original_price: parseOriginalPrice(data ?? "") });
  }
  const priced = items.filter((item) => item.original_price).length;
  console.log(`${category}: ${items.length} free, ${priced} with an original price`);
  return items;
}

async function main() {
  const saleDates = new Map(); // many items share one sale page
  const items = [];
  for (const category of CATEGORIES) items.push(...(await scrapeCategory(category, saleDates)));

  // Zero results almost certainly means itch.io changed its markup; fail instead of publishing an empty site.
  if (items.length === 0) throw new Error("No 100% off items found. Check whether itch.io changed its HTML.");

  await writeFile(OUT, JSON.stringify({ updated_at: new Date().toISOString(), items }));
  console.log(`Wrote ${items.length} items to ${fileURLToPath(OUT)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
