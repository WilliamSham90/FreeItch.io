// node --test scripts/scrape.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCell, parseOriginalPrice, parseSaleDates } from "./scrape.mjs";

// Trimmed copy of a real itch.io browse cell (attribute order is shuffled by itch.io on purpose).
const cell = (saleTag) =>
  `<div dir="auto" class="game_cell has_cover lazy_images" data-game_id="4685877"><div class="game_thumb"><a href="https://waleedzo.itch.io/the-green-light" class="thumb_link game_link"><img height="250" data-lazy_src="https://img.itch.zone/abc/315x250%23c/x.png" width="315"/></a></div><div class="game_cell_data"><div class="game_title"><a data-label="game:4685877:title" href="https://waleedzo.itch.io/the-green-light" data-action="game_grid" class="title game_link">The Green Light &amp; Friends&#039;</a><a title="Pay $0" href="/s/206340/-free-for-7-days" class="price_tag meta_tag sale"><div class="price_value">$0</div><div class="sale_tag">${saleTag}</div></a></div><div title="x" class="game_text">A first-person horror game.</div><div class="game_author"><a data-label="user:8911097" href="https://waleedzo.itch.io">waleedzo</a></div><div class="game_genre">Adventure</div><div class="game_platform"><span class="icon icon-windows8" title="Download for Windows"></span><span class="web_flag">Play in browser</span></div></div></div>`;

test("parses a -100% cell", () => {
  assert.deepEqual(parseCell(cell("-100%")), {
    id: "4685877",
    link: "https://waleedzo.itch.io/the-green-light",
    img_link: "https://img.itch.zone/abc/315x250%23c/x.png",
    title: "The Green Light & Friends'",
    description: "A first-person horror game.",
    author: "waleedzo",
    genre: "Adventure",
    platforms: ["Windows", "Web"],
    sales_link: "/s/206340/-free-for-7-days",
  });
});

test("skips partial discounts and non-https links", () => {
  assert.equal(parseCell(cell("-50%")), null);
  assert.equal(parseCell(cell("-100%").replaceAll("https://waleedzo", "javascript:alert(1)//")), null);
});

test("reads the original price and rejects junk", () => {
  assert.equal(parseOriginalPrice(`{"price":"$0.00","original_price":"$9.99","sale":{"rate":100}}`), "$9.99");
  assert.equal(parseOriginalPrice(`{"original_price":"1.00€"}`), "1.00€");
  assert.equal(parseOriginalPrice(`{"price":"$0.00"}`), null);
  assert.equal(parseOriginalPrice(`{"original_price":"<img src=x onerror=alert(1)>"}`), null);
  assert.equal(parseOriginalPrice("<html>not json</html>"), null);
});

test("reads sale dates", () => {
  const html = `init_Sale('#sale_9253920', {"start_date":"2026-10-17T19:55:00Z","end_date":"2026-10-24T19:55:00Z","id":206340});`;
  assert.deepEqual(parseSaleDates(html), { start_date: "2026-10-17T19:55:00Z", end_date: "2026-10-24T19:55:00Z" });
});
