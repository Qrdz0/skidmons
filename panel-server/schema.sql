-- hash: SHA-256 of the password. The password itself is never stored.
CREATE TABLE IF NOT EXISTS people (name TEXT PRIMARY KEY COLLATE NOCASE, hash TEXT NOT NULL UNIQUE, owner INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS item_values (id INTEGER PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS item_tags (id INTEGER PRIMARY KEY, tags TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS badges (id INTEGER PRIMARY KEY);
-- every value change, numbered for the Discord cards. NULL means the item had, or now has, no value of its own
CREATE TABLE IF NOT EXISTS changes (n INTEGER PRIMARY KEY, item INTEGER NOT NULL, old INTEGER, value INTEGER, note TEXT NOT NULL, person TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
