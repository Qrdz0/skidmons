# Skidmons

A value tracker for Roskid limited items, in the style of Rolimons. Static site — the browser
calls the Roskid API (`https://www.roskid.xyz`) directly, which allows CORS, so no backend is needed.

## Pages
- `index.html` — home, with the top limiteds.
- `catalog.html` — all Roskid limiteds (from `items.json`); click a card for live stock/sales.
- `players.html` — player search. `player.html?id=` — a player's profile.
- `rolibadges.html` — every badge and how to earn it (list lives in `badges()` in `skid-pages.js`).
- `panel.html` — Value Team panel: item values, Rare and Projected. Saving commits to the separate
  [skidmons-team-values](https://github.com/Qrdz0/skidmons-team-values) repository, never to this one. The owner unlocks it
  with a GitHub key for that repository and makes random passwords for the team. `passwords.json` there holds the key
  encrypted with each password; `team.json` holds the Value Team badges (Roskid user ids). Check: `node panel.test.mjs`.

## Data
`values.json` is `{ "item id": value }`. An item that is not in it is worth its RAP.
`tags.json` is `{ "item id": ["rare", "projected"] }`.
Both files here are copies: `sync-values.mjs` pulls them in, and `skid-values.js` reads the live ones and falls back to these.
Everything else (`items.json`, `players.json`, `names.json`, `history.json`, `verified.json`) is written by
`node build-players.mjs` (Node 18+). The **Refresh site data** GitHub Action runs it daily, and
within half an hour of a values save.

## Local preview
Any static server works, e.g. `npx serve`. `server.js` is an optional local dev server (also
reverse-proxies the Roskid API) — not used by the deployed site.

## Hosting
Served by GitHub Pages at the apex domain in `CNAME` (`skidmons.xyz`).

Not affiliated with, endorsed by, or sponsored by Rolimons or Roblox Corporation.

## Game
`game/` is a separate Node app (creature collecting, trades and collector profiles). GitHub Pages
cannot run it. See `game/README.md`.
