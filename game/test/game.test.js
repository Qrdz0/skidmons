'use strict';
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.ADMIN_USERNAME = 'boss';
process.env.ADMIN_PASSWORD = 'correct-horse-battery';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { app, ensureAdmin, badgeEarned, pickWeighted, ODDS, ROLL_COST, SELL_RATE } = require('../server');
const { sql, RARITIES } = require('../database');

let base, server;
test.before(async () => {
  await ensureAdmin();
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://localhost:${server.address().port}`;
});
test.after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body, headers = { 'content-type': 'application/json' }) => {
    const r = await fetch(base + path, { method, headers: { ...headers, cookie }, body: body && JSON.stringify(body) });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}
async function join(username) {
  const c = client();
  const r = await c('POST', '/api/register', { username, password: 'password1', accept_terms: true });
  assert.equal(r.status, 201);
  c.id = r.body.id;
  return c;
}
let serial = 1000;
const give = (userId, skidmonId) => sql('INSERT INTO inventory (user_id, skidmon_id, copy_index) VALUES (?, ?, ?) RETURNING id').get(userId, skidmonId, ++serial).id;
async function loginBoss() {
  const boss = client();
  const { body } = await boss('POST', '/api/login', { username: 'boss', password: 'correct-horse-battery' });
  assert.deepEqual(body.admin_badges, ['BADGE_ADMIN', 'SKIDMONS_OWNER', 'VALUE_TEAM']);
  boss.id = body.id;
  return boss;
}
const profile = async (c, id) => (await c('GET', `/api/user/${id}/profile-full`)).body;

test('roll odds add up and rolling to sell loses shards', () => {
  assert.equal(Object.values(ODDS).reduce((a, b) => a + b), 10000);
  const list = RARITIES.map((rarity) => ({ rarity, weight: ODDS[rarity] }));
  assert.deepEqual([0, 5999, 6000, 9999].map((n) => pickWeighted(list, n).rarity), ['Common', 'Common', 'Rare', 'Mythical']);
  const ev = RARITIES.reduce((sum, r) => sum + ODDS[r] / 10000 * sql('SELECT AVG(base_value) AS v FROM skidmons WHERE rarity = ?').get(r).v, 0);
  assert.ok(ev * SELL_RATE < ROLL_COST, `expected resale ${ev * SELL_RATE}`);
});

test('badge rules', () => {
  const s = { value: 100, rap: 50, collectibles: 3, rank: 2, players: 20, is_verified: 0, best_pull: 4 };
  const b = (kind, threshold, is_percent = 0) => badgeEarned({ kind, threshold, is_percent }, s);
  assert.deepEqual([b('value', 100), b('value', 101), b('rap', 51), b('collectibles', 3)], [true, false, false, true]);
  assert.deepEqual([b('rank', 1), b('rank', 2), b('rank', 10, 1), b('rank', 5, 1)], [false, true, true, false]);
  assert.deepEqual([b('verified', 1), b('rarity', 4), b('rarity', 5)], [false, true, false]);
  assert.equal(badgeEarned({ kind: 'rank', threshold: 1 }, { ...s, rank: 1, value: 0 }), false);
});

test('accounts: validation, login, auth gates, CSRF', async () => {
  const c = await join('alice');
  assert.equal((await client()('POST', '/api/register', { username: 'ALICE', password: 'password1', accept_terms: true })).status, 409);
  assert.equal((await client()('POST', '/api/register', { username: '<b>x</b>', password: 'password1', accept_terms: true })).status, 400);
  assert.equal((await client()('POST', '/api/register', { username: 'noterms', password: 'password1' })).status, 400);
  assert.equal((await client()('POST', '/api/login', { username: 'alice', password: 'nope' })).status, 401);
  assert.equal((await client()('POST', '/api/login', { username: { a: 1 }, password: 'x' })).status, 400);
  assert.equal((await client()('GET', `/api/user/${c.id}/profile-full`)).status, 401);
  assert.equal((await c('POST', '/api/roll', undefined, {})).status, 415);
  assert.equal((await c('GET', '/api/user/999/profile-full')).status, 404);
  assert.equal((await c('GET', '/api/user/1%20OR%201=1/profile-full')).status, 400);
  assert.equal((await c('GET', '/api/me')).body.password_hash, undefined);
});

