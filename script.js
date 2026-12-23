const CATEGORY_LABELS = {
  games: "Games",
  "game-assets": "Game assets",
  tools: "Tools",
  books: "Books",
  comics: "Comics",
  "physical-games": "Physical games",
  soundtracks: "Soundtracks",
  "game-mods": "Mods",
  misc: "Other",
};

const SORTS = {
  newest: (a, b) => (Date.parse(b.start_date) || 0) - (Date.parse(a.start_date) || 0), // no start date sorts last
  ending: (a, b) => Date.parse(a.end_date) - Date.parse(b.end_date),
};

const $ = (selector) => document.querySelector(selector);
const root = document.documentElement;
const grid = $("#grid");
const chips = $("#categories");
const status = $("#status");
const search = $("#search");
const hideViewed = $("#hide-viewed");
const about = $("#about");

// GSAP is an enhancement: without it or with reduced motion, everything still works, just without animation.
const hasGsap = "gsap" in window && "Flip" in window;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const canAnimate = () => hasGsap && !reduceMotion.matches;
if (hasGsap) gsap.registerPlugin(Flip);
else root.classList.remove("motion");

// localStorage can throw (private mode, blocked storage); the site works without it.
const store = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
};

const viewed = store.get("viewed-items", {});
const saved = store.get("filters", {});
const filters = {
  query: "",
  sort: saved.sort in SORTS ? saved.sort : "newest",
  categories: Array.isArray(saved.categories) ? saved.categories : [],
  hideViewed: saved.hideViewed === true,
};

let items = [];
let flip;
let enter;

const onScreen = (el) => {
  const box = el.getBoundingClientRect(); // all zeros for a hidden card
  return box.bottom > 0 && box.top < innerHeight;
};

const timeLeft = (endDate) => {
  const mins = Math.floor((Date.parse(endDate) - Date.now()) / 60000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor(mins / 60) % 24;
  const text = days ? `${days}d ${hours}h left` : hours ? `${hours}h ${mins % 60}m left` : `${Math.max(mins, 1)}m left`;
  return { text, urgency: days < 1 ? "last" : days < 3 ? "soon" : "" };
};

const timeAgo = (iso) => {
  const mins = Math.round((Date.parse(iso) - Date.now()) / 60000);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (Math.abs(mins) < 60) return rtf.format(mins, "minute");
  if (Math.abs(mins) < 1440) return rtf.format(Math.round(mins / 60), "hour");
  return rtf.format(Math.round(mins / 1440), "day");
};

function createCard(item) {
  const card = $("#card-template").content.firstElementChild.cloneNode(true);
  const part = (selector) => card.querySelector(selector);
  card.dataset.id = item.id;
  card.classList.toggle("is-viewed", Boolean(viewed[item.id]));
  part(".card-link").href = item.link;

  const img = part("img");
  img.addEventListener("error", () => img.remove(), { once: true });
  if (item.img_link) img.src = item.img_link;
  else img.remove();

  if (item.original_price) part(".price-was s").textContent = item.original_price;
  else part(".price-was").remove();

  part(".card-title").textContent = item.title;
  part(".card-author").textContent = item.author ? `by ${item.author}` : "";
  part(".card-desc").textContent = item.description;
  part(".card-category").textContent = CATEGORY_LABELS[item.category] ?? item.category;

  const { text, urgency } = timeLeft(item.end_date);
  const ends = part(".card-ends");
  ends.textContent = text;
  if (urgency) ends.dataset.urgency = urgency;
  return card;
}

function createChip(category, label) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip";
  chip.dataset.category = category;
  chip.append(label, document.createElement("small"));
  return chip;
}

function updateChips(pool) {
  const counts = { all: pool.length };
  for (const item of pool) counts[item.category] = (counts[item.category] ?? 0) + 1;
  for (const chip of chips.children) {
    const { category } = chip.dataset;
    chip.querySelector("small").textContent = counts[category] ?? 0;
    const pressed = category === "all" ? filters.categories.length === 0 : filters.categories.includes(category);
    chip.setAttribute("aria-pressed", pressed);
  }
}

