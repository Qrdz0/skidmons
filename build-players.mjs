// Rebuilds the site's data files from Roskid: items.json (every limited found in a public inventory),
// players.json (leaderboard), groups.json (biggest groups), names.json (search and profile details), history.json and verified.json.
// Item values come from values.json, a copy of the one the panel (/panel) saves in skidmons-team-values. The user endpoints send
// no CORS header, so the browser reads these files instead.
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

// { assetId: value } set by the Value Team. The site drops malformed entries, so the totals must drop the same ones.
await import('./skid-values.js');
const { cleanValues, cleanTags } = globalThis.skidValues;
assert.deepStrictEqual(cleanValues({ 1: 5, 2: -1, 3: '9', 4: 1.5, x: 7, 6: 0 }), { 1: 5, 6: 0 });
assert.deepStrictEqual([cleanTags({ 1: ['rare'], 2: 5, 3: null }), cleanValues(null)], [{ 1: ['rare'] }, {}]);
const VALUES = cleanValues(JSON.parse(readFileSync('values.json', 'utf8')));
const valueOf = (item) => VALUES[item.assetId] ?? (Number(item.recentAveragePrice) || 0);

// pure: keep players worth something, not banned, sort by value then RAP.
function rank(users) {
  return users
    .filter((u) => u && !u.isBanned && (u.value > 0 || u.rap > 0))
    .sort((a, b) => b.value - a.value || b.rap - a.rap);
}
assert.deepStrictEqual(
  rank([
    { id: 1, value: 50, rap: 50 }, { id: 2, value: 0, rap: 0 }, { id: 5, value: 300, rap: 0 },
    { id: 3, value: 200, rap: 9 }, { id: 4, value: 999, rap: 999, isBanned: true },
  ]).map((u) => u.id),
  [5, 3, 1]
);

// Every collectible a player owns, or null when their inventory is private.
async function inventory(id) {
  const out = [];
  let cursor = '';
  do {
    const page = await api(`/v1/users/${id}/assets/collectibles?sortOrder=Asc&limit=100&cursor=${encodeURIComponent(cursor)}`);
    if (!page) return null;
    out.push(...(page.data || []));
    cursor = page.nextPageCursor || '';
  } while (cursor && out.length < 5000);
  return out;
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
    u.items = await inventory(u.id);
    u.groups = (await api(`/v2/users/${u.id}/groups/roles`))?.data || [];
    u.value = u.items ? u.items.reduce((sum, i) => sum + valueOf(i), 0) : u.rap;
  }));
}

// items.json: every limited anyone publicly owns, highest RAP first.
const items = new Map();
for (const u of known) for (const i of u.items || []) if (!items.has(i.assetId)) items.set(i.assetId, { id: i.assetId, name: i.name, rap: i.recentAveragePrice, type: i.assetTypeId });
assert.ok(items.size > 0, 'no items found, keeping yesterday\'s files');
writeFileSync('items.json', JSON.stringify([...items.values()].sort((a, b) => (b.rap || 0) - (a.rap || 0))));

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

// groups.json: the 10 biggest groups. Roskid's group list needs a login, so they are found through their members.
// 1200769 is Roskid's built-in staff group: it always claims 100 members, whoever is in it.
function biggestGroups(users) {
  const found = new Map();
  for (const u of users) for (const { group, role } of u.groups || []) {
    if (group.id === 1200769) continue;
    const g = found.get(group.id) || { id: group.id, name: group.name, members: group.memberCount };
    if (role.rank === 255) g.owner = { id: u.id, name: u.name };
    found.set(group.id, g);
  }
  return [...found.values()].sort((a, b) => b.members - a.members || a.id - b.id).slice(0, 10);
}
const inGroup = (id, memberCount, rank) => ({ group: { id, name: 'g' + id, memberCount }, role: { rank } });
assert.deepStrictEqual(biggestGroups([{ id: 1, name: 'a', groups: [inGroup(7, 2, 1), inGroup(1200769, 100, 1)] }, { id: 2, name: 'b', groups: [inGroup(7, 2, 255), inGroup(8, 5, 1)] }, { id: 3 }]),
  [{ id: 8, name: 'g8', members: 5 }, { id: 7, name: 'g7', members: 2, owner: { id: 2, name: 'b' } }]);
const groups = biggestGroups(known);

// full-body avatar thumbnails: the endpoint sends no CORS header (unreachable from the
// browser), but the PNG it points to loads fine in an <img>, so we bake the URL per player.
const avatars = {};
const rIds = ranked.map((u) => u.id);
for (let i = 0; i < rIds.length; i += 100) {
  const found = await api(`/apisite/thumbnails/v1/users/avatar?userIds=${rIds.slice(i, i + 100).join(',')}&size=150x150&format=Png&isCircular=false`);
  for (const a of found?.data || []) if (a.imageUrl) avatars[a.targetId] = a.imageUrl; // a missing one stays blank on the card
}

const players = ranked.map(({ id, name, value, rap, verified }) => ({ id, name, value, rap, verified, avatar: avatars[id] || '' }));
writeFileSync('players.json', JSON.stringify(players));
if (groups.length) { // none found means the endpoint is down: keep yesterday's
  const icons = await api(`/apisite/thumbnails/v1/groups/icons?groupIds=${groups.map((g) => g.id).join(',')}&size=150x150&format=Png`);
  for (const g of groups) g.icon = icons?.data?.find((i) => i.targetId === g.id)?.imageUrl || '';
  writeFileSync('groups.json', JSON.stringify(groups));
}
// history.json: one [day, rap, collectibles, value] row per ranked player per day, for the profile graph.
// Rows from before values existed have no value; the graph uses their RAP.
// shortcut: one file for everyone, grows ~0.5 MB a year at 50 players. Split per player when it gets slow.
// pure: replace today's row if the build already ran today, otherwise append.
const addDay = (rows, row) => [...rows.filter((r) => r[0] !== row[0]), row];
assert.deepStrictEqual(addDay([['2026-01-01', 1, 1], ['2026-01-02', 2, 2]], ['2026-01-02', 3, 3]), [['2026-01-01', 1, 1], ['2026-01-02', 3, 3]]);

const history = existsSync('history.json') ? JSON.parse(readFileSync('history.json', 'utf8')) : {}; // a corrupt file must stop the build, not wipe the past
const today = new Date().toISOString().slice(0, 10);
for (const u of ranked) history[u.id] = addDay(history[u.id] || [], [today, u.rap, u.items ? u.items.length : null, u.value]);
writeFileSync('history.json', JSON.stringify(history));
console.log(`items.json: ${items.size} items, ${Object.keys(VALUES).length} with a set value`);
console.log(`groups.json: ${groups.map((g) => `${g.name} ${g.members}`).join(', ')}`);
console.log(`history.json: ${Object.keys(history).length} players`);
console.log(`players.json: ${players.length} ranked, ${Object.keys(avatars).length} avatars; names.json: ${Object.keys(names).length} name->id; verified.json: ${verified.length} verified (scanned 1..${SCAN}); top: ${players.slice(0, 5).map((p) => p.name + ' ' + p.value).join(', ')}`);
