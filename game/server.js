'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { tx, sql, RARITIES } = require('./database');

const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;
const SESSION_DAYS = 30;
const ONLINE_MINUTES = 5;

// Economy. test/ asserts that rolling and selling back always loses shards on average.
const START_SHARDS = 1000;
const DAILY_SHARDS = 1000;
const ROLL_COST = 100;
const SELL_RATE = 0.1;
const ODDS = { Common: 6000, Rare: 2500, Epic: 1100, Legendary: 350, Mythical: 50 }; // out of 10,000

const MAX_TRADE_ITEMS = 10;
const MAX_PENDING_TRADES = 20;
const MAX_OPEN_ADS = 5;
const MAX_PRICE = 1e12; // per Skidmon
const MAX_TOTAL = 1e15; // per player; keeps every sum exact in JavaScript
const ADMIN_BADGES = { BADGE_ADMIN: 'is_badge_admin', SKIDMONS_OWNER: 'is_skidmons_owner', VALUE_TEAM: 'is_value_team' };
const BADGE_KINDS = ['value', 'rap', 'collectibles', 'rank', 'verified', 'rarity'];
const BADGE_ORDER = "ORDER BY instr('verified,rank,value,rap,collectibles,rarity', kind), is_percent, threshold";
const BADGE_ICONS = ['chart', 'diamond', 'box', 'crown', 'check', 'star'];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// --- stats engine -----------------------------------------------------------

const clampTotal = (n) => Math.max(-MAX_TOTAL, Math.min(MAX_TOTAL, n));
function vaultTotals(userId) {
  const v = sql(`SELECT COUNT(*) AS collectibles, TOTAL(s.base_value) AS value, TOTAL(s.rap_value) AS rap
    FROM inventory i JOIN skidmons s ON s.id = i.skidmon_id WHERE i.user_id = ?`).get(userId);
  return { collectibles: v.collectibles, value: clampTotal(v.value), rap: clampTotal(v.rap) };
}

// The only place value/rap/collectibles are written: the vault's total plus what an admin set by hand.
function refreshStats(userId) {
  const s = vaultTotals(userId);
  const { value_adjust, rap_adjust } = sql('SELECT value_adjust, rap_adjust FROM users WHERE id = ?').get(userId);
  s.value = clampTotal(s.value + value_adjust);
  s.rap = clampTotal(s.rap + rap_adjust);
  sql('UPDATE users SET value = ?, rap = ?, collectibles_count = ? WHERE id = ?').run(s.value, s.rap, s.collectibles, userId);
  sql('INSERT INTO player_stats_history (user_id, value, rap, collectibles) VALUES (?, ?, ?, ?)').run(userId, s.value, s.rap, s.collectibles);
  return s;
}

const rankOf = (user) => sql("SELECT COUNT(*) + 1 AS rank FROM users WHERE password_hash <> '' AND (value > ? OR (value = ? AND rap > ?))")
  .get(user.value, user.value, user.rap).rank;

function badgeEarned(badge, stats) {
  switch (badge.kind) {
    case 'rank': {
      const cutoff = badge.is_percent ? Math.ceil(stats.players * badge.threshold / 100) : badge.threshold;
      return stats.value > 0 && stats.rank <= cutoff;
    }
    case 'verified': return Boolean(stats.is_verified);
    case 'rarity': return stats.best_pull >= badge.threshold;
    default: return stats[badge.kind] >= badge.threshold;
  }
}

function badgeRequirement(b) {
  const n = b.threshold.toLocaleString('en-US');
  switch (b.kind) {
    case 'value': return `Own Skidmons worth ${n} value`;
    case 'rap': return `Own Skidmons worth ${n} RAP`;
    case 'collectibles': return `Own ${n} Skidmons`;
    case 'rank': return b.is_percent ? `Be in the top ${n}% of collectors` : `Reach rank #${n} or better`;
    case 'verified': return 'Be verified by a Skidmons admin';
    default: return `Roll a ${RARITIES[b.threshold - 1]} or rarer`;
  }
}

function badgesFor(stats) {
  return sql(`SELECT * FROM badge_config WHERE active = 1 ${BADGE_ORDER}`).all()
    .map((b) => ({ ...b, requirement: badgeRequirement(b), earned: badgeEarned(b, stats) }));
}

function mint(userId, skidmonId) {
  const { minted } = sql('UPDATE skidmons SET minted = minted + 1 WHERE id = ? RETURNING minted').get(skidmonId);
  sql('INSERT INTO inventory (user_id, skidmon_id, copy_index) VALUES (?, ?, ?)').run(userId, skidmonId, minted);
  return minted;
}

