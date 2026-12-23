# Skidmons

A value tracker for Roskid limited items, in the style of Rolimons. Static site — the browser
calls the Roskid API (`https://www.roskid.xyz`) directly, which allows CORS, so no backend is needed.

## Pages
- `index.html` — home, with the top limiteds.
- `catalog.html` — all Roskid limiteds (from `items.json`); click a card for live stock/sales.
- `player.html` — look up a Roskid user by numeric ID (RAP, collectibles, friends/followers).

## Data
`items.json` is a snapshot of the limited-item list, built from public user inventories because
Roskid's catalog search is login-gated. The **Refresh items.json** GitHub Action rebuilds it daily
(`build-items.mjs`); run it by hand with `node build-items.mjs` (Node 18+).

## Local preview
Any static server works, e.g. `npx serve`. `server.js` is an optional local dev server (also
reverse-proxies the Roskid API) — not used by the deployed site.

## Hosting
Served by GitHub Pages at the apex domain in `CNAME` (`skidmons.xyz`).

Not affiliated with, endorsed by, or sponsored by Rolimons or Roblox Corporation.

## Game
`game/` is a separate Node app (creature collecting, trades and collector profiles). GitHub Pages
cannot run it. See `game/README.md`.