test('stats come from inventory, never from the client', async () => {
  const c = await join('bob');
  const r = await c('POST', '/api/roll', { value: 1e9, rap: 1e9, skidmon_id: 12 });
  assert.equal(r.body.me.shards, 900);
  await c('POST', '/api/profile', { username: 'bob', bio: 'hi', value: 1e9, is_badge_admin: 1, is_skidmons_owner: 1, is_verified: 1 });
  assert.deepEqual((await c('GET', '/api/me')).body.admin_badges, []);
  const { user, history, inventory, showcase } = await profile(c, c.id);
  assert.deepEqual([user.value, user.rap, user.collectibles, user.is_verified], [r.body.skidmon.base_value, r.body.skidmon.rap_value, 1, 0]);
  assert.equal(user.status, 'Online');
  assert.equal(history.at(-1).value, user.value);
  assert.equal(showcase.serial, inventory[0].copies[0].serial);

  const copy = inventory[0].copies[0].id;
  const thief = await join('thief');
  assert.equal((await thief('POST', '/api/sell', { inventory_id: copy })).status, 404);
  const sold = await c('POST', '/api/sell', { inventory_id: copy });
  assert.deepEqual([sold.body.value, sold.body.shards], [0, 900 + Math.floor(r.body.skidmon.base_value * SELL_RATE)]);
  assert.equal((await c('POST', '/api/sell', { inventory_id: copy })).status, 404);
  assert.equal((await c('POST', '/api/buy', { skidmon_id: 12 })).status, 409);
});

test('serials are never reused, shards never go negative, daily is once a day', async () => {
  const c = await join('carl');
  const first = (await c('POST', '/api/buy', { skidmon_id: 1 })).body.serial;
  await c('POST', '/api/sell', { inventory_id: (await profile(c, c.id)).inventory[0].copies[0].id });
  assert.equal((await c('POST', '/api/buy', { skidmon_id: 1 })).body.serial, first + 1);
  sql('UPDATE users SET shards = 150 WHERE id = ?').run(c.id);
  const rolls = await Promise.all([1, 2, 3].map(() => c('POST', '/api/roll', {})));
  assert.deepEqual(rolls.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await c('POST', '/api/daily', {})).body.shards, 1050);
  assert.equal((await c('POST', '/api/daily', {})).status, 409);
});

test('trades swap both sides once and refuse items that moved', async () => {
  const [a, b, x] = [await join('trader_a'), await join('trader_b'), await join('trader_x')];
  const [ia, ib] = [give(a.id, 10), give(b.id, 11)];
  const offer = { receiver_id: b.id, sender_items: [ia], receiver_items: [ib] };
  assert.equal((await a('POST', '/api/trades', { ...offer, sender_items: [ib] })).status, 409);
  assert.equal((await a('POST', '/api/trades', { ...offer, sender_items: [ia, ia] })).status, 400);
  assert.equal((await a('POST', '/api/trades', { ...offer, receiver_items: [] })).status, 400);
  const t1 = (await a('POST', '/api/trades', offer)).body.id;
  const t2 = (await a('POST', '/api/trades', offer)).body.id;
  assert.equal((await x('POST', `/api/trades/${t1}/accept`, {})).status, 404);
  assert.equal((await a('POST', `/api/trades/${t1}/accept`, {})).status, 404); // the sender cannot accept
  assert.equal((await b('POST', `/api/trades/${t1}/accept`, {})).status, 200);
  assert.equal((await b('POST', `/api/trades/${t1}/accept`, {})).status, 404);
  assert.equal((await b('POST', `/api/trades/${t2}/accept`, {})).status, 409);
  const [pa, pb] = [await profile(a, a.id), await profile(a, b.id)];
  assert.deepEqual([pa.user.value, pb.user.value], [7800, 5200]);
  assert.ok(pa.user.rank < pb.user.rank);
  assert.equal(pb.history.at(-1).value, 5200);
});

test('trade ads count and hide once the offer is gone', async () => {
  const c = await join('adder');
  const item = give(c.id, 2);
  assert.equal((await c('POST', '/api/trade-ads', { offer_items: [item], want_skidmons: [12] })).status, 201);
  assert.equal((await c('GET', `/api/trade-ads?user=${c.id}`)).body[0].want_skidmons[0].name, 'Skidrax');
  await c('POST', '/api/sell', { inventory_id: item });
  assert.equal((await c('GET', `/api/trade-ads?user=${c.id}`)).body.length, 0);
  assert.equal((await profile(c, c.id)).user.trade_ads_count, 1);
});