// One entry per species with its copies, so a vault of thousands stays a small response.
function vaultOf(userId) {
  return sql(`SELECT s.id, s.name, s.rarity, s.base_value, s.rap_value, s.image_url, s.color, s.is_rare, s.is_projected,
      json_group_array(json_object('id', i.id, 'serial', i.copy_index, 'obtained_at', i.obtained_at) ORDER BY i.copy_index) AS copies
    FROM inventory i JOIN skidmons s ON s.id = i.skidmon_id
    WHERE i.user_id = ? GROUP BY s.id ORDER BY s.base_value DESC, s.id`).all(userId)
    .map((row) => ({ ...row, copies: JSON.parse(row.copies) }));
}

const itemsByIds = (idsJson) => sql(`SELECT i.id, i.user_id, i.copy_index AS serial, s.id AS skidmon_id, s.name, s.rarity, s.base_value, s.rap_value, s.image_url, s.is_rare, s.is_projected
  FROM inventory i JOIN skidmons s ON s.id = i.skidmon_id
  WHERE i.id IN (SELECT value FROM json_each(?)) ORDER BY s.base_value DESC`).all(idsJson);

const ownsAll = (userId, ids) => sql('SELECT COUNT(*) AS n FROM inventory WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))')
  .get(userId, JSON.stringify(ids)).n === ids.length;

const logEvent = (userId, kind, skidmonId = null, otherId = null) =>
  sql('INSERT INTO events (user_id, kind, skidmon_id, other_user_id) VALUES (?, ?, ?, ?)').run(userId, kind, skidmonId, otherId);

// --- input checks -----------------------------------------------------------

const toId = (v) => (/^\d{1,15}$/.test(String(v)) && Number(v) > 0 ? Number(v) : fail(400, 'Invalid id'));

function idList(v, max, what) {
  if (!Array.isArray(v) || !v.length || v.length > max || !v.every((n) => Number.isSafeInteger(n) && n > 0) || new Set(v).size !== v.length) {
    fail(400, `Pick 1 to ${max} ${what}`);
  }
  return v;
}

function checkUsername(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_]{3,20}$/.test(v)) fail(400, 'Usernames are 3 to 20 letters, numbers or underscores');
  return v;
}

// --- passwords and sessions -------------------------------------------------

