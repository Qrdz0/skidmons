-- hash: SHA-256 of the password. The password itself is never stored.
CREATE TABLE IF NOT EXISTS people (name TEXT PRIMARY KEY COLLATE NOCASE, hash TEXT NOT NULL UNIQUE, owner INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS item_values (id INTEGER PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS item_tags (id INTEGER PRIMARY KEY, tags TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS badges (id INTEGER PRIMARY KEY);
-- every value or tag change, numbered for the Discord cards. NULL means the item had, or now has, no value of its own
CREATE TABLE IF NOT EXISTS changes (n INTEGER PRIMARY KEY, item INTEGER NOT NULL, old INTEGER, value INTEGER, old_tags TEXT NOT NULL, tags TEXT NOT NULL, note TEXT NOT NULL, person TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
-- filled by live.mjs. players.items is a JSON list of item ids, one per copy owned
CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, name TEXT NOT NULL, verified INTEGER NOT NULL, items TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, rap INTEGER NOT NULL, type TEXT NOT NULL DEFAULT ''); -- type: Hat, Gear...
-- the charts on item pages: one row per item per UTC day, holding that day's last look. best: lowest asking price, NULL when nobody is selling
CREATE TABLE IF NOT EXISTS item_days (item INTEGER NOT NULL, day TEXT NOT NULL, rap INTEGER NOT NULL, value INTEGER NOT NULL, best INTEGER, sellers INTEGER NOT NULL, copies INTEGER NOT NULL, available INTEGER NOT NULL, premium INTEGER NOT NULL, owners INTEGER NOT NULL, premium_owners INTEGER NOT NULL, hoarded INTEGER NOT NULL, PRIMARY KEY (item, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS live (key TEXT PRIMARY KEY, json TEXT NOT NULL);
-- from the site's feedback page. Anyone can write here, so name is only what the sender typed. AUTOINCREMENT: a number is never used twice
CREATE TABLE IF NOT EXISTS feedback (n INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