test('history keeps every recent snapshot and thins old ones', async () => {
  const c = await join('historian');
  await c('POST', '/api/roll', {});
  await c('POST', '/api/roll', {});
  assert.deepEqual((await profile(c, c.id)).history.map((h) => h.collectibles), [0, 1, 2]);
  for (let i = 0; i < 300; i++) sql("INSERT INTO player_stats_history (user_id, value, rap, collectibles, recorded_at) VALUES (?, 5, 5, 5, datetime('now', ?))").run(c.id, i < 100 ? '-30 days' : '-20 days');
  const { history } = await profile(c, c.id);
  assert.equal(history.length, 202); // the newest 200, one for day -30, and one for the first day
});

test('rename keeps the old name, delete removes everything', async () => {
  const c = await join('money');
  await c('POST', '/api/profile', { username: 'newmoney', bio: '' });
  assert.equal((await profile(c, c.id)).user.previous_names, 'money');
  await c('POST', '/api/roll', {});
  assert.equal((await c('POST', '/api/account/delete', { password: 'wrong' })).status, 403);
  assert.equal((await c('POST', '/api/account/delete', { password: 'password1' })).status, 200);
  assert.equal(sql('SELECT COUNT(*) AS n FROM inventory WHERE user_id = ?').get(c.id).n, 0);
  assert.equal((await c('GET', '/api/me')).body, null);
});

test('search is literal, case-insensitive and never lists everyone', async () => {
  await join('Snail_King');
  await join('snailXking');
  const find = async (q) => (await client()('GET', `/api/users/search?q=${encodeURIComponent(q)}`)).body.map((u) => u.username);
  assert.deepEqual(await find('SNAIL_'), ['Snail_King']); // _ is not a wildcard
  assert.deepEqual(await find(''), []);
  assert.deepEqual(await find('%'), []);
  assert.deepEqual(await find("' OR 1=1 --"), []);
  assert.deepEqual((await client()('GET', '/api/users/search?q[]=a')).body, []);
  assert.equal((await client()('GET', '/api/users/search?q=snail_king')).body[0].password_hash, undefined);
});

test('added players: created once, cannot log in, stay unranked, claimed by registering', async () => {
  const c = await join('scout');
  assert.equal((await client()('POST', '/api/players/add', { username: 'ghosty' })).status, 401);
  assert.equal((await c('POST', '/api/players/add', { username: 'a b' })).status, 400);
  const added = (await c('POST', '/api/players/add', { username: 'Ghosty' })).body;
  assert.deepEqual([added.created, (await c('POST', '/api/players/add', { username: 'gHOSTY' })).body], [true, { id: added.id, created: false }]);
  const { user, history, badges } = await profile(c, added.id);
  assert.deepEqual([user.value, user.rap, user.collectibles, user.bio, user.status, user.is_tracked, history.length, badges.length], [0, 0, 0, 'Tracked collector', 'Offline', true, 0, 0]);
  for (const password of ['', 'password1']) assert.equal((await client()('POST', '/api/login', { username: 'Ghosty', password })).status, 401);
  assert.ok(!(await c('GET', '/api/leaderboard/value')).body.some((u) => u.id === added.id));

  sql('UPDATE users SET is_verified = 1 WHERE id = ?').run(added.id);
  const owner = await join('ghosty');
  assert.equal(owner.id, added.id);
  const claimed = (await profile(owner, owner.id)).user;
  assert.deepEqual([claimed.username, claimed.bio, claimed.is_tracked, Boolean(claimed.is_verified)], ['ghosty', '', false, false]); // a claim never inherits the check
  assert.equal((await client()('POST', '/api/register', { username: 'ghosty', password: 'password1', accept_terms: true })).status, 409);

  await c('POST', '/api/players/add', { username: 'wanted_name' });
  assert.equal((await c('POST', '/api/profile', { username: 'wanted_name', bio: '' })).status, 200);
});

test('owner callout only for the rarest Skidmon', async () => {
  const c = await join('rich');
  give(c.id, 11);
  assert.equal((await profile(c, c.id)).owner_of, null);
  give(c.id, 12);
  assert.equal((await profile(c, c.id)).owner_of.name, 'Skidrax');
});

