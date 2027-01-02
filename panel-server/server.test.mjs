// Checks a local copy of the password server, never the live one. In this folder:
//   npx wrangler d1 execute skidmons-panel --local --file schema.sql && node make-owner.mjs owner.txt --local && npx wrangler dev --var DISCORD_WEBHOOK:http://127.0.0.1:8799/ --var DISCORD_ROLE:123 --var TURNSTILE_SECRET:local --var TURNSTILE_VERIFIER:http://127.0.0.1:8799/human
//   node server.test.mjs owner.txt
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const SERVER = 'http://127.0.0.1:8787/';
const owner = readFileSync(process.argv[2], 'utf8').trim();
const ask = async (password, action, body = {}, method = 'POST') => {
  const r = await fetch(SERVER + action, { method, headers: password ? { Authorization: `Bearer ${password}` } : {}, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  return { status: r.status, cors: r.headers.get('access-control-allow-origin'), ...{ data: await r.json() } };
};
// stands in for Discord, and at /human for Cloudflare Turnstile
const posts = [];
const used = new Set();
function turnstile(form) {
  const token = form.get('response');
  if (form.get('secret') !== 'local' || !/^(good|other)/.test(token) || used.has(token)) return JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] });
  used.add(token);
  return JSON.stringify({ success: true, 'error-codes': [], hostname: token === 'other-site' ? 'evil.test' : 'skidmons.xyz', action: token === 'other-form' ? 'login' : 'feedback' });
}
let discordStatus = 204;
const discord = createServer(async (req, res) => { let text = ''; for await (const part of req) text += part; if (req.url === '/human') return res.end(turnstile(new URLSearchParams(text))); posts.push(JSON.parse(text)); res.writeHead(discordStatus).end(); }).listen(8799, '127.0.0.1');
const refused = async (status, ...args) => assert.strictEqual((await ask(...args)).status, status, JSON.stringify(args.slice(1)));

// nobody gets in without a password
for (const action of ['login', 'save', 'password', 'remove-password', 'badge', 'remove-feedback']) { await refused(401, '', action); await refused(401, 'wrong', action); await refused(401, "' OR 1=1 --", action); }
await refused(404, owner, 'constructor');
await refused(404, '', 'people.json', {}, 'GET');

const me = (await ask(owner, 'login')).data;
assert.strictEqual(me.owner, true);
assert(!JSON.stringify(me).includes('hash'));
const ana = (await ask(owner, 'password', { name: 'Ana' })).data.password;
assert.match(ana, /^([0-9a-z]{6}-){3}[0-9a-z]{6}$/);

// a team password changes items and nothing else
const seen = (await ask(ana, 'login')).data;
assert.deepStrictEqual([seen.name, seen.owner, seen.people, seen.team, seen.feedback], ['Ana', false, undefined, undefined, undefined]);
for (const [action, body] of [['password', { name: 'Eve' }], ['remove-password', { name: 'Ana' }], ['badge', { id: 5, on: true }], ['remove-feedback', { n: 1 }]]) await refused(403, ana, action, body);
const saved = (await ask(ana, 'save', { values: { 900001: 1500, 900002: 0 }, tags: { 900001: ['projected', 'rare'] } })).data;
assert.deepStrictEqual([saved.values[900001], saved.values[900002], saved.tags[900001]], [1500, 0, ['rare', 'projected']]);
const open = await ask('', 'values.json', {}, 'GET');
assert.deepStrictEqual([open.data[900001], open.cors], [1500, '*']);

// item charts: only real item numbers get an answer
assert.deepStrictEqual((await ask('', 'days/999999.json', {}, 'GET')).data, []);
for (const path of ['days/0.json', 'days/1%20OR%201=1.json', 'days/x.json', 'days/.json', 'days/1']) await refused(404, '', path, {}, 'GET');
assert.strictEqual(typeof (await ask('', 'owners.json', {}, 'GET')).data, 'object');

