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
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Creates the first admin at startup. The password needs 12 characters or more. The panel is at `/admin` |
| `DB_PATH` | Where the database file lives. Defaults to `skidmons.db` in this folder |
| `NODE_ENV=production` | Login cookies over HTTPS only |
| `TRUST_PROXY=1` | Set this behind a host's proxy (Render and similar), or rate limits treat every visitor as one person |
| `PORT` | Defaults to 3000 |

Put `DB_PATH` on a persistent disk. Free Render services have none, so the database is wiped on every
restart and deploy.

## How the numbers work
- Value, RAP and collectibles are always summed from the `inventory` table by `refreshStats()`. No request can set them.
- Rank counts collectors with a higher value, with RAP as the tie-break.
- Badges are not stored on players. They are worked out from `badge_config` on every profile view, so admin edits apply at once.
- Add Player makes a tracked page: a `users` row with an empty `password_hash`. It cannot log in, is left off the leaderboard, and whoever registers that username takes it over.
- `value` and `rap` prices per creature live in the `skidmons` table. After changing them, use Recalculate All Values & Ranks.

## Assets
The creature sprites and icons in `public/sprites.svg` were drawn for this project. Inter and Space
Grotesk are self-hosted under the SIL Open Font License.
