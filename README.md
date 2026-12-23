# Skidmons

A value tracker for Roskid limited items, in the style of Rolimons. Static site — the browser
calls the Roskid API (`https://www.roskid.xyz`) directly, which allows CORS, so no backend is needed.

## Pages
- `index.html` — home, with the top limiteds.
- `catalog.html` — all Roskid limiteds (from `items.json`); click a card for live stock/sales.
- `players.html` — player search. `player.html?id=` — a player's profile.
- `rolibadges.html` — every badge and how to earn it (list lives in `badges()` in `skid-pages.js`).
- `panel.html` — owner panel for item values. Saving commits `values.json` with a GitHub key that has
  Contents read and write on this repo, so GitHub decides who can change values. Rare and Projected go to `tags.json`.

## Data
`values.json` is `{ "item id": value }`. An item that is not in it is worth its RAP.
`tags.json` is `{ "item id": ["rare", "projected"] }`.
Everything else (`items.json`, `players.json`, `names.json`, `history.json`, `verified.json`) is written by
`node build-players.mjs` (Node 18+). The **Refresh site data** GitHub Action runs it daily and after every
values save.

## Local preview
Any static server works, e.g. `npx serve`. `server.js` is an optional local dev server (also
reverse-proxies the Roskid API) — not used by the deployed site.

## Hosting
Served by GitHub Pages at the apex domain in `CNAME` (`skidmons.xyz`).

Not affiliated with, endorsed by, or sponsored by Rolimons or Roblox Corporation.

## Game
`game/` is a separate Node app (creature collecting, trades and collector profiles). GitHub Pages
cannot run it. See `game/README.md`.