// each changed value makes one card with its note, and nothing else does
assert.strictEqual(saved.discord, true);
assert.deepStrictEqual([posts.length, posts[0].embeds.length, posts[0].content, posts[0].allowed_mentions], [1, 2, '<@&123>', { roles: ['123'] }]);
assert.match(posts[0].embeds[0].description, /^\*\*\[Item 900001\]\(https:\/\/skidmons\.xyz\/item\?id=900001\)\*\* value has been added!\n\n\*\*Value\*\*\n• — → 1,500\n\*\*Tags\*\*\n• — → Rare and Projected\n\*\*Note\*\*\n• —$/);
assert.strictEqual((await ask(ana, 'save', { values: { 900001: 1500 }, tags: { 900001: ['projected', 'rare'] }, note: 'nothing new' })).data.discord, undefined);
assert.strictEqual(posts.length, 1);
await ask(ana, 'save', { values: { 900001: 1200 }, note: ' dropped, see [this](https://x.test) **now** ' });
assert.match(posts[1].embeds[0].description, /has been lowered![^]*1,500 → 1,200[^]*• dropped, see \\\[this\\\]\(https:\/\/x\.test\) \\\*\\\*now\\\*\\\*$/);
const number = (post) => Number(post.embeds.at(-1).footer.text.match(/^Skidmons · Change #(\d+)$/)[1]);
assert.strictEqual(number(posts[1]), number(posts[0]) + 1);
discordStatus = 500; // the value is still saved when Discord is down
const down = (await ask(ana, 'save', { values: { 900001: 1500 } })).data;
assert.deepStrictEqual([down.discord, down.values[900001]], [false, 1500]);
discordStatus = 204;
await ask(ana, 'save', { values: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [910001 + i, 5])) });
assert.deepStrictEqual(posts.slice(-2).map((p) => [p.embeds.length, p.content]), [[10, '<@&123>'], [2, undefined]]); // one ping a save
await ask(ana, 'save', { values: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [910001 + i, null])) });
assert.match(posts.at(-1).embeds[0].description, /has been removed![^]*5 → —/);
await ask(ana, 'save', { tags: { 900001: ['rare'] }, note: 'price is real again' }); // tags alone get a card and a ping too
assert.deepStrictEqual([posts.at(-1).content, posts.at(-1).embeds[0].title, posts.at(-1).embeds[0].description.split('!')[1]], ['<@&123>', 'Item Tag Change', '\n\n**Tags**\n• Rare and Projected → Rare\n**Note**\n• price is real again']);
assert.match(posts.at(-1).embeds[0].description, /\*\* is no longer Projected!/);
await ask(ana, 'save', { tags: { 900001: ['projected'] } });
assert.match(posts.at(-1).embeds[0].description, /\*\* is now Projected and no longer Rare!/);
const sent = posts.length;

// bad saves are refused whole
for (const body of [{ values: { 900001: -5 } }, { values: { 900001: 1.5 } }, { values: { 900001: '7' } }, { values: { x: 1 } }, { values: [] }, { tags: { 900001: ['hot'] } }, { tags: { 900001: 'rare' } }, { values: { 900002: 9, 900001: 1e15 } }, { values: { 900002: 9 }, note: 5 }, { values: { 900002: 9 }, note: 'x'.repeat(301) }, '[]', 'nope', 'null']) await refused(400, ana, 'save', body);
await refused(413, ana, 'save', 'x'.repeat(60_000));
assert.strictEqual(posts.length, sent);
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

// feedback: anyone can send it, only the owner reads or deletes it, and only a few a minute
for (const body of [{}, { text: '  ' }, { text: 5 }, { text: 'x'.repeat(1001) }, { text: 'hi', name: 'x'.repeat(41) }, { text: 'hi', name: {} }, 'nope', 'null', '[]']) await refused(400, '', 'feedback', body);
await refused(413, '', 'feedback', 'x'.repeat(10_001));
for (const human of [undefined, '', 5, 'x'.repeat(2049), 'fake', 'other-site', 'other-form']) await refused(403, '', 'feedback', { text: 'spam', human });
await refused(404, '', 'feedback.json', {}, 'GET');
const nasty = "<img src=x onerror=alert(1)>'); DROP TABLE feedback;--";
assert.deepStrictEqual((await ask('', 'feedback', { text: ` ${nasty} `, name: ' ten ', human: 'good1' })).data, { sent: true });
await refused(403, '', 'feedback', { text: 'same check twice', human: 'good1' });
await refused(200, '', 'feedback', { text: 'second', human: 'good2' });
await refused(200, '', 'feedback', { text: 'third', human: 'good3' });
await refused(429, '', 'feedback', { text: 'fourth', human: 'good4' });
const inbox = (await ask(owner, 'login')).data;
assert.deepStrictEqual(inbox.feedback.slice(0, 3).map((f) => [f.name, f.text]), [['', 'third'], ['', 'second'], ['ten', nasty]]);
await refused(400, owner, 'remove-feedback', { n: '1 OR 1=1' });
let left;
for (const { n } of inbox.feedback.slice(0, 3)) left = (await ask(owner, 'remove-feedback', { n })).data;
assert.strictEqual(left.feedbackCount, inbox.feedbackCount - 3);
discord.close();
console.log('server ok');