test('admin: gated, thresholds apply live, recalculate repairs tampered rows', async () => {
  const c = await join('dora');
  for (const [m, p] of [['GET', '/api/admin/me'], ['GET', '/api/admin/players'], ['GET', '/api/admin/skidmons'], ['GET', '/api/ADMIN/players/'], ['GET', '/api/admin/nothing-here'], ['POST', `/api/admin/player/${c.id}/set-value`], ['POST', `/api/admin/player/${c.id}/badges`], ['POST', '/api/admin/skidmon/1'], ['GET', '/api/admin/badges/config'], ['POST', '/api/admin/badges/config'], ['DELETE', '/api/admin/badges/config/1'], ['POST', '/api/admin/recalculate-values'], ['POST', `/api/admin/users/${c.id}/verified`]]) {
    for (const who of [c, client()]) assert.equal((await who(m, p, m === 'GET' ? undefined : { verified: true })).status, 403, p);
  }
  const boss = await loginBoss();

  give(c.id, 9);
  sql('UPDATE users SET value = 999999999 WHERE id = ?').run(c.id);
  await boss('POST', '/api/admin/recalculate-values', {});
  assert.equal((await profile(c, c.id)).user.value, 1200);

  const has = async (code) => (await profile(c, c.id)).badges.some((b) => b.code === code);
  assert.equal(await has('value_10k'), false);
  const badge = (await boss('GET', '/api/badges/config')).body.find((b) => b.code === 'value_10k');
  assert.equal((await boss('POST', '/api/admin/badges/config', { id: badge.id, threshold: 1000 })).body.label, '10K');
  assert.equal(await has('value_10k'), true);
  await boss('POST', '/api/admin/badges/config', { id: badge.id, active: false });
  assert.equal(await has('value_10k'), false);
  await boss('POST', `/api/admin/users/${c.id}/verified`, { verified: true });
  assert.equal(await has('verified'), true);

  const ok = { code: 'whale', label: 'Whale', kind: 'value', threshold: 5, color: '#123456', icon: 'star' };
  assert.equal((await boss('POST', '/api/admin/badges/config', { ...ok, icon: '<svg onload=alert(1)>' })).status, 400);
  assert.equal((await boss('POST', '/api/admin/badges/config', { ...ok, threshold: 'abc' })).status, 400);
  assert.equal((await boss('POST', '/api/admin/badges/config', ok)).status, 200);
  assert.equal((await boss('POST', '/api/admin/badges/config', ok)).status, 409);
});

test('team badges: any one opens the panel, revoking closes it at once, nobody gets locked out', async () => {
  const boss = await loginBoss();
  const c = await join('helper');
  const set = (id, badge_code, enabled) => boss('POST', `/api/admin/player/${id}/badges`, { badge_code, enabled });
  const adminPage = async (who) => (await fetch(`${base}/admin`, { redirect: 'manual', headers: { cookie: who } })).status;
  assert.equal(await adminPage(''), 302);
  for (const code of ['BADGE_ADMIN', 'SKIDMONS_OWNER', 'VALUE_TEAM']) {
    assert.deepEqual((await set(c.id, code, true)).body.admin_badges, [code]);
    assert.deepEqual((await c('GET', '/api/admin/me')).body.badges, [code]);
    await set(c.id, code, false);
    assert.equal((await c('GET', '/api/admin/me')).status, 403);
  }
  for (const code of ['constructor', 'is_verified', '', null]) assert.equal((await set(c.id, code, true)).status, 400);
  assert.equal((await set(c.id, 'VALUE_TEAM', 1)).status, 400);
  assert.equal((await set(99999, 'VALUE_TEAM', true)).status, 404);

  const added = (await c('POST', '/api/players/add', { username: 'not_joined' })).body.id;
  assert.equal((await set(added, 'VALUE_TEAM', true)).status, 409); // registering that name would inherit the panel

  await set(boss.id, 'BADGE_ADMIN', false);
  await set(boss.id, 'VALUE_TEAM', false);
  assert.equal((await set(boss.id, 'SKIDMONS_OWNER', false)).status, 409);
  await ensureAdmin(); // a restart gives the owner all three back
  assert.equal((await boss('GET', '/api/admin/me')).body.badges.length, 3);
});

