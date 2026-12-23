// Rebuilds players.json: the Roskid player leaderboard (name + RAP + verified badge),
// since the user endpoint that carries names/inventoryRap sends no CORS header (unreachable
// from the browser). Baked here (Node, no CORS) and read live by the Leaderboard page.
// No deps (Node 18+ global fetch). Run: node build-players.mjs
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';

const API = process.env.ROSKID_API_BASE || 'https://www.roskid.xyz';
const SCAN = Number(process.env.ROSKID_USER_SCAN) || 300; // shortcut: misses players with id > SCAN
const CHUNK = 25;                                         // concurrency cap, avoids throttling the user endpoint
const UA = { 'User-Agent': 'skidmons-tracker' };          // generic, no user identity

// Ownership-proof phrase: deterministic from the user id so the /verify page and this build agree
// with no shared state. MUST stay byte-identical to phraseFor in skid-pages.js (same WORDS + xorshift32).
const WORDS = ['light', 'day', 'night', 'google', 'skidmons', 'red', 'blue', 'green', 'gold', 'star', 'moon', 'sun', 'fire', 'ice', 'wind', 'wave', 'rock', 'tree', 'cloud', 'rain', 'snow', 'storm', 'river', 'ocean', 'tiger', 'eagle', 'wolf', 'bear', 'lion', 'shark', 'robot', 'ghost'];
function phraseFor(id) {
  let s = (Number(id) >>> 0) || 1, out = [];
  for (let i = 0; i < 5; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; out.push(WORDS[(s >>> 0) % WORDS.length]); }
  return out.join(' ');
}
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
assert.strictEqual(phraseFor(1), 'day day red wave tree');
assert.strictEqual(phraseFor(16), 'tree rain snow wolf red');
// match is case/space-insensitive and substring (phrase can sit inside a longer bio)
assert.ok(norm('My bio!  TREE  RAIN snow wolf  RED  <3').includes(phraseFor(16)));
assert.ok(!norm('just a normal description').includes(phraseFor(16)));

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

// JSON from Roskid, or null. Backs off when rate limited, so a busy moment does not drop players for a day.
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
async function api(path, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(API + path, body
        ? { method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { headers: UA });
      if (r.ok) return await r.json();
      if (r.status !== 429 && r.status < 500) return null; // a real "no", such as an unknown user
    } catch { /* network or cut-off reply: try again */ }
    await sleep(2000 * (attempt + 1));
  }
  console.warn('gave up on', path.split('?')[0]);
  return null;
}

async function fetchUser(id) {
  const u = await api(`/apisite/users/v1/users/${id}`);
  return u && { id: u.id, name: u.displayName || u.name || ('User ' + u.id), username: u.name || '', description: u.description || '', rap: Number(u.inventoryRap) || 0, verified: !!u.hasVerifiedBadge, isBanned: !!u.isBanned };
}

const ids = Array.from({ length: SCAN }, (_, i) => i + 1);
const users = [];
for (let i = 0; i < ids.length; i += CHUNK) {
  users.push(...await Promise.all(ids.slice(i, i + CHUNK).map(fetchUser)));
}

// Extra profile details for every non-banned player: last day online and earlier usernames. Baked because
// the presence endpoint fails the browser's CORS preflight and username-history sends no CORS header.
// Only the day is kept: the build runs once a day, so a time would look more live than it is.
const known = users.filter((u) => u && !u.isBanned);
assert.ok(known.length > 10, 'Roskid API looks down, keeping yesterday\'s files');
const presence = await api('/apisite/presence/v1/presence/users', { userIds: known.map((u) => u.id) });
const seen = Object.fromEntries((presence?.userPresences || []).map((p) => [p.userId, p.lastOnline]));
for (const u of known) u.seen = seen[u.id]?.slice(0, 10);
for (let i = 0; i < known.length; i += CHUNK) {
  await Promise.all(known.slice(i, i + CHUNK).map(async (u) => {
    const old = ((await api(`/apisite/users/v1/users/${u.id}/username-history?limit=50`))?.data || []).map((x) => String(x.name || '').trim());
    u.previous = [...new Set(old)].filter((n) => n && n !== u.username);
  }));
}

