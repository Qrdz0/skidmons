# Skidmons

A value tracker for Roskid limited items, in the style of Rolimons. Static site — the browser
calls the Roskid API (`https://www.roskid.xyz`) directly, which allows CORS, so no backend is needed.

## Pages
- `index.html` — home, with the top limiteds.
- `catalog.html` — all Roskid limiteds (from `items.json`); click a card for live stock/sales.
- `players.html` — player search. `player.html?id=` — a player's profile.
- `skidmonsbadges.html` — every badge and how to earn it (list lives in `badges()` in `skid-pages.js`).
- `panel.html` — Value Team panel: item values, Rare and Projected. The owner also makes passwords, gives badges and reads the messages sent from `/feedback` there.
  Cloudflare Turnstile guards that form: the public key is in `skid-pages.js`, the secret is the Worker secret `TURNSTILE_SECRET`.
- `panel-server/` — the password server behind it, a Cloudflare Worker with a D1 database. It keeps only a hash of each
  password. Deploy: `npx wrangler deploy` in that folder. Lost the owner password: `node make-owner.mjs <file>` makes a new one.
  Each value, Rare or Projected change is posted to the Discord webhook in its `DISCORD_WEBHOOK` secret (`npx wrangler secret put DISCORD_WEBHOOK`). Never commit that address.
  `DISCORD_ROLE` in `wrangler.toml` is the id of the role each post pings.
  Checks: `node panel.test.mjs` and `panel-server/server.test.mjs`.

## Data
`values.json` is `{ "item id": value }`. An item that is not in it is worth its RAP.
`tags.json` is `{ "item id": ["rare", "projected"] }`.
Both files here are copies: `sync-values.mjs` pulls them in from the password server, and `skid-values.js` reads the live ones and falls back to these.
`panel-server/live.mjs` runs on the server's own timer and keeps items, the leaderboard and group member counts at most 5 minutes old.
The site reads those from the server (`skidData` in `skid-values.js`) and falls back to the files here.
Everything else, and those fallback files (`items.json`, `players.json`, `groups.json`, `names.json`, `history.json`, `verified.json`) is written by
`node build-players.mjs` (Node 18+). The **Refresh site data** GitHub Action runs it daily, and
within half an hour of a values save.

## After changing a script
Run `node build-pages.mjs`. It rebuilds the pages and names each script's new version in them, so browsers do not keep using an old one.

## Local preview
Any static server works, e.g. `npx serve`. `server.js` is an optional local dev server (also
reverse-proxies the Roskid API) — not used by the deployed site.

## Hosting
Served by GitHub Pages at the apex domain in `CNAME` (`skidmons.xyz`).

Endorsed by Roskid. Not affiliated with, endorsed by, or sponsored by Rolimons or Roblox Corporation.

## Game
`game/` is a separate Node app (creature collecting, trades and collector profiles). GitHub Pages
cannot run it. See `game/README.md`.