const scrypt = promisify(crypto.scrypt);
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return crypto.timingSafeEqual(await scrypt(password, salt, 64), hash);
}
const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`; // keeps login timing equal for unknown usernames

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const readToken = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
const COOKIE = { httpOnly: true, sameSite: 'lax', secure: IS_PROD, path: '/' };

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  sql("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
  sql("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))").run(sha256(token), userId, `+${SESSION_DAYS} days`);
  res.cookie('sid', token, { ...COOKIE, maxAge: SESSION_DAYS * 864e5 });
}

const touch = (userId) => sql("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(userId);

function loadUser(req, _res, next) {
  const token = readToken(req);
  req.user = token && sql("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > datetime('now')").get(sha256(token));
  if (req.user) touch(req.user.id);
  next();
}
const auth = (req, _res, next) => next(req.user ? undefined : new HttpError(401, 'Log in first'));
const adminBadges = (user) => Object.keys(ADMIN_BADGES).filter((code) => user?.[ADMIN_BADGES[code]]);
const requireAdminBadge = (req, _res, next) => next(adminBadges(req.user).length ? undefined : new HttpError(403, 'Access denied. This page is for the Skidmons team'));

// Image of a user's most valuable Skidmon, for lists and the nav.
const TOP_IMAGE = '(SELECT s.image_url FROM inventory i JOIN skidmons s ON s.id = i.skidmon_id WHERE i.user_id = users.id ORDER BY s.base_value DESC LIMIT 1) AS image_url';

const publicMe = (u) => ({
  id: u.id, username: u.username, bio: u.bio, shards: u.shards, value: u.value, rap: u.rap,
  collectibles: u.collectibles_count, is_verified: u.is_verified, admin_badges: adminBadges(u),
  image_url: sql(`SELECT ${TOP_IMAGE} FROM users WHERE id = ?`).get(u.id).image_url,
  daily_ready: !sql("SELECT 1 FROM events WHERE user_id = ? AND kind = 'daily' AND created_at > datetime('now', '-1 day')").get(u.id),
});
const me = (id) => publicMe(sql('SELECT * FROM users WHERE id = ?').get(id));

// --- app --------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));

app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...(IS_PROD && { 'Strict-Transport-Security': 'max-age=15552000' }),
  });
  next();
});

const PUBLIC = path.join(__dirname, 'public');
// Sends visitors away early. The page itself holds nothing private: every /api/admin route checks again.
app.get(['/admin', '/admin.html'], loadUser, (req, res, next) => (adminBadges(req.user).length ? next() : res.redirect('/players')));
app.use(express.static(PUBLIC, { extensions: ['html'] }));

const limiter = (windowMs, limit) => rateLimit({
  windowMs, limit, standardHeaders: true, legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many requests. Wait a moment and try again' },
});
const authLimit = limiter(15 * 60e3, 20);
const writeLimit = limiter(60e3, 90);
const addPlayerLimit = limiter(60 * 60e3, 30);

const api = express.Router();
app.use('/api', limiter(60e3, 300), api);
// Cross-site forms cannot send application/json, so this plus SameSite=Lax blocks CSRF.
api.use((req, _res, next) => next(req.method === 'GET' || req.get('content-type')?.startsWith('application/json') ? undefined : new HttpError(415, 'Send JSON')));
api.use(express.json({ limit: '20kb' }), (req, _res, next) => { req.body ??= {}; next(); }, loadUser);
api.use('/admin', requireAdminBadge); // covers every admin route below, including ones added later

// --- accounts ---

api.post('/register', authLimit, async (req, res) => {
  const username = checkUsername(req.body.username);
  const { password } = req.body;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) fail(400, 'Passwords are 8 to 128 characters');
  if (req.body.accept_terms !== true) fail(400, 'Accept the Privacy Policy and Terms to join');
  const id = createUser(username, await hashPassword(password));
  startSession(res, id);
  res.status(201).json(me(id));
});

// Tracked collectors are users with an empty password_hash: a page someone added for a name that has
// not registered. Nobody can log in to one, and registering with that name takes the page over.
function createUser(username, passwordHash) {
  return tx(() => {
    const existing = sql('SELECT id, password_hash FROM users WHERE username = ?').get(username);
    if (existing?.password_hash) fail(409, 'That username is taken');
    const { id } = existing
      ? sql("UPDATE users SET username = ?, password_hash = ?, shards = ?, bio = '', is_verified = 0, value_adjust = 0, rap_adjust = 0, created_at = CURRENT_TIMESTAMP WHERE id = ? RETURNING id").get(username, passwordHash, START_SHARDS, existing.id)
      : sql('INSERT INTO users (username, password_hash, shards) VALUES (?, ?, ?) RETURNING id').get(username, passwordHash, START_SHARDS);
    logEvent(id, 'join');
    touch(id);
    refreshStats(id);
    return id;
  });
}

api.post('/login', authLimit, async (req, res) => {
  const { username, password } = req.body;
  if (typeof username !== 'string' || typeof password !== 'string' || password.length > 128) fail(400, 'Enter your username and password');
  const user = sql('SELECT id, password_hash FROM users WHERE username = ?').get(username);
  if (!await checkPassword(password, user?.password_hash || DUMMY_HASH) || !user?.password_hash) fail(401, 'Wrong username or password');
  startSession(res, user.id);
  touch(user.id);
  tx(() => refreshStats(user.id));
  res.json(me(user.id));
});

api.post('/logout', (req, res) => {
  const token = readToken(req);
  if (token) sql('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie('sid', COOKIE).json({ ok: true });
});

api.get('/me', (req, res) => res.json(req.user ? publicMe(req.user) : null));

api.post('/profile', auth, writeLimit, (req, res) => {
  const username = checkUsername(req.body.username);
  const { bio } = req.body;
  if (typeof bio !== 'string' || bio.length > 200) fail(400, 'Bios are up to 200 characters');
  tx(() => {
    if (username !== req.user.username) {
      if (sql("SELECT 1 FROM users WHERE username = ? AND id <> ? AND password_hash <> ''").get(username, req.user.id)) fail(409, 'That username is taken');
      sql("DELETE FROM users WHERE username = ? AND password_hash = ''").run(username); // an unclaimed page does not block a rename
      const names = [req.user.username, ...req.user.previous_names.split(', ').filter(Boolean)].slice(0, 5).join(', ');
      sql('UPDATE users SET username = ?, previous_names = ? WHERE id = ?').run(username, names, req.user.id);
    }
    sql('UPDATE users SET bio = ? WHERE id = ?').run(bio.trim(), req.user.id);
  });
  res.json(me(req.user.id));
});

api.post('/account/delete', auth, authLimit, async (req, res) => {
  const { password } = req.body;
  if (typeof password !== 'string' || password.length > 128 || !await checkPassword(password, req.user.password_hash)) fail(403, 'Wrong password');
  sql('DELETE FROM users WHERE id = ?').run(req.user.id); // everything else cascades
  res.clearCookie('sid', COOKIE).json({ ok: true });
});

// --- collecting ---

api.post('/daily', auth, writeLimit, (req, res) => {
  if (!publicMe(req.user).daily_ready) fail(409, 'You already claimed today. Come back in 24 hours');
  tx(() => {
    logEvent(req.user.id, 'daily');
    sql('UPDATE users SET shards = shards + ? WHERE id = ?').run(DAILY_SHARDS, req.user.id);
  });
  res.json(me(req.user.id));
});

function spend(userId, amount) {
  if (!sql('UPDATE users SET shards = shards - ? WHERE id = ? AND shards >= ?').run(amount, userId, amount).changes) fail(409, 'Not enough shards');
}

// Admins can move Skidmons between rarities or switch them off, so a rarity with nothing left to roll
// drops out and the others share its odds.
function openOdds() {
  const open = sql('SELECT DISTINCT rarity FROM skidmons WHERE drop_weight > 0').all().map((s) => s.rarity);
  return RARITIES.filter((r) => open.includes(r)).map((rarity) => ({ rarity, weight: ODDS[rarity] }));
}
const totalWeight = (list) => list.reduce((sum, o) => sum + o.weight, 0);
function pickWeighted(list, n = crypto.randomInt(totalWeight(list))) {
  for (const option of list) { if (n < option.weight) return option; n -= option.weight; }
}

api.post('/roll', auth, writeLimit, (req, res) => {
  const odds = openOdds();
  if (!odds.length) fail(409, 'Rolling is closed right now');
  const skidmon = pickWeighted(sql('SELECT *, drop_weight AS weight FROM skidmons WHERE rarity = ? AND drop_weight > 0').all(pickWeighted(odds).rarity));
  const serial = tx(() => {
    spend(req.user.id, ROLL_COST);
    const n = mint(req.user.id, skidmon.id);
    logEvent(req.user.id, 'roll', skidmon.id);
    refreshStats(req.user.id);
    return n;
  });
  res.json({ skidmon, serial, me: me(req.user.id) });
});

api.post('/buy', auth, writeLimit, (req, res) => {
  const skidmon = sql('SELECT * FROM skidmons WHERE id = ?').get(toId(req.body.skidmon_id)) ?? fail(404, 'No such Skidmon');
  if (skidmon.base_value < 1) fail(409, `${skidmon.name} is not for sale right now`); // a negative price would hand out shards
  const serial = tx(() => {
    spend(req.user.id, skidmon.base_value);
    const n = mint(req.user.id, skidmon.id);
    refreshStats(req.user.id);
    return n;
  });
  res.json({ skidmon, serial, me: me(req.user.id) });
});

api.post('/sell', auth, writeLimit, (req, res) => {
  tx(() => {
    const sold = sql('DELETE FROM inventory WHERE id = ? AND user_id = ? RETURNING skidmon_id').get(toId(req.body.inventory_id), req.user.id) ?? fail(404, 'You no longer own that copy');
    const { base_value } = sql('SELECT base_value FROM skidmons WHERE id = ?').get(sold.skidmon_id);
    sql('UPDATE users SET shards = shards + ? WHERE id = ?').run(Math.max(0, Math.floor(base_value * SELL_RATE)), req.user.id);
    refreshStats(req.user.id);
  });
  res.json(me(req.user.id));
});

// --- public lists ---

api.get('/index', (_req, res) => { const odds = openOdds(); res.json({
  roll_cost: ROLL_COST, daily_shards: DAILY_SHARDS, sell_rate: SELL_RATE,
  odds: odds.map((o) => ({ rarity: o.rarity, percent: Math.round(o.weight / totalWeight(odds) * 1e4) / 100 })),
  skidmons: sql(`SELECT s.*, (SELECT COUNT(*) FROM inventory i WHERE i.skidmon_id = s.id) AS existing FROM skidmons s ORDER BY s.base_value`).all(),
}); });

api.get('/index/:id/owners', (req, res) => res.json(sql(`SELECT u.id, u.username, u.is_verified, COUNT(*) AS copies, MIN(i.copy_index) AS lowest_serial
  FROM inventory i JOIN users u ON u.id = i.user_id WHERE i.skidmon_id = ? GROUP BY u.id ORDER BY copies DESC, lowest_serial LIMIT 100`).all(toId(req.params.id))));

api.get('/feed', (_req, res) => res.json(sql(`SELECT e.id, e.kind, e.created_at, u.id AS user_id, u.username, u.is_verified,
    o.id AS other_id, o.username AS other_username, o.is_verified AS other_verified, s.name, s.rarity, s.image_url
  FROM events e JOIN users u ON u.id = e.user_id LEFT JOIN users o ON o.id = e.other_user_id LEFT JOIN skidmons s ON s.id = e.skidmon_id
  WHERE e.kind IN ('join', 'trade') OR (e.kind = 'roll' AND s.rarity <> 'Common') ORDER BY e.id DESC LIMIT 50`).all()));

api.get('/users/search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 20) : '';
  if (!q) return res.json([]);
  // instr, not LIKE: usernames contain underscores, which LIKE treats as a wildcard.
  // shortcut: scans every username, add an FTS5 trigram index past ~100k users.
  res.json(sql(`SELECT id, username, is_verified, ${TOP_IMAGE} FROM users
    WHERE instr(lower(username), lower(?1)) > 0 ORDER BY instr(lower(username), lower(?1)), length(username), username LIMIT 24`).all(q));
});

api.post('/players/add', auth, addPlayerLimit, (req, res) => {
  const username = checkUsername(req.body.username);
  const existing = sql('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return res.json({ id: existing.id, created: false });
  const { id } = sql("INSERT INTO users (username, password_hash, bio) VALUES (?, '', 'Tracked collector') RETURNING id").get(username);
  res.status(201).json({ id, created: true });
});

const BOARD = (order) => `SELECT RANK() OVER (ORDER BY ${order}) AS rank, id, username, is_verified, value, rap, collectibles_count AS collectibles,
    ${TOP_IMAGE}
  FROM users WHERE password_hash <> '' ORDER BY ${order}, id LIMIT ?`;
const BY_VALUE = BOARD('value DESC, rap DESC');
const BY_RAP = BOARD('rap DESC, value DESC');
api.get('/leaderboard/value', (req, res) => res.json(sql(req.query.sort === 'rap' ? BY_RAP : BY_VALUE).all(100)));

api.get('/badges/config', (_req, res) => res.json(sql(`SELECT * FROM badge_config WHERE active = 1 ${BADGE_ORDER}`).all()));

// --- collector profile ---

// Every one of the newest 200 snapshots, then hourly for the last week and daily before that.
const HISTORY = `SELECT value, rap, collectibles, recorded_at FROM player_stats_history WHERE id IN (
    SELECT id FROM (SELECT id FROM player_stats_history WHERE user_id = ?1 ORDER BY id DESC LIMIT 200)
    UNION
    SELECT MAX(id) FROM player_stats_history WHERE user_id = ?1 GROUP BY CASE
      WHEN recorded_at > datetime('now', '-7 days') THEN strftime('%Y-%m-%d %H', recorded_at)
      ELSE date(recorded_at) END)
  ORDER BY id`;

api.get('/user/:id/profile-full', auth, (req, res) => {
  const id = toId(req.params.id);
  const u = sql(`SELECT *, COALESCE(last_seen_at > datetime('now', ?), 0) AS online FROM users WHERE id = ?`).get(`-${ONLINE_MINUTES} minutes`, id) ?? fail(404, 'No such collector');
  const inventory = vaultOf(id);
  const pulls = sql("SELECT DISTINCT s.rarity FROM events e JOIN skidmons s ON s.id = e.skidmon_id WHERE e.user_id = ? AND e.kind = 'roll'").all(id);
  const rarest = sql('SELECT id, name, image_url FROM skidmons ORDER BY base_value DESC, id LIMIT 1').get();
  const rank = rankOf(u);
  const badges = badgesFor({
    value: u.value, rap: u.rap, collectibles: u.collectibles_count, is_verified: u.is_verified, rank,
    players: sql('SELECT COUNT(*) AS n FROM users WHERE collectibles_count > 0').get().n,
    best_pull: Math.max(0, ...pulls.map((p) => RARITIES.indexOf(p.rarity) + 1)),
  });
  res.json({
    user: {
      id, username: u.username, is_tracked: !u.password_hash, is_verified: u.is_verified, bio: u.bio, previous_names: u.previous_names,
      status: u.online ? 'Online' : 'Offline', last_seen_at: u.last_seen_at,
      value: u.value, rap: u.rap, rank, collectibles: u.collectibles_count,
      trade_ads_count: sql('SELECT COUNT(*) AS n FROM trade_ads WHERE user_id = ?').get(id).n,
    },
    owner_of: inventory[0]?.id === rarest.id ? rarest : null, // vaults are sorted by value, ties by id, so the rarest is always first
    showcase: inventory[0] ? { ...inventory[0], copies: undefined, serial: inventory[0].copies[0].serial } : null,
    badges: badges.filter((b) => b.earned),
    all_badges: badges,
    history: sql(HISTORY).all(id),
    inventory,
  });
});

api.get('/user/:id/inventory', auth, (req, res) => res.json(vaultOf(toId(req.params.id))));

// --- trades ---

api.get('/trades', auth, (req, res) => res.json(sql(`SELECT t.*, a.username AS sender_name, a.is_verified AS sender_verified, b.username AS receiver_name, b.is_verified AS receiver_verified
  FROM trades t JOIN users a ON a.id = t.sender_id JOIN users b ON b.id = t.receiver_id
  WHERE t.status = 'pending' AND (t.receiver_id = ? OR t.sender_id = ?) ORDER BY t.id DESC LIMIT 100`).all(req.user.id, req.user.id)
  .map((t) => {
    const give = itemsByIds(t.sender_items).filter((i) => i.user_id === t.sender_id);
    const get = itemsByIds(t.receiver_items).filter((i) => i.user_id === t.receiver_id);
    const stale = give.length !== JSON.parse(t.sender_items).length || get.length !== JSON.parse(t.receiver_items).length;
    return { ...t, sender_items: give, receiver_items: get, stale };
  })));

api.post('/trades', auth, writeLimit, (req, res) => {
  const receiverId = toId(req.body.receiver_id);
  const give = idList(req.body.sender_items, MAX_TRADE_ITEMS, 'Skidmons to give');
  const get = idList(req.body.receiver_items, MAX_TRADE_ITEMS, 'Skidmons to get');
  if (receiverId === req.user.id) fail(400, 'You cannot trade with yourself');
  if (!sql('SELECT 1 FROM users WHERE id = ?').get(receiverId)) fail(404, 'No such collector');
  if (!ownsAll(req.user.id, give) || !ownsAll(receiverId, get)) fail(409, 'One of those Skidmons changed hands. Reopen the trade');
  if (sql("SELECT COUNT(*) AS n FROM trades WHERE sender_id = ? AND status = 'pending'").get(req.user.id).n >= MAX_PENDING_TRADES) fail(409, 'You have too many open offers. Cancel one first');
  const { id } = sql('INSERT INTO trades (sender_id, receiver_id, sender_items, receiver_items) VALUES (?, ?, ?, ?) RETURNING id')
    .get(req.user.id, receiverId, JSON.stringify(give), JSON.stringify(get));
  res.status(201).json({ id });
});

api.post('/trades/:id/:action', auth, writeLimit, (req, res) => {
  const t = sql("SELECT * FROM trades WHERE id = ? AND status = 'pending'").get(toId(req.params.id));
  const { action } = req.params;
  const actor = action === 'cancel' ? t?.sender_id : t?.receiver_id;
  if (!['accept', 'decline', 'cancel'].includes(action) || !t || actor !== req.user.id) fail(404, 'That offer is no longer open');
  const close = (status) => sql('UPDATE trades SET status = ? WHERE id = ?').run(status, t.id);

  if (action !== 'accept') { close(action === 'cancel' ? 'cancelled' : 'declined'); return res.json({ ok: true }); }

  const give = JSON.parse(t.sender_items);
  const get = JSON.parse(t.receiver_items);
  if (!ownsAll(t.sender_id, give) || !ownsAll(t.receiver_id, get)) {
    close('void');
    fail(409, 'A Skidmon in this offer was sold or traded away, so the offer is closed');
  }
  tx(() => {
    const move = sql("UPDATE inventory SET user_id = ?, obtained_at = datetime('now') WHERE id IN (SELECT value FROM json_each(?))");
    move.run(t.receiver_id, t.sender_items);
    move.run(t.sender_id, t.receiver_items);
    close('accepted');
    logEvent(t.sender_id, 'trade', null, t.receiver_id);
    refreshStats(t.sender_id);
    refreshStats(t.receiver_id);
  });
  res.json({ ok: true });
});

api.get('/trade-ads', (req, res) => {
  const userId = req.query.user === undefined ? null : toId(req.query.user);
  res.json(sql(`SELECT a.*, u.username, u.is_verified FROM trade_ads a JOIN users u ON u.id = a.user_id
    WHERE a.status = 'open' AND (? IS NULL OR a.user_id = ?) ORDER BY a.id DESC LIMIT 50`).all(userId, userId)
    .map((a) => ({
      ...a,
      offer_items: itemsByIds(a.offer_items).filter((i) => i.user_id === a.user_id),
      want_skidmons: sql('SELECT id, name, rarity, image_url, is_rare, is_projected FROM skidmons WHERE id IN (SELECT value FROM json_each(?))').all(a.want_skidmons),
    }))
    .filter((a) => a.offer_items.length)); // everything offered was sold or traded since
});

api.post('/trade-ads', auth, writeLimit, (req, res) => {
  const offer = idList(req.body.offer_items, MAX_TRADE_ITEMS, 'Skidmons to offer');
  const want = idList(req.body.want_skidmons, 5, 'Skidmons you want');
  if (!ownsAll(req.user.id, offer)) fail(409, 'One of those Skidmons is no longer yours');
  if (sql('SELECT COUNT(*) AS n FROM skidmons WHERE id IN (SELECT value FROM json_each(?))').get(JSON.stringify(want)).n !== want.length) fail(404, 'No such Skidmon');
  if (sql("SELECT COUNT(*) AS n FROM trade_ads WHERE user_id = ? AND status = 'open'").get(req.user.id).n >= MAX_OPEN_ADS) fail(409, `You can run ${MAX_OPEN_ADS} ads at once. Close one first`);
  const { id } = sql('INSERT INTO trade_ads (user_id, offer_items, want_skidmons) VALUES (?, ?, ?) RETURNING id').get(req.user.id, JSON.stringify(offer), JSON.stringify(want));
  res.status(201).json({ id });
});

api.post('/trade-ads/:id/close', auth, writeLimit, (req, res) => {
  if (!sql("UPDATE trade_ads SET status = 'closed' WHERE id = ? AND user_id = ? AND status = 'open'").run(toId(req.params.id), req.user.id).changes) fail(404, 'That ad is already closed');
  res.json({ ok: true });
});

// --- admin ---

api.get('/admin/me', (req, res) => res.json({ id: req.user.id, username: req.user.username, badges: adminBadges(req.user) }));

api.get('/admin/badges/config', (_req, res) => res.json({
  icons: BADGE_ICONS, kinds: BADGE_KINDS, rarities: RARITIES,
  badges: sql(`SELECT * FROM badge_config ${BADGE_ORDER}`).all().map((b) => ({ ...b, requirement: badgeRequirement(b) })),
}));

function checkBadge(b) {
  if (typeof b.code !== 'string' || !/^[a-z0-9_]{2,40}$/.test(b.code)) fail(400, 'Codes are 2 to 40 lowercase letters, numbers or underscores');
  if (typeof b.label !== 'string' || !b.label.trim() || b.label.length > 16) fail(400, 'Labels are 1 to 16 characters');
  if (!BADGE_KINDS.includes(b.kind)) fail(400, 'Unknown badge kind');
  if (!Number.isSafeInteger(b.threshold) || b.threshold < 1) fail(400, 'The threshold must be a whole number above 0');
  if (b.kind === 'rarity' && b.threshold > RARITIES.length) fail(400, `Rarity thresholds go from 1 (Common) to ${RARITIES.length} (Mythical)`);
  const percent = b.kind === 'rank' && Boolean(b.is_percent);
  if (percent && b.threshold > 100) fail(400, 'A percentage cannot be above 100');
  if (typeof b.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.color)) fail(400, 'Colors look like #4a9eff');
  if (!BADGE_ICONS.includes(b.icon)) fail(400, 'Unknown icon'); // a fixed set: raw SVG from the form would be stored XSS
  return [b.code, b.label.trim(), b.kind, b.threshold, Number(percent), b.color, b.icon, Number(b.active !== false && b.active !== 0)];
}

api.post('/admin/badges/config', writeLimit, (req, res) => {
  const old = req.body.id === undefined ? null : sql('SELECT * FROM badge_config WHERE id = ?').get(toId(req.body.id)) ?? fail(404, 'No such badge');
  const row = checkBadge({ ...old, ...req.body }); // a partial body edits only those fields, e.g. { id, active: false }
  if (sql('SELECT 1 FROM badge_config WHERE code = ? AND id <> ?').get(row[0], old?.id ?? 0)) fail(409, 'That code is already used');
  const saved = old
    ? sql('UPDATE badge_config SET code = ?, label = ?, kind = ?, threshold = ?, is_percent = ?, color = ?, icon = ?, active = ? WHERE id = ? RETURNING *').get(...row, old.id)
    : sql('INSERT INTO badge_config (code, label, kind, threshold, is_percent, color, icon, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *').get(...row);
  res.json(saved);
});

api.delete('/admin/badges/config/:id', writeLimit, (req, res) => {
  if (!sql('DELETE FROM badge_config WHERE id = ?').run(toId(req.params.id)).changes) fail(404, 'No such badge');
  res.json({ ok: true });
});

// Back to what the vaults add up to, so totals set by hand are dropped. Untouched added pages have nothing to count.
api.post('/admin/recalculate-values', writeLimit, (_req, res) => {
  const ids = sql("SELECT id FROM users WHERE password_hash <> '' OR value_adjust <> 0 OR rap_adjust <> 0").all();
  tx(() => {
    sql('UPDATE users SET value_adjust = 0, rap_adjust = 0').run();
    ids.forEach(({ id }) => refreshStats(id));
  });
  res.json({ updated: ids.length });
});

const PLAYERS = (order) => `SELECT id, username, is_verified, password_hash = '' AS is_tracked, value, rap, collectibles_count AS collectibles,
    value_adjust <> 0 OR rap_adjust <> 0 AS is_manual, ${Object.values(ADMIN_BADGES).join(', ')}, ${TOP_IMAGE}
  FROM users WHERE ?1 = '' OR instr(lower(username), lower(?1)) > 0
  ORDER BY username = ?1 DESC, ${order}, id LIMIT 50`;
const PLAYERS_BY_VALUE = PLAYERS('value DESC, rap DESC');
const PLAYERS_BY_RAP = PLAYERS('rap DESC, value DESC');
api.get('/admin/players', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 20) : '';
  res.json(sql(req.query.sort === 'rap' ? PLAYERS_BY_RAP : PLAYERS_BY_VALUE).all(q).map((u) => ({ ...u, admin_badges: adminBadges(u) })));
});

const wholeNumber = (v, max, what) => (Number.isSafeInteger(v) && Math.abs(v) <= max ? v : fail(400, `${what} must be a whole number between -${max.toLocaleString('en-US')} and ${max.toLocaleString('en-US')}`));
const flag = (v, what) => ([true, false, 0, 1].includes(v) ? Number(v) : fail(400, `Send ${what} as true or false`));

// Stored as the difference from the vault, so later rolls and trades still move the total.
api.post('/admin/player/:id/set-value', writeLimit, (req, res) => {
  const id = toId(req.params.id);
  const value = wholeNumber(req.body.value, MAX_TOTAL, 'Value');
  const rap = wholeNumber(req.body.rap, MAX_TOTAL, 'RAP');
  res.json(tx(() => {
    const vault = vaultTotals(id);
    if (!sql('UPDATE users SET value_adjust = ?, rap_adjust = ? WHERE id = ?').run(value - vault.value, rap - vault.rap, id).changes) fail(404, 'No such collector');
    return refreshStats(id);
  }));
});

api.post('/admin/player/:id/badges', writeLimit, (req, res) => {
  const id = toId(req.params.id);
  const { badge_code: code, enabled } = req.body;
  if (typeof code !== 'string' || !Object.hasOwn(ADMIN_BADGES, code)) fail(400, 'Unknown badge');
  if (typeof enabled !== 'boolean') fail(400, 'Send enabled as true or false');
  res.json(tx(() => {
    const user = sql('SELECT * FROM users WHERE id = ?').get(id) ?? fail(404, 'No such collector');
    // Whoever registers an added name takes the page over, so a badge there would hand them the panel.
    if (enabled && !user.password_hash) fail(409, `${user.username} has not joined yet, so they cannot hold a team badge`);
    sql(`UPDATE users SET ${ADMIN_BADGES[code]} = ? WHERE id = ?`).run(Number(enabled), id); // the column comes from the fixed list above
    if (!sql('SELECT 1 FROM users WHERE is_badge_admin OR is_skidmons_owner OR is_value_team').get()) fail(409, 'That is the last team badge. Give someone else one first');
    return { admin_badges: adminBadges(sql('SELECT * FROM users WHERE id = ?').get(id)) };
  }));
});

api.get('/admin/skidmons', (_req, res) => res.json({ rarities: RARITIES, skidmons: sql('SELECT * FROM skidmons ORDER BY base_value DESC, id').all() }));

api.post('/admin/skidmon/:id', writeLimit, (req, res) => {
  const old = sql('SELECT * FROM skidmons WHERE id = ?').get(toId(req.params.id)) ?? fail(404, 'No such Skidmon');
  const s = { ...old, ...req.body }; // a partial body edits only those fields
  if (!RARITIES.includes(s.rarity)) fail(400, 'Unknown rarity');
  if (!Number.isSafeInteger(s.drop_weight) || s.drop_weight < 0 || s.drop_weight > 1e6) fail(400, 'Drop weight must be a whole number from 0 to 1,000,000');
  const row = [wholeNumber(s.base_value, MAX_PRICE, 'Value'), wholeNumber(s.rap_value, MAX_PRICE, 'RAP'), s.rarity, flag(s.is_rare, 'is_rare'), flag(s.is_projected, 'is_projected'), s.drop_weight];
  res.json(tx(() => {
    const saved = sql('UPDATE skidmons SET base_value = ?, rap_value = ?, rarity = ?, is_rare = ?, is_projected = ?, drop_weight = ? WHERE id = ? RETURNING *').get(...row, old.id);
    if (saved.base_value !== old.base_value || saved.rap_value !== old.rap_value) {
      sql('SELECT DISTINCT user_id AS id FROM inventory WHERE skidmon_id = ?').all(old.id).forEach(({ id }) => refreshStats(id));
    }
    return saved;
  }));
});

api.post('/admin/users/:id/verified', writeLimit, (req, res) => {
  if (typeof req.body.verified !== 'boolean') fail(400, 'Send verified as true or false');
  if (!sql('UPDATE users SET is_verified = ? WHERE id = ?').run(Number(req.body.verified), toId(req.params.id)).changes) fail(404, 'No such collector');
  res.json({ ok: true });
});

api.use((_req, _res, next) => next(new HttpError(404, 'Not found')));

// Client-side routes all load the same page.
app.get(['/search', '/players', '/player/:id', '/users/:id', '/leaderboard', '/index', '/trades', '/trade-ads', '/feed'], (_req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));
app.use((_req, res) => res.status(404).sendFile(path.join(PUBLIC, 'index.html')));

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something broke on our side. Try again' : err.message });
});

// ADMIN_USERNAME + ADMIN_PASSWORD create the first admin. If the name is already registered it is
// only promoted when the password matches, so nobody can claim admin by registering the name first.
async function ensureAdmin() {
  const { ADMIN_USERNAME: name, ADMIN_PASSWORD: password } = process.env;
  if (!name || !password) return;
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
  const existing = sql('SELECT id, password_hash FROM users WHERE username = ?').get(name);
  if (existing?.password_hash && !await checkPassword(password, existing.password_hash)) {
    console.error('ADMIN_USERNAME exists with a different password, so it was not made admin');
    return;
  }
  const id = existing?.password_hash ? existing.id : createUser(checkUsername(name), await hashPassword(password));
  sql('UPDATE users SET is_badge_admin = 1, is_skidmons_owner = 1, is_value_team = 1 WHERE id = ?').run(id);
}

if (require.main === module) {
  ensureAdmin().then(() => app.listen(PORT, () => console.log(`Skidmons on http://localhost:${PORT}`)));
}

module.exports = { app, ensureAdmin, badgeEarned, pickWeighted, ODDS, ROLL_COST, SELL_RATE };
