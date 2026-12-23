// Password server for /panel (Cloudflare Worker + D1). Anyone can read values, tags, badges and the live data.
// Changing them needs a password: team passwords change items, only the owner's also handles passwords and badges.
import * as live from './live.mjs';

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
  items: live.read.items,
  players: async (db) => live.read.players(db, await read.values(db)),
  groups: live.read.groups,
  team: async (db) => (await db.prepare('SELECT id FROM badges').all()).results.map((r) => r.id),
};
const people = async (db) => (await db.prepare('SELECT name, owner FROM people ORDER BY owner DESC, name').all()).results.map((p) => ({ name: p.name, owner: !!p.owner }));

const SITE = 'https://skidmons.xyz/';
const plain = (text) => text.replace(/[\\*_~`|[\]<>]/g, '\\$&'); // so names and notes cannot format or link anything in Discord
const show = (value) => value === null ? '—' : value.toLocaleString('en-US');
const label = (tags) => tags.map((t) => ({ rare: 'Rare', projected: 'Projected' })[t]).join(' and ');
// 'is now Rare and no longer Projected'
function tagNews(old, now) {
  const on = now.filter((t) => !old.includes(t)), off = old.filter((t) => !now.includes(t));
  return `is ${[on.length && `now ${label(on)}`, off.length && `no longer ${label(off)}`].filter(Boolean).join(' and ')}`;
}
// One card per changed item: [{ n, id, old, value, oldTags, tags }]. True when Discord took them all.
// shortcut: no retry when Discord says slow down, add one if saves ever pass about 50 values at once
async function announce(webhook, role, changes, note, items) {
  const signal = AbortSignal.timeout(10_000);
  const embeds = changes.map(({ n, id, old, value, oldTags, tags }) => {
    const url = `${SITE}item?id=${id}`;
    const priced = old !== value, tagged = oldTags.join() !== tags.join();
    const did = !priced ? tagNews(oldTags, tags) : `value has been ${value === null ? 'removed' : old === null ? 'added' : value > old ? 'raised' : 'lowered'}`;
    const lines = [priced && `**Value**\n• ${show(old)} → ${show(value)}`, tagged && `**Tags**\n• ${label(oldTags) || '—'} → ${label(tags) || '—'}`, `**Note**\n• ${plain(note) || '—'}`];
    return {
      title: priced ? 'Item Value Change' : 'Item Tag Change', url, color: 0xd9383a,
      description: `**[${plain(items.find((i) => String(i.id) === id)?.name ?? `Item ${id}`)}](${url})** ${did}!\n\n${lines.filter(Boolean).join('\n')}`,
      thumbnail: { url: `https://www.roskid.xyz/asset-thumbnail/image?assetId=${id}&width=420&height=420&format=png` },
      footer: { text: `Skidmons · Change #${n}` }, timestamp: new Date().toISOString(),
    };
  });
  try {
    for (let i = 0; i < embeds.length; i += 10) { // Discord takes 10 cards a message
      const r = await fetch(webhook, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(role && i === 0 && { content: `<@&${role}>` }), allowed_mentions: { roles: role ? [role] : [] }, embeds: embeds.slice(i, i + 10) }) });
      if (!r.ok) throw new Error(`status ${r.status}`);
    }
    return true;
  } catch (err) { console.error('Discord post failed:', err.name, /^status \d+$/.test(err.message) ? err.message : ''); return false; } // never log the webhook address
}

const actions = {
  async login({ db, me }) {
    const [values, tags] = await Promise.all([read.values(db), read.tags(db)]);
    return { name: me.name, owner: !!me.owner, values, tags, ...(me.owner && { people: await people(db), team: await read.team(db) }) };
  },
  // { values: { id: number, or null to use RAP }, tags: { id: ['rare', 'projected'] }, note: 'why' }, changed items only
  async save({ db, body, me, webhook, role }) {
    const { values = {}, tags = {}, note = '' } = body;
    if (!isObject(values) || !isObject(tags) || typeof note !== 'string') throw new Refused(400, 'That save was not readable');
    if (note.length > 300) throw new Refused(400, 'Keep the note under 300 characters');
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
    const [oldValues, oldTags] = await Promise.all([read.values(db), read.tags(db)]);
    const changed = [...new Set([...Object.keys(values), ...Object.keys(tags)])].map((id) => {
      const old = oldValues[id] ?? null, was = oldTags[id] ?? [];
      return { id, old, value: Object.hasOwn(values, id) ? values[id] : old, oldTags: was, tags: Object.hasOwn(tags, id) ? TAGS.filter((t) => tags[id].includes(t)) : was };
    }).filter((c) => c.old !== c.value || c.oldTags.join() !== c.tags.join());
    const log = changed.map((c) => db.prepare('INSERT INTO changes (item, old, value, old_tags, tags, note, person) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING n').bind(Number(c.id), c.old, c.value, c.oldTags.join(), c.tags.join(), note.trim(), me.name));
    if (changes.length) { // all or nothing
      const done = await db.batch([...changes, ...log]);
      changed.forEach((c, i) => { c.n = done[changes.length + i].results[0].n; });
    }
    const discord = webhook && changed.length ? await announce(webhook, role, changed, note.trim(), (await db.prepare('SELECT id, name FROM items').all()).results) : undefined;
    return { values: await read.values(db), tags: await read.tags(db), discord };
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
  async scheduled({ cron, scheduledTime }, { DB: db }) {
    console.log(cron === '*/5 * * * *' ? await live.refreshGroups(db) : await live.refreshPlayers(db, Math.floor(scheduledTime / 60_000)));
  },
  async fetch(request, { DB: db, DISCORD_WEBHOOK: webhook, DISCORD_ROLE: role }) {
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
      return reply(await actions[path]({ db, body, me, webhook, role }));
    } catch (err) {
      if (err instanceof Refused) return reply({ error: err.message }, err.status);
      console.error(err);
      return reply({ error: 'The password server had a problem. Try again in a minute' }, 500);
    }
  },
};
