/* Generates one HTML file per internal nav link, stamped from the lightest baked page
   (player.html) so every page shares identical chrome + working dropdowns. Each stamped
   page loads /skid-pages.js, which hides the baked content and renders the real page by URL.
   Self-check: asserts every internal nav href resolves to a file (no dead links).
   Run: node build-pages.mjs   */
import fs from 'node:fs';
import assert from 'node:assert';
import { createHash } from 'node:crypto';

const BASE_FILE = 'player.html';
const SOURCES = ['index.html', 'catalog.html', 'player.html']; // baked pages that carry the nav
const EXISTING = new Set(['', 'catalog', 'player', 'index']); // real hand-built pages (served already); never overwrite

// Nice tab titles; any path not listed falls back to a titleized segment.
const TITLES = {
  itemtable: 'Item Table', 'roblox-catalog': 'Roskid Catalog', 'free-roblox-limiteds': 'Free Roskid Limiteds',
  players: 'Players', leaderboard: 'Leaderboard', halloffame: 'Hall of Fame', tradecalculator: 'Trade Calculator',
  about: 'About', termsandprivacy: 'Terms & Privacy', contact: 'Contact', feedback: 'Feedback',
  trades: 'Trade Ads', valuechanges: 'Value Changes', projecteditems: 'Projected Items', luckycat: 'Lucky Cat',
  marketactivity: 'Market Activity', leaks: 'Leaks', skidmonsbadges: 'Skidmons Badges', staff: 'Staff', games: 'Games',
  gametable: 'Game Table', promotionrates: 'Promotion Rates', requestgame: 'Request a Game',
  developercommunitystaff: 'Developer Community', groups: 'Groups', deals: 'Deals', verify: 'Verify',
  discordbots: 'Discord Bots', articles: 'Articles', preferences: 'Preferences',
};

const titleize = (s) => s.split('-').map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');
assert.strictEqual(titleize('free-roblox-limiteds'), 'Free Roblox Limiteds', 'titleize');

// Dynamic links handled by the router (served via 404.html), never as static files.
const DYNAMIC_ROOTS = new Set(['item', 'bundle', 'player', 'article']);

// --- collect internal nav links from the baked pages ---
const segs = new Set();      // single-segment paths to serve, e.g. "itemtable"
const nested = new Set();    // nav subcategory paths to serve, e.g. "roblox-catalog/accessories"
const dynamic = new Set();   // /item/{id} etc. — routed client-side, not generated
for (const f of SOURCES) {
  const html = fs.readFileSync(f, 'utf8');
  for (const m of html.matchAll(/href="(\/[^"?#]*)"/g)) {
    const path = m[1].replace(/\/+$/, '');     // strip trailing slash
    if (path === '' || path.includes('$')) continue;   // "/" home, or JS template literal
    const parts = path.slice(1).split('/');
    if (/\.\w+$/.test(parts[parts.length - 1])) { dynamic.add(path); continue; } // asset or explicit-file ref (favicon.ico, catalog.html, *.png)
    if (parts.length === 1) { segs.add(parts[0].toLowerCase()); continue; }
    if (DYNAMIC_ROOTS.has(parts[0].toLowerCase())) { dynamic.add(path); continue; }     // /item/{id} etc.
    nested.add(parts.join('/').toLowerCase());
  }
}

// --- name the exact version of each script, so a browser never pairs a new page with an old saved script ---
const VERSIONED = /((?:src|href)="\/)(skid[\w-]*\.js|panel\.(?:js|css))(?:\?v=\w+)?"/g;
const version = (file) => createHash('sha256').update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 8);
for (const f of [...SOURCES, 'panel.html']) {
  const html = fs.readFileSync(f, 'utf8');
  const next = html.replace(VERSIONED, (_, attr, file) => `${attr}${file}?v=${version(file)}"`);
  if (next !== html) fs.writeFileSync(f, next);
}

// --- stamp a file per discovered path ---
const base = fs.readFileSync(BASE_FILE, 'utf8');
function stamp(seg) {
  const key = seg.split('/').pop();
  const title = TITLES[key] || titleize(key);
  return base
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>Skidmons | ${title}</title>`)
    .replace(/(<meta content=")[^"]*(" property="og:title"\/>)/, `$1${title} | Skidmons$2`)
    // item and 404 answer for many addresses, so they must not claim a single one
    .replace(/^.*(?:rel="canonical"|property="og:url")\/>\r?\n/gm, (line) => seg === 'item' || seg === '404' ? '' : line.replace('skidmons.xyz/players', `skidmons.xyz/${seg}`));
}
function write(rel) { fs.mkdirSync(rel.split('/').slice(0, -1).join('/') || '.', { recursive: true }); fs.writeFileSync(`${rel}.html`, stamp(rel)); }

let written = 0;
for (const seg of segs) if (!EXISTING.has(seg)) { write(seg); written++; }
for (const seg of nested) { write(seg); written++; }
write('item');                                  // utility page for /item?id=… detail
fs.writeFileSync('404.html', stamp('404'));     // GitHub Pages serves this for unknown paths; router themes it

// --- self-check: no dead static links ---
const must = [...segs].filter((s) => !EXISTING.has(s)).concat([...nested]);
const missing = must.filter((s) => !fs.existsSync(`${s}.html`));
assert.strictEqual(missing.length, 0, 'dead links remain: ' + missing.join(', '));

console.log(`stamped ${written} pages + item.html + 404.html from ${BASE_FILE}`);
console.log(`static nav links: ${segs.size} single + ${nested.size} nested (all resolve)`);
console.log(`dynamic links routed client-side (item/player/bundle/article): ${dynamic.size}`);
console.log('self-check passed: every static internal nav link resolves to a file.');