test('hand-set totals: any whole number, survive a login, move with the vault, recalculate drops them', async () => {
  const boss = await loginBoss();
  const c = await join('setty');
  const item = give(c.id, 9); // 1,200 value, 1,080 RAP
  const set = (id, value, rap) => boss('POST', `/api/admin/player/${id}/set-value`, { value, rap });
  const now = async (id = c.id) => { const { user } = await profile(c, id); return [user.value, user.rap]; };
  for (const pair of [[-500, 0], [1e15, -1e15], [0, 7], [9000, 8000]]) {
    assert.equal((await set(c.id, ...pair)).status, 200);
    assert.deepEqual(await now(), pair);
  }
  const { history } = await profile(c, c.id);
  assert.deepEqual(history.slice(-4).map((h) => h.value), [-500, 1e15, 0, 9000]);
  for (const bad of [1.5, '5', null, 1e16, undefined]) assert.equal((await set(c.id, bad, 1)).status, 400);
  assert.equal((await set(99999, 1, 1)).status, 404);

  await client()('POST', '/api/login', { username: 'setty', password: 'password1' });
  assert.deepEqual(await now(), [9000, 8000]);
  await c('POST', '/api/sell', { inventory_id: item });
  assert.deepEqual(await now(), [7800, 6920]);
  assert.equal((await boss('GET', '/api/admin/players?q=SETTY')).body[0].is_manual, 1);

  const added = (await c('POST', '/api/players/add', { username: 'claim_me' })).body.id;
  await set(added, 1e15, 1);
  const board = (await c('GET', '/api/leaderboard/value')).body;
  assert.equal(board.some((u) => u.id === added), false);
  assert.equal((await profile(c, board[0].id)).user.rank, 1); // added pages do not push anyone down
  const claimer = await join('claim_me');
  assert.deepEqual(await now(claimer.id), [0, 0]);

  await boss('POST', '/api/admin/recalculate-values', {});
  assert.deepEqual(await now(), [0, 0]);
});

test('Skidmon edits: totals follow, tags show, odd prices cannot mint shards, empty rarities still roll', async () => {
  const boss = await loginBoss();
  const c = await join('market');
  const before = sql('SELECT * FROM skidmons').all();
  const edit = (id, body) => boss('POST', `/api/admin/skidmon/${id}`, body);
  const item = give(c.id, 8);

  const { body } = await edit(8, { base_value: -300, rap_value: 1e12, is_rare: true, is_projected: true });
  assert.deepEqual([body.base_value, body.rap_value, body.is_rare, body.is_projected, body.rarity], [-300, 1e12, 1, 1, 'Epic']);
  const { user, inventory, showcase } = await profile(c, c.id);
  assert.deepEqual([user.value, user.rap, inventory[0].is_rare, showcase.is_projected], [-300, 1e12, 1, 1]);
  await c('POST', '/api/trade-ads', { offer_items: [item], want_skidmons: [8] });
  const ad = (await c('GET', `/api/trade-ads?user=${c.id}`)).body[0];
  assert.deepEqual([ad.offer_items[0].is_projected, ad.want_skidmons[0].is_rare], [1, 1]);

  const shards = async () => (await c('GET', '/api/me')).body.shards;
  assert.equal((await c('POST', '/api/buy', { skidmon_id: 8 })).status, 409);
  await c('POST', '/api/sell', { inventory_id: item });
  assert.equal(await shards(), 1000);

  for (const bad of [{ base_value: 1.5 }, { rap_value: 1e13 }, { rarity: 'Ultra' }, { is_rare: 'yes' }, { drop_weight: -1 }, { base_value: null }]) assert.equal((await edit(8, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await edit(999, {})).status, 404);

  for (const s of before) await edit(s.id, { drop_weight: s.id === 12 ? 3 : 0 });
  assert.deepEqual((await c('GET', '/api/index')).body.odds, [{ rarity: 'Mythical', percent: 100 }]);
  assert.equal((await c('POST', '/api/roll', {})).body.skidmon.id, 12);
  await edit(12, { drop_weight: 0 });
  assert.equal((await c('POST', '/api/roll', {})).status, 409);
  assert.equal(await shards(), 900); // a closed roll costs nothing

  for (const s of before) await edit(s.id, { base_value: s.base_value, rap_value: s.rap_value, is_rare: 0, is_projected: 0, drop_weight: 1 });
});

test('an older database gains the new columns once and its admin keeps access', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skidmons-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT, value INTEGER, rap INTEGER, is_admin INTEGER NOT NULL DEFAULT 0);
    INSERT INTO users VALUES (1, 'boss', 'x', 5, 5, 1), (2, 'pal', 'x', 5, 5, 0)`);
  old.close();
  const load = () => {
    process.env.DB_PATH = file;
    const id = require.resolve('../database');
    const kept = require.cache[id];
    delete require.cache[id];
    try { return require('../database').db; } finally { require.cache[id] = kept; }
  };
  load().close();
  const db = load();
  assert.deepEqual(db.prepare('SELECT is_badge_admin + is_skidmons_owner + is_value_team AS n FROM users ORDER BY id').all().map((r) => r.n), [3, 0]);
  assert.equal(db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'is_admin'").get(), undefined);
  db.close();
  fs.rmSync(path.dirname(file), { recursive: true });
});
