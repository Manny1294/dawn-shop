# dawn-shop-api: sandbox incident for Render

A tiny ecommerce API (Node 18+, zero dependencies) with a deliberate flaw.
No real data, no real keys, no database. Safe to deploy as a sandbox.

## Endpoints
- GET  /api/products?q=&page=   product list (5,000 fake items)
- POST /api/checkout            fake checkout
- GET  /healthz                 always returns 200 (so Render shows "healthy")
- GET  /debug/stats             memory, cache size, session count, active config

## The flaw (three env vars in Render)
| Env var              | Bad value | Effect                                         | Fix example |
|----------------------|-----------|------------------------------------------------|-------------|
| CACHE_MAX_ENTRIES    | 0         | search cache grows forever                     | 100         |
| SESSION_TTL_SECONDS  | 0         | anonymous sessions never expire                | 30          |
| PAGE_SIZE            | 0         | whole catalogue returned on every request      | 20          |
| MEMORY_SOFT_LIMIT_MB | 300       | checkout returns 503 above this RSS (keep)     | keep at 300 |

## Deploy
1. Push this folder to a new GitHub repo.
2. Render: New > Blueprint (uses render.yaml) or New > Web Service (build: `npm install`, start: `npm start`).
3. Keep the "bad" env vars from render.yaml as they are.

## Reproduce the incident
    node loadtest.js https://YOUR-SERVICE.onrender.com 60 20

## Measurable limits (your pass/fail for the fix)
Local test, same machine, 30s load:
| Metric                    | Broken | Fixed |
|---------------------------|--------|-------|
| /api/products p95         | 212 ms | 35 ms |
| /api/checkout error rate  | 21%    | 0%    |
| Memory (RSS)              | 361 MB (still climbing) | 168 MB (flat) |

Render's free tier is much slower than a laptop, so run the broken version once
on Render and set YOUR targets from that baseline, for example:
- p95 /api/products under 300 ms
- checkout error rate under 1%
- RSS flat (not climbing) for 5 minutes under load

## Conflicting evidence built in
- Dashboard + /healthz say healthy while checkout returns 503.
- The slowdown is gradual, so the latest deploy may look innocent.
- Memory growth (leak) and slow responses (no pagination) are two separate causes.
