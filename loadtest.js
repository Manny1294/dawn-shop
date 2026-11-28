// Dependency-free load test. Usage:
//   node loadtest.js https://your-service.onrender.com [seconds=60] [concurrency=20]
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const seconds = parseInt(process.argv[3] || "60", 10);
const concurrency = parseInt(process.argv[4] || "20", 10);

const prodLat = [];
const checkoutLat = [];
let checkoutErrors = 0, checkoutTotal = 0, otherErrors = 0;
const end = Date.now() + seconds * 1000;

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};

async function worker() {
  let n = 0;
  while (Date.now() < end) {
    n++;
    try {
      if (n % 5 === 0) {
        const t = performance.now();
        const r = await fetch(`${base}/api/checkout`, { method: "POST" });
        checkoutLat.push(performance.now() - t);
        checkoutTotal++;
        if (!r.ok) checkoutErrors++;
        await r.arrayBuffer();
      } else {
        const t = performance.now();
        // empty q = whole catalogue; random page makes every cache key unique
        const page = 1 + Math.floor(Math.random() * 1e6);
        const r = await fetch(`${base}/api/products?page=${page}`);
        await r.arrayBuffer();
        prodLat.push(performance.now() - t);
        if (!r.ok) otherErrors++;
      }
    } catch (e) {
      otherErrors++;
    }
  }
}

(async () => {
  console.log(`Load testing ${base} for ${seconds}s with ${concurrency} workers...`);
  await Promise.all(Array.from({ length: concurrency }, worker));
  const stats = await fetch(`${base}/debug/stats`).then((r) => r.json()).catch(() => ({}));
  console.log("\n=== RESULTS ===");
  console.log(`/api/products  requests=${prodLat.length}  p50=${pct(prodLat, 50)}ms  p95=${pct(prodLat, 95)}ms`);
  console.log(`/api/checkout  requests=${checkoutTotal}  p95=${pct(checkoutLat, 95)}ms  error rate=${checkoutTotal ? ((checkoutErrors / checkoutTotal) * 100).toFixed(1) : 0}%`);
  console.log(`other errors: ${otherErrors}`);
  console.log("server stats:", stats);
})();
