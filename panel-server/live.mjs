import '../skid-values.js'; // skidCopies
// Keeps items, the leaderboard and groups fresh between the site's daily builds. Cloudflare starts it on the timers in wrangler.toml.
// Who exists, their names and which groups are biggest still come from the daily build's files.
const ROSKID = 'https://www.roskid.xyz';
const SITE = 'https://skidmons.xyz/';
const PER_RUN = 44; // Cloudflare's free plan allows 50 requests a run

// The players to check this minute. Everyone gets a turn every 5 minutes.
// shortcut: past 220 players a full round takes a minute longer per 44 more, use a paid plan or several timers then
export function turn(ids, minute, most = PER_RUN) {
  const runs = Math.max(5, Math.ceil(ids.length / most));
  return ids.filter((_, i) => i % runs === minute % runs);
}

// The same ranking as build-players.mjs: by value (an item without one counts at its RAP), then RAP.
export function standings(players, items, values, avatars) {
  const raps = new Map(items.map((i) => [i.id, i.rap]));
  return players.map((p) => {
    const own = JSON.parse(p.items);
    const rap = own.reduce((sum, id) => sum + (raps.get(id) ?? 0), 0);
    return { id: p.id, name: p.name, value: own.reduce((sum, id) => sum + (values[id] ?? raps.get(id) ?? 0), 0), rap, verified: !!p.verified, avatar: avatars[p.id] ?? '' };
  }).filter((p) => p.value > 0 || p.rap > 0).sort((a, b) => b.value - a.value || b.rap - a.rap || a.id - b.id);
}