// name/displayName -> id (lowercased) for the player search box, all scanned non-banned users,
// not just ranked ones. The username->id endpoint is CORS-blocked, so the browser reads this instead.
const names = {};
for (const u of users) {
  if (!u || u.isBanned) continue;
  // n = displayName || username, for headers; u = exact username; v = Roskid's own verified check
  const e = { id: u.id, n: u.name, u: u.username, v: u.verified || undefined, seen: u.seen, prev: u.previous?.length ? u.previous : undefined };
  if (u.username) names[u.username.toLowerCase()] = e;
  if (u.name && u.name.toLowerCase() !== (u.username || '').toLowerCase()) names[u.name.toLowerCase()] = e;
}
writeFileSync('names.json', JSON.stringify(names));

// Skidmons ownership verification: a user is verified once their profile description contains the
// phrase for their id. Sticky — once verified, stay verified even if they later remove the phrase.
let verified = [];
try { verified = JSON.parse(readFileSync('verified.json', 'utf8')) || []; } catch { verified = []; }
const vset = new Set(verified.map(Number));
for (const u of users) {
  if (!u || u.isBanned || vset.has(u.id)) continue;
  if (norm(u.description).includes(phraseFor(u.id))) vset.add(u.id);
}
verified = [...vset].sort((a, b) => a - b);
writeFileSync('verified.json', JSON.stringify(verified));

const ranked = rank(users);

// full-body avatar thumbnails: the endpoint sends no CORS header (unreachable from the
// browser), but the PNG it points to loads fine in an <img>, so we bake the URL per player.
const avatars = {};
const rIds = ranked.map((u) => u.id);
for (let i = 0; i < rIds.length; i += 100) {
  const found = await api(`/apisite/thumbnails/v1/users/avatar?userIds=${rIds.slice(i, i + 100).join(',')}&size=150x150&format=Png&isCircular=false`);
  for (const a of found?.data || []) if (a.imageUrl) avatars[a.targetId] = a.imageUrl; // a missing one stays blank on the card
}

const players = ranked.map(({ id, name, rap, verified }) => ({ id, name, rap, verified, avatar: avatars[id] || '' }));
writeFileSync('players.json', JSON.stringify(players));
// history.json: one [day, rap, collectibles] row per ranked player per day, for the profile graph.
// shortcut: one file for everyone, grows ~0.4 MB a year at 46 players. Split per player when it gets slow.
async function countCollectibles(id) {
  let n = 0, cursor = '';
  do {
    const page = await api(`/v1/users/${id}/assets/collectibles?sortOrder=Asc&limit=100&cursor=${encodeURIComponent(cursor)}`);
    if (!page) return null;
    n += (page.data || []).length;
    cursor = page.nextPageCursor || '';
  } while (cursor && n < 5000);
  return n;
}
// pure: replace today's row if the build already ran today, otherwise append.
const addDay = (rows, row) => [...rows.filter((r) => r[0] !== row[0]), row];
assert.deepStrictEqual(addDay([['2026-01-01', 1, 1], ['2026-01-02', 2, 2]], ['2026-01-02', 3, 3]), [['2026-01-01', 1, 1], ['2026-01-02', 3, 3]]);

const history = existsSync('history.json') ? JSON.parse(readFileSync('history.json', 'utf8')) : {}; // a corrupt file must stop the build, not wipe the past
const today = new Date().toISOString().slice(0, 10);
for (let i = 0; i < ranked.length; i += CHUNK) {
  await Promise.all(ranked.slice(i, i + CHUNK).map(async (u) => {
    history[u.id] = addDay(history[u.id] || [], [today, u.rap, await countCollectibles(u.id)]);
  }));
}
writeFileSync('history.json', JSON.stringify(history));
console.log(`history.json: ${Object.keys(history).length} players`);
console.log(`players.json: ${players.length} ranked, ${Object.keys(avatars).length} avatars; names.json: ${Object.keys(names).length} name->id; verified.json: ${verified.length} verified (scanned 1..${SCAN}); top: ${players.slice(0, 5).map((p) => p.name + ' ' + p.rap).join(', ')}`);
