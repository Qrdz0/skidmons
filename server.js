const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

// Roskid (Roblox-compatible) API host. The frontend calls /apisite/* and /v1/* same-origin and we
// reverse-proxy them here. Override with ROSKID_API_BASE if the owners move it.
const ROSKID_API = process.env.ROSKID_API_BASE || 'https://www.roskid.xyz';
const CACHE_MS = 10 * 60 * 1000;
const PORT = process.env.PORT || 3000;
const UA = { 'User-Agent': 'skidmons-tracker' }; // generic, no user identity

// Roskid's catalog search is auth-gated (guests get 401), so we build the limited-item list from
// public user inventories instead — every collectible carries name + recentAveragePrice.
// shortcut: enumerates assets via users 1..INV_SCAN; misses items only held by higher ids.
// Swap to /apisite/catalog/v3/search/items once this server has an auth token/cookie.
const INV_SCAN = Number(process.env.ROSKID_INV_SCAN) || 60;

// pure: merge collectible lists into a deduped item array sorted by RAP desc. Unit-checked below.
function mergeItems(lists) {
  const map = new Map();
  for (const d of lists) for (const x of (d || [])) {
    if (x && x.assetId != null && !map.has(x.assetId)) {
      map.set(x.assetId, { id: x.assetId, name: x.name, rap: x.recentAveragePrice });
    }
  }
  return [...map.values()].sort((a, b) => (b.rap || 0) - (a.rap || 0));
}

let cache = { at: 0, data: null };
async function getItems() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  const ids = Array.from({ length: INV_SCAN }, (_, i) => i + 1);
  const lists = await Promise.all(ids.map(async (id) => {
    try {
      const r = await fetch(ROSKID_API + '/v1/users/' + id + '/assets/collectibles?sortOrder=Asc&limit=100', { headers: UA });
      return r.ok ? (await r.json()).data : [];
    } catch { return []; }
  }));
  cache = { at: Date.now(), data: mergeItems(lists) };
  return cache.data;
}

// --- self-check (node server.js --selftest) ---
if (process.argv.includes('--selftest')) {
  const assert = require('assert');
  const items = mergeItems([
    [{ assetId: 2, name: 'B', recentAveragePrice: 50 }, { assetId: 1, name: 'A', recentAveragePrice: 100 }],
    [{ assetId: 1, name: 'A', recentAveragePrice: 100 }, { assetId: 3, name: 'C', recentAveragePrice: 75 }],
    [null, { name: 'no id' }],
  ]);
  assert.strictEqual(items.length, 3);                      // deduped by assetId, null/no-id dropped
  assert.deepStrictEqual(items.map((i) => i.id), [1, 3, 2]); // sorted by RAP desc
  assert.strictEqual(items[0].name, 'A');
  console.log('selftest ok');
  process.exit(0);
}

const app = express();
app.use(cors());
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false }));

// Reverse-proxy the Roskid API (catalog/economy/inventory/users/friends/thumbnails).
// Roskid 302-redirects requests carrying browser headers (cookies, sec-fetch) to its SPA root,
// so we forward a CLEAN request (only UA/Accept/Content-Type) — which returns JSON, as curl does.
// shortcut: no cookie pass-through, so auth-gated write routes (purchases, friend requests) aren't
// usable here; wire a server-side Roskid token in `headers` below if those are ever needed.
app.use(['/apisite', '/v1'], express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const headers = { 'User-Agent': UA['User-Agent'], Accept: 'application/json' };
  if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
  try {
    const r = await fetch(ROSKID_API + req.originalUrl, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : (req.body && req.body.length ? req.body : undefined),
      redirect: 'manual',
    });
    res.status(r.status);
    const ct = r.headers.get('content-type'); if (ct) res.set('Content-Type', ct);
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.status(502).json({ error: String(e.message || e) }); }
});

app.use(express.static(__dirname, { extensions: ['html'] })); // /catalog -> catalog.html, like GitHub Pages

// Catalog data: the deduped Roskid limited list (name + RAP), cached 10 min.
app.get('/api/items', async (_req, res) => {
  try { res.json(await getItems()); }
  catch (e) { res.status(502).json({ error: String(e.message || e) }); }
});

app.listen(PORT, () => console.log('skidmons on http://localhost:' + PORT + ' -> ' + ROSKID_API));