// null when Roskid says no, an error when it is busy or down
async function ask(url, body) {
  const r = await fetch(url, { headers: { 'User-Agent': 'skidmons-tracker', ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
  if (r.ok) return r.json();
  await r.body?.cancel();
  if (r.status === 429 || r.status >= 500) throw new Error(`status ${r.status}`);
  return null;
}
const store = (db, key, data) => db.prepare('INSERT INTO live VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json WHERE json <> excluded.json').bind(key, JSON.stringify(data));
const load = async (db, key, empty) => JSON.parse((await db.prepare('SELECT json FROM live WHERE key = ?').bind(key).first())?.json ?? empty);
const owners = async (db) => (await db.prepare("SELECT id, name, verified, items FROM players WHERE items <> '[]' ORDER BY id").all()).results;
const allItems = async (db) => (await db.prepare('SELECT id, name, rap, type FROM items ORDER BY rap DESC, id').all()).results;

export const read = {
  async items(db) {
    const [items, players] = await Promise.all([allItems(db), owners(db)]);
    const owned = new Set(players.flatMap((p) => JSON.parse(p.items)));
    return items.filter((i) => owned.has(i.id));
  },
  async players(db, values) {
    const [players, items, avatars] = await Promise.all([owners(db), allItems(db), load(db, 'avatars', '{}')]);
    return standings(players, items, values, avatars);
  },
  groups: (db) => load(db, 'groups', '[]'),
  // { player id: { avatar, seen, premium } } for everyone who owns an item
  async owners(db) {
    const [avatars, seen, premium] = await Promise.all([load(db, 'avatars', '{}'), load(db, 'seen', '{}'), load(db, 'premium', '{}')]);
    return Object.fromEntries([...new Set([avatars, seen, premium].flatMap(Object.keys))].map((id) => [id, { avatar: avatars[id], seen: seen[id], premium: premium[id] }]));
  },
};
export const itemDays = async (db, id) => (await db.prepare('SELECT day, rap, value, best, sellers, copies, available, premium, owners, premium_owners, hoarded FROM item_days WHERE item = ? ORDER BY day').bind(id).all()).results;

export async function refreshPlayers(db, minute) {
  const names = new Map(Object.values(await ask(`${SITE}names.json`)).map((p) => [p.id, p]));
  const ids = [...names.keys()].sort((a, b) => a - b);
  const checked = await Promise.allSettled(turn(ids, minute).map(async (id) => {
    // shortcut: reads the first 100 items a player owns, follow nextPageCursor when someone has more
    const page = await ask(`${ROSKID}/v1/users/${id}/assets/collectibles?sortOrder=Asc&limit=100`);
    if (!page?.data) throw new Error('refused'); // private or blocked: keep what was known
    return { id, own: page.data };
  }));
  const found = checked.filter((c) => c.status === 'fulfilled').map((c) => c.value);
  if (!found.length) throw new Error('Roskid did not answer');
  const items = new Map(found.flatMap((p) => p.own).map((i) => [i.assetId, i]));
  await db.batch([ // rows that did not change are not written
    ...found.map(({ id, own }) => db.prepare('INSERT INTO players VALUES (?1, ?2, ?3, ?4) ON CONFLICT (id) DO UPDATE SET name = ?2, verified = ?3, items = ?4 WHERE name <> ?2 OR verified <> ?3 OR items <> ?4')
      .bind(id, names.get(id).n, names.get(id).v ? 1 : 0, JSON.stringify(own.map((i) => i.assetId).sort((a, b) => a - b)))),
    ...[...items.values()].map((i) => db.prepare('INSERT INTO items VALUES (?1, ?2, ?3, ?4) ON CONFLICT (id) DO UPDATE SET name = ?2, rap = ?3, type = ?4 WHERE name <> ?2 OR rap <> ?3 OR type <> ?4')
      .bind(i.assetId, i.name, Number(i.recentAveragePrice) || 0, String(i.assetTypeId ?? ''))),
    db.prepare('DELETE FROM players WHERE id NOT IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)), // banned since
  ]);
  return `${found.length} of ${checked.length} players`;
}

// Item charts, who has premium and when owners were last online. At most 24 + 18 requests a run, plus one per 100 owners
export async function refreshItems(db, run, values, day) {
  const [items, players, premium] = await Promise.all([allItems(db), owners(db), load(db, 'premium', '{}')]);
  const ids = players.map((p) => p.id), seen = {};
  await Promise.allSettled(turn(ids, run, 18).map(async (id) => {
    const level = await ask(`${ROSKID}/apisite/premiumfeatures/v1/users/${id}/validate-membership`); // 0 is no membership
    if (typeof level === 'number' || typeof level === 'boolean') premium[id] = Number(level) > 0;
  }));
  for (let i = 0; i < ids.length; i += 100) {
    const page = await ask(`${ROSKID}/apisite/presence/v1/presence/users`, { userIds: ids.slice(i, i + 100) }).catch(() => null);
    for (const p of page?.userPresences ?? []) if (p.lastOnline) seen[p.userId] = `${p.lastOnline.slice(0, 19)}Z`;
  }
  const looks = (await Promise.allSettled(turn(items, run, 12).map(async (item) => {
    // shortcut: counts the first 100 copies and sellers of an item, follow nextPageCursor when one has more
    const [copies, sellers] = await Promise.all([ask(`${ROSKID}/apisite/inventory/v2/assets/${item.id}/owners?limit=100`), ask(`${ROSKID}/apisite/economy/v1/assets/${item.id}/resellers?limit=100`)]);
    if (!copies?.data?.length || !sellers?.data) throw new Error('refused');
    const c = skidCopies(copies.data, (id) => premium[id]), prices = sellers.data.map((s) => s.price).filter((p) => p > 0);
    return [item.id, day, item.rap, values[item.id] ?? item.rap, prices.length ? Math.min(...prices) : null, prices.length, c.copies, c.available, c.premium, c.owners, c.premiumOwners, c.hoarded];
  }))).filter((l) => l.status === 'fulfilled').map((l) => l.value);
  await db.batch([
    store(db, 'premium', premium),
    ...(Object.keys(seen).length ? [store(db, 'seen', seen)] : []),
    ...looks.map((l) => db.prepare('INSERT OR REPLACE INTO item_days VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(...l)),
  ]);
  return `${looks.length} items, ${Object.keys(seen).length} players seen`;
}

export async function refreshGroups(db) {
  const groups = await ask(`${SITE}groups.json`);
  const counts = new Map();
  await Promise.allSettled([...new Set(groups.map((g) => g.owner?.id).filter(Boolean))].map(async (id) => {
    for (const { group } of (await ask(`${ROSKID}/v2/users/${id}/groups/roles`))?.data ?? []) counts.set(group.id, group);
  }));
  const icons = await ask(`${ROSKID}/apisite/thumbnails/v1/groups/icons?groupIds=${groups.map((g) => g.id).join()}&size=150x150&format=Png`).catch(() => null);
  for (const g of groups) {
    g.name = counts.get(g.id)?.name ?? g.name;
    g.members = counts.get(g.id)?.memberCount ?? g.members;
    g.icon = icons?.data?.find((i) => i.targetId === g.id)?.imageUrl || g.icon;
  }
  const avatars = await load(db, 'avatars', '{}');
  const ids = (await owners(db)).map((p) => p.id);
  for (let i = 0; i < ids.length; i += 100) {
    const page = await ask(`${ROSKID}/apisite/thumbnails/v1/users/avatar?userIds=${ids.slice(i, i + 100).join()}&size=150x150&format=Png&isCircular=false`).catch(() => null);
    for (const a of page?.data ?? []) if (a.imageUrl) avatars[a.targetId] = a.imageUrl;
  }
  await db.batch([store(db, 'groups', groups.sort((a, b) => b.members - a.members || a.id - b.id)), store(db, 'avatars', avatars)]);
  return `${groups.length} groups, ${ids.length} avatars`;
}
