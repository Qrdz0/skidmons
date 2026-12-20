// Rebuilds items.json: the deduped Roskid limited list (name + RAP) from public user inventories,
// since Roskid's catalog search is auth-gated. No deps (Node 18+ global fetch).
// Run: node build-items.mjs   — the "Refresh items.json" workflow runs this on a schedule.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert';

const API = process.env.ROSKID_API_BASE || 'https://www.roskid.xyz';
const SCAN = Number(process.env.ROSKID_INV_SCAN) || 60; // shortcut: misses items held only by ids > SCAN
const UA = { 'User-Agent': 'skidmons-tracker' };         // generic, no user identity

// pure: merge collectible lists into a deduped item array sorted by RAP desc.
function mergeItems(lists) {
  const map = new Map();
  for (const d of lists) for (const x of (d || [])) {
    if (x && x.assetId != null && !map.has(x.assetId)) {
      map.set(x.assetId, { id: x.assetId, name: x.name, rap: x.recentAveragePrice });
    }
  }
  return [...map.values()].sort((a, b) => (b.rap || 0) - (a.rap || 0));
}

// self-check: dedupe by assetId + sort by RAP desc
assert.deepStrictEqual(
  mergeItems([
    [{ assetId: 2, name: 'B', recentAveragePrice: 50 }, { assetId: 1, name: 'A', recentAveragePrice: 100 }],
    [{ assetId: 1, name: 'A', recentAveragePrice: 100 }],
  ]).map((i) => i.id),
  [1, 2]
);

const ids = Array.from({ length: SCAN }, (_, i) => i + 1);
const lists = await Promise.all(ids.map(async (id) => {
  try {
    const r = await fetch(`${API}/v1/users/${id}/assets/collectibles?sortOrder=Asc&limit=100`, { headers: UA });
    return r.ok ? (await r.json()).data : [];
  } catch { return []; }
}));

const items = mergeItems(lists);
writeFileSync('items.json', JSON.stringify(items));
console.log(`items.json: ${items.length} items`);
