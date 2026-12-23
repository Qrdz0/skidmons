# Skidmons game

A creature-collecting game with collector profiles: roll for 12 original Skidmons, trade copies and
track Value and RAP over time. Node, Express and SQLite, with no build step.

The tracker at skidmons.xyz (the parent folder) is a separate static site. GitHub Pages cannot run
this app, so it needs its own Node host.

## Run it
```
npm install
npm start        # http://localhost:3000
npm test
```
Needs Node 24 or newer (it uses the built-in `node:sqlite`).

## Settings
| Variable | What it does |
|---|---|
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Creates the first admin at startup and gives it all three team badges, on every start, so you cannot lock yourself out. The password needs 12 characters or more |
| `DB_PATH` | Where the database file lives. Defaults to `skidmons.db` in this folder |
| `NODE_ENV=production` | Login cookies over HTTPS only |
| `TRUST_PROXY=1` | Set this behind a host's proxy (Render and similar), or rate limits treat every visitor as one person |
| `PORT` | Defaults to 3000 |

Put `DB_PATH` on a persistent disk. Free Render services have none, so the database is wiped on every
restart and deploy.

## How the numbers work
- Value, RAP and collectibles are written only by `refreshStats()`: the sum of the `inventory` table plus `value_adjust` / `rap_adjust`, which hold what an admin set by hand.
- Rank counts collectors with a higher value, with RAP as the tie-break.
- Badges are not stored on players. They are worked out from `badge_config` on every profile view, so admin edits apply at once.
- Add Player makes a tracked page: a `users` row with an empty `password_hash`. It cannot log in, is left off the leaderboard, and whoever registers that username takes it over.
- `value` and `rap` prices per creature live in the `skidmons` table. Edit them in the panel and every owner's totals follow.

## Admin panel
`/admin` and every `/api/admin/*` route need at least one team badge: `BADGE_ADMIN` (Badge), `SKIDMONS_OWNER` or
`VALUE_TEAM`. They are the `is_badge_admin`, `is_skidmons_owner` and `is_value_team` columns on `users`, checked on every request by
`requireAdminBadge`. All three give the same full access, including giving badges to others.

- Totals set by hand move with later rolls and trades. Recalculate all drops them.
- Rare and Projected are labels only. They do not change prices or odds.
- `drop_weight` is the chance against others of the same rarity. A rarity with nothing left to roll drops out and the others share its odds.

## Assets
The creature sprites and icons in `public/sprites.svg` were drawn for this project. Inter and Space
Grotesk are self-hosted under the SIL Open Font License.
