// Rebuilds players.json: the Roskid player leaderboard (name + RAP + verified badge),
// since the user endpoint that carries names/inventoryRap sends no CORS header (unreachable
// from the browser). Baked here (Node, no CORS) and read live by the Leaderboard page.
// No deps (Node 18+ global fetch). Run: node build-players.mjs
import { writeFileSync } from 'node:fs';
import assert from 'node:assert';

const API = process.env.ROSKID_API_BASE || 'https://www.roskid.xyz';
const SCAN = Number(process.env.ROSKID_USER_SCAN) || 300; // shortcut: misses players with id > SCAN
const CHUNK = 25;                                         // concurrency cap, avoids throttling the user endpoint
const UA = { 'User-Agent': 'skidmons-tracker' };          // generic, no user identity

// pure: keep ranked players (rap>0, not banned), sort by RAP desc.
function rank(users) {
  return users
    .filter((u) => u && !u.isBanned && Number(u.rap) > 0)
    .sort((a, b) => b.rap - a.rap);
}

// self-check: drops rap<=0 and banned, sorts desc
assert.deepStrictEqual(
  rank([
    { id: 1, name: 'a', rap: 50 }, { id: 2, name: 'b', rap: 0 },
    { id: 3, name: 'c', rap: 200 }, { id: 4, name: 'd', rap: 999, isBanned: true },
  ]).map((u) => u.id),
  [3, 1]
);

async function fetchUser(id) {
  try {
    const r = await fetch(`${API}/apisite/users/v1/users/${id}`, { headers: UA });
    if (!r.ok) return null;
    const u = await r.json();
    return { id: u.id, name: u.displayName || u.name || ('User ' + u.id), rap: Number(u.inventoryRap) || 0, verified: !!u.hasVerifiedBadge, isBanned: !!u.isBanned };
  } catch { return null; }
}

const ids = Array.from({ length: SCAN }, (_, i) => i + 1);
const users = [];
for (let i = 0; i < ids.length; i += CHUNK) {
  users.push(...await Promise.all(ids.slice(i, i + CHUNK).map(fetchUser)));
}

const players = rank(users).map(({ id, name, rap, verified }) => ({ id, name, rap, verified }));
writeFileSync('players.json', JSON.stringify(players));
console.log(`players.json: ${players.length} ranked players (scanned 1..${SCAN}); top: ${players.slice(0, 5).map((p) => p.name + ' ' + p.rap).join(', ')}`);
