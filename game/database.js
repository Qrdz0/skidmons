'use strict';
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'skidmons.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const RARITIES = ['Common', 'Rare', 'Epic', 'Legendary', 'Mythical']; // tier = index + 1

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  shards INTEGER NOT NULL DEFAULT 0 CHECK (shards >= 0),
  value INTEGER NOT NULL DEFAULT 0,
  rap INTEGER NOT NULL DEFAULT 0,
  collectibles_count INTEGER NOT NULL DEFAULT 0,
  is_verified INTEGER NOT NULL DEFAULT 0,
  bio TEXT NOT NULL DEFAULT '',
  previous_names TEXT NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME
);
CREATE INDEX IF NOT EXISTS users_value ON users (value DESC, rap DESC);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS skidmons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  rarity TEXT NOT NULL CHECK (rarity IN ('Common', 'Rare', 'Epic', 'Legendary', 'Mythical')),
  base_value INTEGER NOT NULL,
  rap_value INTEGER NOT NULL,
  image_url TEXT NOT NULL,
  color TEXT NOT NULL,
  description TEXT NOT NULL,
  minted INTEGER NOT NULL DEFAULT 0 -- last serial handed out, so selling a copy never frees its serial
);

CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  skidmon_id INTEGER NOT NULL REFERENCES skidmons (id),
  copy_index INTEGER NOT NULL,
  obtained_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (skidmon_id, copy_index)
);
CREATE INDEX IF NOT EXISTS inventory_user ON inventory (user_id, skidmon_id);

CREATE TABLE IF NOT EXISTS player_stats_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  value INTEGER NOT NULL,
  rap INTEGER NOT NULL,
  collectibles INTEGER NOT NULL,
  recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS history_user ON player_stats_history (user_id, recorded_at);

CREATE TABLE IF NOT EXISTS badge_config (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('value', 'rap', 'collectibles', 'rank', 'verified', 'rarity')),
  threshold INTEGER NOT NULL,
  is_percent INTEGER NOT NULL DEFAULT 0, -- rank only: threshold is "top N%" instead of "rank N"
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sender_items TEXT NOT NULL,   -- JSON array of inventory ids
  receiver_items TEXT NOT NULL, -- JSON array of inventory ids
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'void')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS trades_receiver ON trades (receiver_id, status);
CREATE INDEX IF NOT EXISTS trades_sender ON trades (sender_id, status);

CREATE TABLE IF NOT EXISTS trade_ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  offer_items TEXT NOT NULL,   -- JSON array of inventory ids
  want_skidmons TEXT NOT NULL, -- JSON array of skidmon ids
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ads_user ON trade_ads (user_id, status);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('join', 'daily', 'roll', 'trade')),
  skidmon_id INTEGER REFERENCES skidmons (id),
  other_user_id INTEGER REFERENCES users (id) ON DELETE CASCADE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS events_user ON events (user_id, kind);
