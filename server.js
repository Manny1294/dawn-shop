// Sandbox ecommerce API. Zero dependencies (Node 18+).
// DELIBERATE FLAWS (fixable with env vars in the Render dashboard):
//   1. Search cache has no size limit        -> CACHE_MAX_ENTRIES=0 (unbounded)
//   2. Anonymous sessions never expire        -> SESSION_TTL_SECONDS=0 (never)
//   3. Product list is not paginated          -> PAGE_SIZE=0 (return everything)
// Result: memory climbs under traffic, /api/products gets slow, and /api/checkout
// starts failing, while /healthz keeps saying everything is fine.

const http = require("http");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const CACHE_MAX_ENTRIES = parseInt(process.env.CACHE_MAX_ENTRIES || "0", 10);
const SESSION_TTL_SECONDS = parseInt(process.env.SESSION_TTL_SECONDS || "0", 10);
const PAGE_SIZE = parseInt(process.env.PAGE_SIZE || "0", 10);
const MEMORY_SOFT_LIMIT_MB = parseInt(process.env.MEMORY_SOFT_LIMIT_MB || "300", 10);
const ENTRY_KB = 4; // size of the payload stored per cache entry / session

// ---- fake catalogue ----
const CATEGORIES = ["shoes", "shirt", "jacket", "bag", "watch", "hat", "belt", "socks"];
const products = Array.from({ length: 5000 }, (_, i) => ({
  id: i + 1,
  name: `${CATEGORIES[i % CATEGORIES.length]} model ${i + 1}`,
  category: CATEGORIES[i % CATEGORIES.length],
  price: Math.round((5 + ((i * 37) % 495)) * 100) / 100,
  description: "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4),
}));

// ---- in-memory state (the leaky part) ----
const cache = new Map();    // query -> { results, padding }
const sessions = new Map(); // sessionId -> { createdAt, cart, padding }

function makePadding() {
  return Buffer.alloc(ENTRY_KB * 1024).fill(1); // fill() forces the pages to be really used
}

function cacheSet(key, value) {
  cache.set(key, { results: value, padding: makePadding() });
  if (CACHE_MAX_ENTRIES > 0) {
    while (cache.size > CACHE_MAX_ENTRIES) {
      cache.delete(cache.keys().next().value); // evict oldest
    }
  }
}

function newSession() {
  const id = crypto.randomUUID();
  sessions.set(id, { createdAt: Date.now(), cart: [], padding: makePadding() });
  return id;
}

if (SESSION_TTL_SECONDS > 0) {
  setInterval(() => {
    const cutoff = Date.now() - SESSION_TTL_SECONDS * 1000;
    for (const [id, s] of sessions) if (s.createdAt < cutoff) sessions.delete(id);
  }, 5000).unref();
}

const rssMB = () => Math.round(process.memoryUsage().rss / 1048576);

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(json);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // Always "healthy" -> Render's dashboard shows green even when the app is degraded.
  if (url.pathname === "/healthz") return send(res, 200, { status: "ok" });

  if (url.pathname === "/debug/stats") {
    return send(res, 200, {
      rssMB: rssMB(),
      cacheEntries: cache.size,
      sessions: sessions.size,
      uptimeSeconds: Math.round(process.uptime()),
      config: { CACHE_MAX_ENTRIES, SESSION_TTL_SECONDS, PAGE_SIZE, MEMORY_SOFT_LIMIT_MB },
    });
  }

  if (url.pathname === "/api/products" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").toLowerCase();
    const page = parseInt(url.searchParams.get("page") || "1", 10);
    const key = `${q}|${page}`;

    // every anonymous request gets a brand-new session that is never cleaned up
    if (!req.headers["x-session-id"]) newSession();

    let results;
    if (cache.has(key)) {
      results = cache.get(key).results;
    } else {
      const filtered = products
        .filter((p) => p.name.includes(q) || p.category.includes(q))
        .sort((a, b) => a.price - b.price);
      results = PAGE_SIZE > 0 ? filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : filtered;
      cacheSet(key, results);
    }
    return send(res, 200, { count: results.length, results });
  }

  if (url.pathname === "/api/checkout" && req.method === "POST") {
    // "validate reservations" by scanning every session: gets slower as sessions pile up
    let reserved = 0;
    for (const s of sessions.values()) reserved += s.cart.length;

    if (rssMB() > MEMORY_SOFT_LIMIT_MB) {
      console.error(`checkout failed: memory ${rssMB()}MB over soft limit ${MEMORY_SOFT_LIMIT_MB}MB`);
      return send(res, 503, { error: "service degraded", reserved });
    }
    return send(res, 200, { orderId: crypto.randomUUID(), reserved });
  }

  send(res, 404, { error: "not found" });
});

server.listen(PORT, () => {
  console.log(`dawn-shop listening on ${PORT}`, { CACHE_MAX_ENTRIES, SESSION_TTL_SECONDS, PAGE_SIZE, MEMORY_SOFT_LIMIT_MB });
});

// periodic log line so the Render log stream shows the trend
setInterval(() => {
  console.log(`stats rss=${rssMB()}MB cache=${cache.size} sessions=${sessions.size}`);
}, 10000).unref();