function render({ animate = true } = {}) {
  const query = filters.query.trim().toLowerCase();
  const pool = items.filter((item) => (!query || item.haystack.includes(query)) && !(filters.hideViewed && viewed[item.id]));
  const shown = pool
    .filter((item) => filters.categories.length === 0 || filters.categories.includes(item.category))
    .sort(SORTS[filters.sort]);

  updateChips(pool);

  // Flip: record where the cards are, change the layout, then animate from the old positions to the new ones.
  // Only cards on screen take part: with hundreds of deals, animating all of them froze the page for over a second.
  const useFlip = animate && canAnimate();
  flip?.progress(1);
  enter?.progress(1);
  const before = useFlip ? [...grid.children].filter(onScreen) : [];
  const state = useFlip && Flip.getState(before);
  const visible = new Set(shown);
  for (const item of items) item.el.hidden = !visible.has(item);
  grid.append(...shown.map((item) => item.el));

  if (state) {
    const clean = { clearProps: "opacity,visibility,transform" };
    const entering = shown.map((item) => item.el).filter((el) => !before.includes(el) && onScreen(el));
    flip = Flip.from(state, {
      duration: 0.55,
      ease: "power2.inOut",
      absoluteOnLeave: true, // keeps the grid's height stable so the page doesn't jump
      onLeave: (els) => gsap.to(els, { autoAlpha: 0, scale: 0.9, duration: 0.3 }),
      onComplete: () => gsap.set(before, clean), // the cards that left are display:none by now; drop the fade's inline styles
    });
    enter = gsap.from(entering, { autoAlpha: 0, scale: 0.9, duration: 0.4, delay: 0.15, ...clean });
  }

  status.textContent =
    shown.length === items.length ? `Showing all ${items.length} deals` : `Showing ${shown.length} of ${items.length} deals`;
  $("#empty").hidden = shown.length > 0 || items.length === 0;
  store.set("filters", { sort: filters.sort, categories: filters.categories, hideViewed: filters.hideViewed });

  // If the list got shorter while scrolled far down, bring the top of the results back into view.
  const top = grid.getBoundingClientRect().top + scrollY - $(".filters").offsetHeight - 16;
  if (animate && scrollY > top) scrollTo({ top, behavior: canAnimate() ? "smooth" : "auto" });
}

function markViewed(event) {
  const card = event.target.closest(".card");
  if (!card || (event.type === "auxclick" && event.button !== 1)) return;
  viewed[card.dataset.id] = true;
  store.set("viewed-items", viewed);
  card.classList.add("is-viewed");
}

function introHero() {
  if (!canAnimate()) return root.classList.remove("motion");
  gsap
    .timeline({ defaults: { ease: "power3.out" } })
    .from(".headline .line > span", { yPercent: 110, autoAlpha: 0, duration: 0.9, stagger: 0.12 })
    .from(".lede, .filters", { y: 16, autoAlpha: 0, duration: 0.6, stagger: 0.08 }, 0.35);
}

function introCards() {
  if (!canAnimate()) return;
  const count = $("#count");
  gsap.from(count, { textContent: 0, snap: { textContent: 1 }, duration: 1.2, ease: "power2.out" });
  const firstScreen = [...grid.children].filter((el) => !el.hidden && el.getBoundingClientRect().top < innerHeight);
  gsap.from(firstScreen, {
    y: 32,
    autoAlpha: 0,
    duration: 0.6,
    ease: "power3.out",
    stagger: 0.04,
    delay: 0.3,
    clearProps: "opacity,visibility,transform",
  });
}

async function init() {
  introHero();

  let data;
  try {
    // no-cache revalidates with the server, so a fresh scrape shows up without a manual reload
    const response = await fetch("assets/items.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch {
    $("#count").textContent = "—";
    status.textContent = "Couldn't load the deals. Refresh the page to try again.";
    return;
  }

  const now = Date.now();
  items = data.items
    .filter((item) => Date.parse(item.end_date) > now)
    .map((item) => ({
      ...item,
      haystack: `${item.title} ${item.author} ${item.genre} ${item.description}`.toLowerCase(),
      el: createCard(item),
    }));

  $("#count").textContent = items.length;
  $("#updated").append(` Last checked ${timeAgo(data.updated_at)}.`);

  const present = Object.keys(CATEGORY_LABELS).filter((category) => items.some((item) => item.category === category));
  chips.append(createChip("all", "All"), ...present.map((category) => createChip(category, CATEGORY_LABELS[category])));
  filters.categories = filters.categories.filter((category) => present.includes(category));

  search.value = filters.query;
  hideViewed.checked = filters.hideViewed;
  document.querySelector(`input[name="sort"][value="${filters.sort}"]`).checked = true;

  grid.append(...items.map((item) => item.el));
  render({ animate: false });
  if (items.length === 0) status.textContent = "No 100% off deals right now. Check back in a few hours.";
  introCards();
}

chips.addEventListener("click", (event) => {
  const category = event.target.closest(".chip")?.dataset.category;
  if (!category) return;
  if (category === "all") filters.categories = [];
  else if (filters.categories.includes(category)) filters.categories = filters.categories.filter((c) => c !== category);
  else filters.categories = [...filters.categories, category];
  render();
});

let searchTimer;
search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    filters.query = search.value;
    render();
  }, 150);
});

document.querySelectorAll('input[name="sort"]').forEach((radio) =>
  radio.addEventListener("change", () => {
    filters.sort = radio.value;
    render();
  }),
);

hideViewed.addEventListener("change", () => {
  filters.hideViewed = hideViewed.checked;
  render();
});

$("#reset").addEventListener("click", () => {
  Object.assign(filters, { query: "", categories: [], hideViewed: false });
  search.value = "";
  hideViewed.checked = false;
  render();
});

grid.addEventListener("click", markViewed);
grid.addEventListener("auxclick", markViewed);

$("#theme-toggle").addEventListener("click", () => {
  const current = root.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  root.dataset.theme = current === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("theme", root.dataset.theme);
  } catch {}
});

$("#about-open").addEventListener("click", () => {
  about.showModal();
  if (canAnimate()) gsap.fromTo(about, { y: 24, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.35, ease: "power3.out" });
});
// A click whose target is the <dialog> itself landed on the backdrop.
about.addEventListener("click", (event) => event.target === about && about.close());

init();
