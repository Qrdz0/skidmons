// Password server for /panel (Cloudflare Worker + D1). Anyone can read values, tags and badges.
// Changing them needs a password: team passwords change items, only the owner's also handles passwords and badges.
const TAGS = ['rare', 'projected'];
const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz'; // 32 of them, so every random byte maps evenly
const newPassword = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => LETTERS[b & 31]).join('').replace(/.{6}(?=.)/g, '$&-');
// A fast hash is enough only because passwords are 120 random bits. Never let people choose their own.
export async function hash(password) {
  const bytes = new TextEncoder().encode(password.toLowerCase().replace(/[^a-z0-9]/g, ''));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' };
const reply = (data, status = 200, cache = 'no-store') => Response.json(data, { status, headers: { ...CORS, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });
const isId = (id) => /^[1-9]\d{0,14}$/.test(String(id));
const isObject = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

const read = {
  values: async (db) => Object.fromEntries((await db.prepare('SELECT id, value FROM item_values').all()).results.map((r) => [r.id, r.value])),
  tags: async (db) => Object.fromEntries((await db.prepare('SELECT id, tags FROM item_tags').all()).results.map((r) => [r.id, r.tags.split(',')])),
  team: async (db) => (await db.prepare('SELECT id FROM badges').all()).results.map((r) => r.id),
};
const people = async (db) => (await db.prepare('SELECT name, owner FROM people ORDER BY owner DESC, name').all()).results.map((p) => ({ name: p.name, owner: !!p.owner }));

const actions = {
  async login({ db, me }) {
    const [values, tags] = await Promise.all([read.values(db), read.tags(db)]);
    return { name: me.name, owner: !!me.owner, values, tags, ...(me.owner && { people: await people(db), team: await read.team(db) }) };
  },
  // { values: { id: number, or null to use RAP }, tags: { id: ['rare', 'projected'] } }, changed items only
  async save({ db, body }) {
    const { values = {}, tags = {} } = body;
    if (!isObject(values) || !isObject(tags)) throw new Refused(400, 'That save was not readable');
    const changes = [
      ...Object.entries(values).map(([id, value]) => {
        if (!isId(id) || !(value === null || (Number.isInteger(value) && value >= 0 && value < 1e12))) throw new Refused(400, 'Values must be whole numbers, like 1,200');
        return value === null ? db.prepare('DELETE FROM item_values WHERE id = ?').bind(Number(id))
          : db.prepare('INSERT INTO item_values VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value').bind(Number(id), value);
      }),
      ...Object.entries(tags).map(([id, list]) => {
        if (!isId(id) || !Array.isArray(list) || !list.every((t) => TAGS.includes(t))) throw new Refused(400, 'Items can only be tagged Rare or Projected');
        const picked = TAGS.filter((t) => list.includes(t)).join();
        return picked ? db.prepare('INSERT INTO item_tags VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET tags = excluded.tags').bind(Number(id), picked)
          : db.prepare('DELETE FROM item_tags WHERE id = ?').bind(Number(id));
      }),
    ];
    if (changes.length > 500) throw new Refused(400, 'Too many changes at once');
    if (changes.length) await db.batch(changes); // all or nothing
    return { values: await read.values(db), tags: await read.tags(db) };
  },
  async password({ db, body, me }) {
    owner(me);
    const name = String(body.name ?? '').trim();
    if (!/^[A-Za-z][\w -]{0,19}$/.test(name)) throw new Refused(400, 'Use a name of up to 20 letters, numbers or spaces, starting with a letter');
    const password = newPassword();
    await db.prepare('INSERT INTO people (name, hash) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET hash = excluded.hash').bind(name, await hash(password)).run();
    return { password, people: await people(db) };
  },
  async 'remove-password'({ db, body, me }) {
    owner(me);
    await db.prepare('DELETE FROM people WHERE name = ? AND owner = 0').bind(String(body.name ?? '')).run(); // never the owner, or nobody could get back in
    return { people: await people(db) };
  },
  async badge({ db, body, me }) {
    owner(me);
    if (!isId(body.id)) throw new Refused(400, 'That is not a Roskid player');
    await db.prepare(body.on ? 'INSERT OR IGNORE INTO badges VALUES (?)' : 'DELETE FROM badges WHERE id = ?').bind(Number(body.id)).run();
    return { team: await read.team(db) };
  },
};
function owner(me) { if (!me.owner) throw new Refused(403, 'Only the owner can do that'); }

export default {
  async fetch(request, { DB: db }) {
    try {
      const path = new URL(request.url).pathname.slice(1);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      const file = path.endsWith('.json') && path.slice(0, -5);
      if (request.method === 'GET' && Object.hasOwn(read, file)) return reply(await read[file](db), 200, 'public, max-age=60');
      if (request.method !== 'POST' || !Object.hasOwn(actions, path)) throw new Refused(404, 'Nothing here');
      const password = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
      const me = password && await db.prepare('SELECT name, owner FROM people WHERE hash = ?').bind(await hash(password)).first();
      if (!me) throw new Refused(401, 'Wrong password. Copy all of it, or ask the owner for a new one');
      const text = await request.text();
      if (text.length > 50_000) throw new Refused(413, 'Too many changes at once');
      let body;
      try { body = JSON.parse(text || '{}'); } catch { /* refused below */ }
      if (!isObject(body)) throw new Refused(400, 'That request was not readable');
      return reply(await actions[path]({ db, body, me }));
    } catch (err) {
      if (err instanceof Refused) return reply({ error: err.message }, err.status);
      console.error(err);
      return reply({ error: 'The password server had a problem. Try again in a minute' }, 500);
    }
  },
};
