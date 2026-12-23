// Checks a local copy of the password server, never the live one. In this folder:
//   npx wrangler d1 execute skidmons-panel --local --file schema.sql && node make-owner.mjs owner.txt --local && npx wrangler dev
//   node server.test.mjs owner.txt
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const SERVER = 'http://127.0.0.1:8787/';
const owner = readFileSync(process.argv[2], 'utf8').trim();
const ask = async (password, action, body = {}, method = 'POST') => {
  const r = await fetch(SERVER + action, { method, headers: password ? { Authorization: `Bearer ${password}` } : {}, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  return { status: r.status, cors: r.headers.get('access-control-allow-origin'), ...{ data: await r.json() } };
};
const refused = async (status, ...args) => assert.strictEqual((await ask(...args)).status, status, JSON.stringify(args.slice(1)));

// nobody gets in without a password
for (const action of ['login', 'save', 'password', 'remove-password', 'badge']) { await refused(401, '', action); await refused(401, 'wrong', action); await refused(401, "' OR 1=1 --", action); }
await refused(404, owner, 'constructor');
await refused(404, '', 'people.json', {}, 'GET');

const me = (await ask(owner, 'login')).data;
assert.strictEqual(me.owner, true);
assert(!JSON.stringify(me).includes('hash'));
const ana = (await ask(owner, 'password', { name: 'Ana' })).data.password;
assert.match(ana, /^([0-9a-z]{6}-){3}[0-9a-z]{6}$/);

// a team password changes items and nothing else
const seen = (await ask(ana, 'login')).data;
assert.deepStrictEqual([seen.name, seen.owner, seen.people, seen.team], ['Ana', false, undefined, undefined]);
for (const [action, body] of [['password', { name: 'Eve' }], ['remove-password', { name: 'Ana' }], ['badge', { id: 5, on: true }]]) await refused(403, ana, action, body);
const saved = (await ask(ana, 'save', { values: { 900001: 1500, 900002: 0 }, tags: { 900001: ['projected', 'rare'] } })).data;
assert.deepStrictEqual([saved.values[900001], saved.values[900002], saved.tags[900001]], [1500, 0, ['rare', 'projected']]);
const open = await ask('', 'values.json', {}, 'GET');
assert.deepStrictEqual([open.data[900001], open.cors], [1500, '*']);

// bad saves are refused whole
for (const body of [{ values: { 900001: -5 } }, { values: { 900001: 1.5 } }, { values: { 900001: '7' } }, { values: { x: 1 } }, { values: [] }, { tags: { 900001: ['hot'] } }, { tags: { 900001: 'rare' } }, { values: { 900002: 9, 900001: 1e15 } }, '[]', 'nope', 'null']) await refused(400, ana, 'save', body);
await refused(413, ana, 'save', 'x'.repeat(60_000));
assert.strictEqual((await ask(ana, 'login')).data.values[900002], 0);
await ask(ana, 'save', { values: { 900001: null, 900002: null }, tags: { 900001: [] } });
const after = (await ask(ana, 'login')).data;
assert(!(900001 in after.values) && !(900001 in after.tags));

// passwords: replacing or removing one stops the old one at once, and the owner cannot be removed
for (const name of ['', '<b>', '1a', 'x'.repeat(21)]) await refused(400, owner, 'password', { name });
const ana2 = (await ask(owner, 'password', { name: 'ana' })).data.password;
await refused(401, ana, 'login');
assert.strictEqual((await ask(ana2.toUpperCase().replaceAll('-', ' '), 'login')).status, 200);
await ask(owner, 'remove-password', { name: 'Ana' });
await refused(401, ana2, 'login');
await ask(owner, 'remove-password', { name: 'Owner' });
assert.strictEqual((await ask(owner, 'login')).status, 200);

await ask(owner, 'badge', { id: 900001, on: true });
assert((await ask('', 'team.json', {}, 'GET')).data.includes(900001));
await ask(owner, 'badge', { id: 900001, on: false });
assert(!(await ask('', 'team.json', {}, 'GET')).data.includes(900001));
await refused(400, owner, 'badge', { id: '1; DROP', on: true });
console.log('server ok');