`);

// Columns added after the first release, for new and existing databases alike.
const columns = (table) => db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((c) => c.name);
for (const [table, column, type] of [
  ['users', 'is_badge_admin', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'is_skidmons_owner', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'is_value_team', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'value_adjust', 'INTEGER NOT NULL DEFAULT 0'], // set by hand: added on top of the vault's total
  ['users', 'rap_adjust', 'INTEGER NOT NULL DEFAULT 0'],
  ['skidmons', 'is_rare', 'INTEGER NOT NULL DEFAULT 0'],
  ['skidmons', 'is_projected', 'INTEGER NOT NULL DEFAULT 0'],
  ['skidmons', 'drop_weight', 'INTEGER NOT NULL DEFAULT 1'], // chance against others of the same rarity, 0 = never rolled
]) {
  if (!columns(table).includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
if (columns('users').includes('is_admin')) { // the three badges replaced the single admin flag
  tx(() => db.exec(`UPDATE users SET is_badge_admin = 1, is_skidmons_owner = 1, is_value_team = 1 WHERE is_admin = 1;
    ALTER TABLE users DROP COLUMN is_admin`));
}

const isEmpty = (table) => !db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get(); // table names are literals below

if (isEmpty('skidmons')) {
  const add = db.prepare('INSERT INTO skidmons (id, name, rarity, base_value, rap_value, image_url, color, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  [
    ['Crumblet', 'Common', 40, 36, '#c98f4e', 'Lives in toasters. Leaves evidence.'],
    ['Puddlop', 'Common', 45, 52, '#5aa9d6', 'Shows up after rain and refuses to drain.'],
    ['Sockrat', 'Common', 60, 48, '#9a8f86', 'Owns the other half of every pair you lost.'],
    ['Lampling', 'Common', 75, 81, '#e3c04f', 'Afraid of the dark, so it became a lamp.'],
    ['Bogbiscuit', 'Rare', 180, 205, '#7d9a55', 'Soggy on purpose. Do not dunk twice.'],
    ['Tinkertoad', 'Rare', 240, 221, '#b0764a', 'Fixes clocks by eating the slow parts.'],
    ['Snailor', 'Rare', 320, 344, '#6f8fd0', 'Captain of a very small, very slow ship.'],
    ['Gloomoth', 'Epic', 850, 910, '#8d7fa8', 'Drawn to bad moods and porch lights.'],
    ['Kettlefin', 'Epic', 1200, 1080, '#5f9ea0', 'Whistles at a hundred degrees.'],
    ['Voltusk', 'Legendary', 5200, 5650, '#e0a93b', 'One sneeze powers a village until Tuesday.'],
    ['Marrowmoose', 'Legendary', 7800, 7150, '#b9b3a2', 'Antlers first, then the rest of the moose.'],
    ['Skidrax', 'Mythical', 62000, 58400, '#d9383a', 'The first Skidmon. Has never once braked.'],
  ].forEach(([name, rarity, value, rap, color, text], i) =>
    add.run(i + 1, name, rarity, value, rap, `/sprites.svg#${name.toLowerCase()}`, color, text));
}

if (isEmpty('badge_config')) {
  const add = db.prepare('INSERT INTO badge_config (code, label, kind, threshold, is_percent, color, icon) VALUES (?, ?, ?, ?, ?, ?, ?)');
  [
    ['verified', 'Verified', 'verified', 1, 0, '#4a9eff', 'check'],
    ['rank_1', '#1', 'rank', 1, 0, '#e3b341', 'crown'],
    ['rank_10', '#10', 'rank', 10, 0, '#c0c7d1', 'crown'],
    ['top_10_percent', 'Top 10%', 'rank', 10, 1, '#4a9eff', 'crown'],
    ['top_25_percent', 'Top 25%', 'rank', 25, 1, '#7f8ea3', 'crown'],
    ['value_10k', '10K', 'value', 10000, 0, '#7f8ea3', 'chart'],
    ['value_50k', '50K', 'value', 50000, 0, '#4a9eff', 'chart'],
    ['value_100k', '100K+', 'value', 100000, 0, '#4a9eff', 'chart'],
    ['value_250k', '250K', 'value', 250000, 0, '#e3b341', 'chart'],
    ['value_500k', '500K', 'value', 500000, 0, '#e3b341', 'chart'],
    ['rap_100', '100', 'rap', 100, 0, '#3fb950', 'diamond'],
    ['rap_3k', '3K', 'rap', 3000, 0, '#3fb950', 'diamond'],
    ['rap_10k', '10K', 'rap', 10000, 0, '#3fb950', 'diamond'],
    ['collectibles_10', '10', 'collectibles', 10, 0, '#b0764a', 'box'],
    ['collectibles_100', '100+', 'collectibles', 100, 0, '#b0764a', 'box'],
    ['collectibles_300', '300+', 'collectibles', 300, 0, '#e3b341', 'box'],
    ['pull_legendary', 'Legendary', 'rarity', 4, 0, '#e3b341', 'star'],
    ['pull_mythical', 'Mythical', 'rarity', 5, 0, '#e5666a', 'star'],
  ].forEach((row) => add.run(...row));
}

// All queries are synchronous, so nothing can interleave; the transaction is for rollback on error.
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const cache = new Map();
function sql(text) {
  if (!cache.has(text)) cache.set(text, db.prepare(text));
  return cache.get(text);
}

module.exports = { db, tx, sql, RARITIES };
