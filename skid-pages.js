/* skidmons shared page engine — one script for every generated page.
   Each page is the baked Roskid (Rolimons-clone) chrome; this script hides the baked
   content inside #page_content_body and renders the right page by URL path, using the
   same open-CORS Roskid endpoints the catalog/player pages use.
   Routing: last path segment (…/itemtable or …/itemtable.html -> "itemtable"). */
(function () {
  'use strict';

  var API = 'https://www.roskid.xyz'; // Roskid API; called directly from the browser (CORS open).
  var SCAN = 60;                      // shortcut: scans users 1..SCAN; misses items/players held only by higher ids

  function fmt(n) { return n == null ? '\u2014' : Number(n).toLocaleString(); }
  function rbx(n) { return n == null ? fmt(n) : '<data class="rbx" value="' + Number(n) + '">' + fmt(n) + '</data>'; } // an amount with the Robux icon, styled in skid-search.js. <data>, so styles for span leave it alone
  // Item values set in the owner panel (/panel), by asset id. An item without one is worth its RAP.
  var VALUES = {};
  function valueOf(id, rap) { return VALUES[id] == null ? Number(rap) || 0 : VALUES[id]; }
  // Rare and Projected labels from the owner panel: { assetId: ['rare', 'projected'] }.
  var TAGS = {};
  function tagList(id) { return ['rare', 'projected'].filter(function (t) { return (TAGS[id] || []).indexOf(t) >= 0; }); }
  function tagHtml(id) { return tagList(id).map(function (t) { return '<span class="sk-tag ' + t + '"' + (t === 'projected' ? ' title="The price looks pushed up. Check it before you trade"' : '') + '>' + t.toUpperCase() + '</span>'; }).join(''); }
  function tagClass(id) { return tagList(id).map(function (t) { return ' is-' + t; }).join(''); }
  function cardTags(id) { return tagList(id).length ? '<span class="sk-tags">' + tagHtml(id) + '</span>' : ''; }
  function totalValue(items) { return (items || []).reduce(function (s, i) { return s + valueOf(i.assetId, i.recentAveragePrice); }, 0); }
  // Adds each item's value and sorts by it. Pure apart from VALUES.
  function priced(items) {
    return (items || []).map(function (i) { return { id: i.id, name: i.name, rap: i.rap, value: valueOf(i.id, i.rap) }; })
      .sort(function (a, b) { return b.value - a.value || (b.rap || 0) - (a.rap || 0); });
  }
  function totalRap(items) { return (items || []).reduce(function (s, i) { return s + (Number(i.recentAveragePrice) || 0); }, 0); }
  // "/foo/itemtable.html" -> "itemtable"; "/" -> "" . Pure -> unit-checked via ?selftest.
  function pathKey(p) { return String(p || '').replace(/\.html$/i, '').replace(/\/+$/, '').split('/').pop().toLowerCase(); }
  function mergeItems(lists) {
    var seen = {}, out = [];
    lists.forEach(function (d) { (d || []).forEach(function (x) {
      if (x && x.assetId != null && !(x.assetId in seen)) { seen[x.assetId] = 1; out.push({ id: x.assetId, name: x.name, rap: x.recentAveragePrice }); }
    }); });
    return out.sort(function (a, b) { return (b.rap || 0) - (a.rap || 0); });
  }
  // windowed page numbers with ellipsis: 1-based cur in 1..total -> e.g. [1,2,3,4,5,'...',200]
  function pageList(cur, total) {
    var out = [], i;
    if (total <= 7) { for (i = 1; i <= total; i++) out.push(i); return out; }
    var lo = Math.max(2, cur - 1), hi = Math.min(total - 1, cur + 1);
    if (cur <= 4) { lo = 2; hi = 5; }
    if (cur >= total - 3) { lo = total - 4; hi = total - 1; }
    out.push(1);
    if (lo > 2) out.push('...');
    for (i = lo; i <= hi; i++) out.push(i);
    if (hi < total - 1) out.push('...');
    out.push(total);
    return out;
  }
  // lowest listed price vs RAP -> discount %. null when not a priced deal.
  function dealPct(rap, prices) {
    var valid = (prices || []).filter(function (p) { return p > 0; });
    if (!valid.length || !(rap > 0)) return null;
    var price = Math.min.apply(null, valid);
    return { price: price, deal: Math.round((rap - price) / rap * 100) };
  }
  // Roblox/Roskid catalog name slug: spaces -> hyphens, drop other punctuation. Routing is by id,
  // so the slug is cosmetic; an empty/off slug still resolves. Pure.
  function slug(s) { return String(s == null ? '' : s).trim().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-'); }
  // ---- item page maths, all pure ----
  // 'Dominus Rex' -> 'DR'. A one-word name has none.
  function acronym(name) { var w = String(name || '').match(/[A-Za-z0-9]+/g) || []; return w.length < 2 ? '' : w.map(function (x) { return /^\d/.test(x) ? x : x.charAt(0).toUpperCase(); }).join(''); }
  // Roskid moves RAP a tenth of the way to each sale price; the first sale sets it.
  function rapAfter(rap, price) { return rap ? rap * 0.9 + price * 0.1 : price; }
  // RAP after every sale: [[time, rap]]. Empty when it does not end at today's RAP, so the chart never draws a guess.
  // sales: [{ t, price }] oldest first
  function rapHistory(sales, live) {
    var rap = 0, out = sales.map(function (s) { rap = rapAfter(rap, s.price); return [s.t, Math.round(rap)]; });
    return Math.abs(rap - (live || 0)) <= 2 ? out : [];
  }
  // One entry per day with sales: [[day start, average price, number sold]]
  function dailySales(sales) {
    var days = [];
    sales.forEach(function (s) {
      var t = new Date(s.t).setHours(0, 0, 0, 0), d = days[days.length - 1];
      if (!d || d[0] !== t) days.push(d = [t, 0, 0]);
      d[1] = (d[1] * d[2] + s.price) / ++d[2];
    });
    return days.map(function (d) { return [d[0], Math.round(d[1]), d[2]]; });
  }
  // Share of the available copies sold in the last 30 days
  function demandOf(sold, available) { var s = available ? sold / available : 0; return !s ? 'Terrible' : s < 0.1 ? 'Low' : s < 0.25 ? 'Normal' : s < 0.5 ? 'High' : 'Amazing'; }
  // RAP now against 30 days ago, or against the first sale if that was later. points: [[time, rap]] oldest first
  function trendOf(points, now) {
    var old = points.filter(function (p) { return p[0] <= now - 30 * 864e5; }).pop() || points[0], last = points[points.length - 1];
    if (!old || !old[1]) return 'None';
    var change = last[1] / old[1] - 1;
    return change > 0.05 ? 'Rising' : change < -0.05 ? 'Falling' : 'Stable';
  }

  // Usernames matching q, one row per player (names.json also keys display names). Prefix matches first. Pure.
  function searchNames(names, q) {
    q = String(q || '').trim().toLowerCase();
    var seen = {};
    return !q ? [] : Object.keys(names).filter(function (k) { return k.indexOf(q) >= 0; })
      .sort(function (a, b) { return a.indexOf(q) - b.indexOf(q) || a.length - b.length || (a < b ? -1 : 1); })
      .map(function (k) { return names[k]; }).filter(function (p) { return seen[p.id] ? false : (seen[p.id] = true); });
  }
  var TC_MAX = 20; // most slots a side in the trade calculator
  // What a trade gains: { by, pct }, pct null when nothing was given. Pure.
  function tradeGain(give, get) { return { by: get - give, pct: give ? Math.round(Math.abs(get - give) / give * 100) : null }; }
  // 'just now', '5 min ago', '3 hr ago', '2 days ago'. Pure.
  function ago(then, now) {
    var min = Math.floor((now - then) / 60000), n = min < 60 ? min : min < 1440 ? Math.floor(min / 60) : Math.floor(min / 1440);
    return min < 1 ? 'just now' : n + (min < 60 ? ' min' : min < 1440 ? ' hr' : n === 1 ? ' day' : ' days') + ' ago';
  }
  var OWNER_ID = 11; // "money", who runs Skidmons
  // Player badges from live numbers. s: { rank, total, rap, count, rarest, verified, owner, team }. Pure.
  function badges(s) {
    var top = s.rank ? s.rank / s.total * 100 : Infinity, out = [];
    function add(label, kind, icon, need, on) { out.push({ label: label, kind: kind, icon: icon, need: need, on: !!on }); } // icon: a file in /badge-icons
    if (s.owner) add('Owner', 'Skidmons', 'owner', 'Run Skidmons', true); // given, not earned, so nobody else sees it as locked
    if (s.team) add('Value Team', 'Skidmons', 'value-team', 'Be picked by the owner to set item values', true);
    add('\u2713', 'Verified', 'verified', 'Be verified on Roskid', s.verified);
    [1, 10].forEach(function (n) { add('#' + n, 'Rank', 'rank-' + n, n === 1 ? 'Be the #1 player by value' : 'Be in the top ' + n + ' players by value', s.rank && s.rank <= n); });
    [10, 25].forEach(function (n) { add(n + '%', 'Top', 'top-' + n + '-percent', 'Be in the top ' + n + '% of ranked players', top <= n); });
    [[100, '100+'], [500, '500+'], [1000, '1K+'], [2500, '2.5K+'], [5000, '5K+']].forEach(function (b) { add(b[1], 'RAP', 'rap-' + b[0], 'Reach R$ ' + fmt(b[0]) + ' total RAP', s.rap >= b[0]); });
    [10, 25, 50, 100].forEach(function (n) { add(n + '+', 'Items', 'collector-' + n, 'Own ' + n + ' collectibles', s.count >= n); });
    if (s.rarest) add('Owner', 'Rarest', s.rarest === 'Epic Egg' ? 'epic-egg-owner' : '', 'Own the ' + s.rarest + ', the most valuable item right now', s.ownsRarest);
    return out;
  }

  // Ownership-proof phrase, deterministic from the user id. MUST stay byte-identical to phraseFor in
  // build-players.mjs (same WORDS + xorshift32) so the daily build confirms what this page shows.
  var WORDS = 'light day night google skidmons red blue green gold star moon sun fire ice wind wave rock tree cloud rain snow storm river ocean tiger eagle wolf bear lion shark robot ghost'.split(' ');
  function phraseFor(id) {
    var s = (Number(id) >>> 0) || 1, out = [], i;
    for (i = 0; i < 5; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; out.push(WORDS[(s >>> 0) % WORDS.length]); }
    return out.join(' ');
  }

  if (location.search.indexOf('selftest') >= 0) {
    console.assert(pathKey('/itemtable') === 'itemtable', 'pathKey plain');
    console.assert(pathKey('/x/leaderboard.html') === 'leaderboard', 'pathKey html');
    console.assert(pathKey('/') === '', 'pathKey root');
    console.assert(totalRap([{ recentAveragePrice: 10 }, { recentAveragePrice: 5 }, { x: 1 }]) === 15, 'totalRap');
    console.assert(mergeItems([[{ assetId: 1, name: 'a', recentAveragePrice: 5 }], [{ assetId: 1 }, { assetId: 2, recentAveragePrice: 9 }]]).map(function (i) { return i.id; }).join() === '2,1', 'mergeItems dedupe+sort');
    console.assert(pageList(1, 5).join() === '1,2,3,4,5', 'pageList small');
    console.assert(pageList(1, 200).join() === '1,2,3,4,5,...,200', 'pageList start');
    console.assert(pageList(100, 200).join() === '1,...,99,100,101,...,200', 'pageList middle');
    console.assert(pageList(200, 200).join() === '1,...,196,197,198,199,200', 'pageList end');
    console.assert(JSON.stringify(dealPct(1000, [600, 576])) === '{"price":576,"deal":42}', 'dealPct min+round');
    console.assert(dealPct(1000, []) === null && dealPct(0, [5]) === null, 'dealPct guards');
    console.assert([acronym('BIG: Silverthorn Antlers'), acronym('New Years Crown 2012'), acronym('Goldrow'), acronym(null)].join() === 'BSA,NYC2012,,', 'acronym');
    var sold = [{ t: 1, price: 1000 }, { t: 2, price: 600 }, { t: 9e8, price: 576 }];
    console.assert(rapHistory(sold, 922).join(';') === '1,1000;2,960;900000000,922' && !rapHistory(sold, 700).length && !rapHistory([], 0).length, 'rapHistory ends at live RAP or stays empty');
    console.assert(dailySales(sold).map(function (d) { return d[1] + 'x' + d[2]; }).join() === '800x2,576x1', 'dailySales');
    console.assert([demandOf(0, 9), demandOf(3, 0), demandOf(1, 20), demandOf(1, 10), demandOf(1, 4), demandOf(9, 9)].join() === 'Terrible,Terrible,Low,Normal,High,Amazing', 'demandOf');
    console.assert([trendOf([], 1), trendOf([[1, 100]], 2), trendOf([[1, 100], [2, 120]], 3), trendOf([[1, 500], [2, 100], [90 * 864e5, 90]], 90 * 864e5)].join() === 'None,Stable,Rising,Falling', 'trendOf');
    console.assert(slug('Epic Egg') === 'Epic-Egg' && slug("Red Valk's  Hood") === 'Red-Valks-Hood', 'slug');
    VALUES = { 2: 50, 3: 0 };
    console.assert(priced([{ id: 1, rap: 9 }, { id: 2, rap: 1 }, { id: 3, rap: 99 }]).map(function (i) { return i.id + ':' + i.value; }).join() === '2:50,1:9,3:0', 'priced override, fallback, zero');
    console.assert(totalValue([{ assetId: 2, recentAveragePrice: 1 }, { assetId: 1, recentAveragePrice: 9 }]) === 59, 'totalValue');
    VALUES = {};
    TAGS = { 5: ['projected', 'rare', '<b>'] };
    console.assert(tagClass(5) === ' is-rare is-projected' && tagHtml(5).indexOf('<b>') < 0 && tagHtml(6) === '' && cardTags(6) === '', 'tags known only');
    TAGS = {};
    var ns = { ten: { id: 1 }, often: { id: 2 }, tenner: { id: 3 }, 'ten display': { id: 1 } };
    console.assert(searchNames(ns, 'TEN').map(function (p) { return p.id; }).join() === '1,3,2' && !searchNames(ns, ' ').length, 'searchNames order+dedupe+empty');
    var bs = badges({ rank: 1, total: 47, rap: 1000, count: 10 }).filter(function (b) { return b.on; }).map(function (b) { return b.label; }).join();
    console.assert(bs === '#1,#10,10%,25%,100+,500+,1K+,10+', 'badges thresholds');
    console.assert(badges({ owner: true })[0].kind === 'Skidmons' && !badges({}).some(function (b) { return b.kind === 'Skidmons'; }), 'owner badge only for the owner');
    console.assert(badges({ team: true })[0].label === 'Value Team', 'team badge');
    console.assert(badges({ rarest: 'Epic Egg', owner: true, team: true }).every(function (b) { return b.icon; }) && badges({ rarest: 'X' }).pop().icon === '', 'badge icons');
    console.assert(!badges({ rank: null, total: 1, rap: 0, count: 0 }).some(function (b) { return b.on; }), 'badges none');
    console.assert(JSON.stringify([tradeGain(200, 150), tradeGain(0, 5), tradeGain(7, 7)]) === '[{"by":-50,"pct":25},{"by":5,"pct":null},{"by":0,"pct":0}]', 'tradeGain');
    console.assert([0, 59, 60, 1439, 1440, 2880].map(function (m) { return ago(0, m * 60000); }).join() === 'just now,59 min ago,1 hr ago,23 hr ago,1 day ago,2 days ago', 'ago');
    console.assert(phraseFor(1) === 'day day red wave tree' && phraseFor(16) === 'tree rain snow wolf red', 'phraseFor');
    console.log('[skidmons] pages selftest ok');
    return;
  }

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  // The site's own files: always ask if a newer one exists, or a new page gets paired with old data
  function get(path) { return fetch(/^https?:/.test(path) || path.charAt(0) === '/' ? path : '/' + path, { cache: /^https?:/.test(path) ? 'default' : 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('API ' + r.status); return r.json(); }); }
  function thumb(id) { return API + '/asset-thumbnail/image?assetId=' + id + '&width=150&height=150&format=png'; }
  var IMG = ' onerror="this.style.visibility=\'hidden\'"'; // hide broken thumbs

  function scanItems() {
    var ids = []; for (var i = 1; i <= SCAN; i++) ids.push(i);
    return Promise.all(ids.map(function (id) {
      return get(API + '/v1/users/' + id + '/assets/collectibles?sortOrder=Asc&limit=100').then(function (j) { return j.data || []; }).catch(function () { return []; });
    })).then(mergeItems);
  }
  function scanPlayers() {
    var ids = []; for (var i = 1; i <= SCAN; i++) ids.push(i);
    var avatars = {};
    var pAv = get(API + '/v1/users/avatar-headshot?userIds=' + ids.join(',') + '&size=150x150&format=Png&isCircular=false')
      .then(function (j) { (j.data || []).forEach(function (a) { avatars[a.targetId] = a.imageUrl; }); }).catch(function () {});
    var pPlayers = Promise.all(ids.map(function (id) {
      return get(API + '/v1/users/' + id + '/assets/collectibles?sortOrder=Asc&limit=100')
        .then(function (j) { var c = j.data || []; return { id: id, rap: totalRap(c), value: totalValue(c), count: c.length }; }).catch(function () { return { id: id, rap: 0, value: 0, count: 0 }; });
    }));
    return Promise.all([pPlayers, pAv]).then(function (r) {
      return r[0].filter(function (p) { return p.rap > 0 || p.count > 0; })
        .map(function (p) { p.avatar = avatars[p.id] || ''; return p; })
        .sort(function (a, b) { return b.value - a.value; });
    });
  }

  // Items cache shared across renderers: instant paint from the snapshot, then one live re-scan.
  var ITEMS = null;
  function withItems(onData) {
    if (ITEMS) { onData(ITEMS); }
    skidData('items.json').then(function (x) { if (!ITEMS) { ITEMS = priced(x); onData(ITEMS); } }).catch(function () {})
      .then(function () { return scanItems(); }).then(function (x) {
        if (!x || !x.length) return;
        var live = {}; x.forEach(function (i) { live[i.id] = 1; });
        ITEMS = priced(x.concat((ITEMS || []).filter(function (i) { return !live[i.id]; }))); // the snapshot covers owners past SCAN
        onData(ITEMS);
      }).catch(function () {});
    // shortcut: load-time refresh only (no setInterval) to avoid repeated 60-request bursts on secondary pages
  }

  function ready(fn) { document.readyState !== 'loading' ? fn() : document.addEventListener('DOMContentLoaded', fn); }

  ready(function () {
    var body = document.getElementById('page_content_body');
    if (!body) return;

    var style = document.createElement('style');
    style.textContent =
      '#navbarUgcDropdown,[aria-labelledby="navbarUgcDropdown"],.navbar_menu_item_outer:has(#navbarUgcDropdown),.nav-item:has(#navbarUgcDropdown){display:none!important}' +
      '#skid-main{width:100%;max-width:1138px;margin:16px auto 40px;padding:0 12px;color:#e8eaed}' +
      '#skid-main h1{font-size:26px;margin:0 0 4px;color:#fff}' +
      '#skid-main .sub{color:#9aa0a6;font-size:13px;margin:0 0 20px}' +
      '#skid-main a{color:#e05658}' +
      '.skid-muted{color:#9aa0a6;font-size:14px;line-height:1.7}' +
      '.skid-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}' +
      '.skid-c{background:#1e2024;border:1px solid #34383d;border-radius:8px;overflow:hidden;display:block;text-decoration:none;color:inherit;transition:border-color .12s}' +
      '.skid-c:hover{border-color:#d9383a}' +
      '.sk-tag{display:inline-block;padding:0 6px;border-radius:2px;color:#14171c;font-size:12px;font-weight:600;line-height:20px;white-space:nowrap}.sk-tag.rare{position:relative;width:24px;height:24px;padding:0;background:url(/rare.svg) center/contain no-repeat;font-size:0;vertical-align:middle}.sk-tag.rare:hover::after{content:"Rare";position:absolute;top:28px;left:0;z-index:2;padding:0 8px;border-radius:4px;background:#0b0d10;color:#fff;font-size:13px;line-height:26px}.sk-tag.projected{background:#f0b429}:not(.sk-tags)>.sk-tag+.sk-tag{margin-left:4px}.is-rare,.is-projected{position:relative}.is-rare{box-shadow:0 0 0 1px #5dadec}.is-projected{box-shadow:0 0 0 1px #f0b429}.sk-tags{position:absolute;top:6px;left:6px;z-index:1;display:flex;align-items:center;flex-wrap:wrap;gap:4px}' +
      '.skid-t a.lnk{color:inherit;text-decoration:none}.skid-t tr.lnk{cursor:pointer}' +
      '.skid-c .thumb{width:100%;aspect-ratio:1/1;object-fit:contain;background:#2b2f34;display:block}' +
      '.skid-c .b{padding:9px 10px}.skid-c .n{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.skid-c .p{color:#e05658;font-weight:700;margin-top:3px}.skid-c .rap{color:#9aa0a6;font-size:12px}' +
      '#skid-main .it-top h1{flex-wrap:wrap;gap:4px 10px}.it-ac{color:#9aa3b2;font-weight:400}.it-rare{display:inline-flex;align-items:center;gap:4px;font-size:15px;font-weight:600}.it-rare .sk-tag.rare:hover::after{content:none}' +
      '#skid-main .it-h{font-size:18px;color:#fff;margin:24px 0 12px}' +
      '.it-tabs{display:flex;border-bottom:1px solid #353c48;overflow-x:auto;scrollbar-width:none}.it-tabs button{flex:1;min-height:44px;padding:0 12px;border:0;border-bottom:2px solid transparent;background:#1f232b;color:#9aa3b2;font-size:14px;white-space:nowrap;cursor:pointer}.it-tabs button:hover{color:#fff}.it-tabs button[aria-pressed=true]{background:none;border-color:#e05658;color:#fff;font-weight:600}' +
      '#skid-main :is(.it-tabs button,.it-tools :is(button,input),.it-list :is(button,select,input)):focus-visible{outline:2px solid #e54c4e;outline-offset:-2px}' +
      '.it-main{display:grid;grid-template-columns:minmax(0,1fr)}.it-pic{position:relative;display:grid;place-items:center;padding:16px;background:#1f232b}.it-pic img{width:232px;height:232px;object-fit:contain}.it-lim{position:absolute;left:16px;bottom:12px;padding:0 6px;border-radius:2px;background:#2f9e4f;color:#fff;font-size:11px;font-weight:700;line-height:18px;overflow:hidden}.it-lim b{display:inline-block;margin:0 -6px 0 6px;padding:0 6px;background:#f0b429;color:#14171c}' +
      '.it-facts{display:grid;grid-template-columns:1fr 1fr;gap:20px 16px;margin:0;padding:20px 24px}.it-facts>div,.it-4>div{display:flex;align-items:center;gap:12px;min-width:0}.it-facts svg,.it-4 svg{flex:none;width:24px;height:24px;color:#9aa3b2}.it-facts dt,.it-4 dt,.it-8 dt{font-weight:400;font-size:13px;color:#9aa3b2}.it-facts dd,.it-4 dd,.it-8 dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.it-facts dd{font-size:16px}' +
      '.it-4,.it-8{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:0 0 12px}.it-4>div{padding:14px 16px;background:#252a33;border:1px solid #353c48;border-radius:4px}.it-4 dd{font-size:19px}' +
      '.it-8 div{padding:12px 8px;text-align:center;background:#252a33;border:1px solid #353c48;border-top:2px solid #e05658;border-radius:4px}.it-8 dd{font-size:18px}' +
      '@media(min-width:760px){.it-main{grid-template-columns:280px minmax(0,1fr)}.it-pic{border-right:1px solid #353c48}.it-4,.it-8{grid-template-columns:repeat(4,1fr)}}@media(max-width:480px){.it-facts{padding:16px;gap:16px 8px}.it-facts>div,.it-4>div{gap:8px}.it-4>div{padding:12px}.it-facts svg,.it-4 svg{width:20px;height:20px}.it-4 dd{font-size:17px}}' +
      '.it-box{background:#252a33;border:1px solid #353c48;border-radius:4px;overflow:hidden;margin-bottom:12px}' +
      '.it-chart{padding:12px 16px}.it-tools{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px}.it-tools .pl-ranges{flex-wrap:wrap}.it-tools .pl-ranges button{min-width:42px;min-height:36px;font-size:13px}.it-dates{display:flex;align-items:center;gap:6px;color:#9aa3b2;font-size:13px}.it-dates input{height:36px;width:132px;padding:0 8px;border:1px solid #353c48;border-radius:4px;background:#1b1f26;color:#e6e9ef;color-scheme:dark;font:inherit}.it-dates button{display:grid;place-items:center;width:36px;height:36px;border:1px solid #353c48;border-radius:4px;background:none;color:#e6e9ef;cursor:pointer}@media(max-width:600px){.it-tools .pl-ranges{width:100%}.it-tools .pl-ranges button{flex:1;min-width:0;min-height:44px}.it-dates{width:100%}.it-dates input{flex:1;width:0;min-width:0;height:44px}.it-dates button{width:44px;height:44px}}' +
      '.it-plot{position:relative;margin-top:12px}.it-plot svg{display:block;width:100%;touch-action:pan-y}.it-plot .tip{position:absolute;top:0;left:0;padding:8px 12px;border:1px solid #353c48;border-radius:4px;background:#303642;font-size:13px;pointer-events:none;white-space:nowrap}.it-plot .tip[hidden]{display:none}.it-nav{display:block;width:100%;height:44px;margin-top:8px;cursor:grab;touch-action:pan-y}.it-chart text{fill:#9aa3b2;font-size:12px}' +
      '.it-chart .legend{display:flex;flex-wrap:wrap;justify-content:center}.it-chart .legend button{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 10px;border:0;background:none;color:#e6e9ef;font-size:14px;cursor:pointer}.it-chart .legend button::before{content:"";width:16px;height:3px;background:var(--c)}.it-chart .legend button[aria-pressed=false]{color:#7f8896}.it-chart .legend button[aria-pressed=false]::before{background:#555d6b}.it-chart p{margin:0;color:#9aa3b2;font-size:13px;text-align:center}' +
      '.it-bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:12px 16px;color:#9aa3b2;font-size:14px}.it-bar label{display:inline-flex;align-items:center;gap:8px}.it-bar :is(select,input){height:40px;padding:0 10px;border:1px solid #353c48;border-radius:4px;background:#1b1f26;color:#e6e9ef;font:inherit}.it-bar input{width:180px}@media(max-width:480px){.it-bar :is(select,input){height:44px;font-size:16px}.it-bar input{width:130px}}' +
      '.it-list table.skid-t th{padding:0}.it-list .skid-t th button{display:inline-flex;align-items:center;gap:4px;min-height:44px;padding:0 12px;border:0;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}.it-list .skid-t th.plain{padding:0 12px;cursor:default}.it-list .skid-t th span{width:10px;font-size:10px}.it-list .skid-t td{font-variant-numeric:tabular-nums;border-color:#353c48}.it-list .skid-t tr:hover td{background:#2a303a}' +
      '#skid-main .it-list a.it-who{display:inline-flex;align-items:center;gap:10px;color:#fff;font-weight:600;text-decoration:none}#skid-main .it-list a.it-who:hover{text-decoration:underline}.it-list .it-who img,.it-list .it-who i{width:36px;height:36px;object-fit:contain;border-radius:4px;background:#1f232b}.it-list .hid{color:#9aa3b2;font-weight:400}#skid-main .it-list .pl-btn{min-height:32px;padding:0 14px;border-radius:16px;font-size:13px}.it-list .lb-pg{margin:0}.it-rows{overflow-x:auto}.it-none{padding:32px 16px;text-align:center;color:#9aa3b2}' +
      '@media(max-width:700px){.it-list .skid-t th button,.it-list .skid-t th.plain,.it-list .skid-t td{padding-left:6px;padding-right:6px}.it-list .wide{display:none}.it-list .skid-t td:nth-child(2){white-space:nowrap}#skid-main .it-list .pl-btn{min-height:44px;border-radius:22px;padding:0 12px}#skid-main .it-list a.it-who{min-height:44px;white-space:normal;overflow-wrap:anywhere}}@media(max-width:480px){.it-tabs button{padding:0 4px;font-size:13px}.it-list .skid-t{font-size:13px}.it-list .skid-t th button,.it-list .skid-t th.plain,.it-list .skid-t td{padding-left:4px;padding-right:4px}.it-list .skid-t th span:empty{display:none}#skid-main .it-list a.it-who{gap:6px}.it-list .it-who img,.it-list .it-who i{width:28px;height:28px}}' +
      'table.skid-t{width:100%;border-collapse:collapse;font-size:14px}' +
      '.skid-t th,.skid-t td{padding:9px 12px;border-bottom:1px solid #2b2f34;text-align:left;white-space:nowrap}' +
      '.skid-t th{color:#9aa0a6;font-weight:600;cursor:pointer;user-select:none}' +
      '.skid-t td.num,.skid-t th.num{text-align:right}@media(max-width:700px){.skid-t th,.skid-t td{padding:9px 6px}.skid-t td:nth-child(2){white-space:normal}}' +
      '.skid-t tr:hover td{background:#1e2024}' +
      '.skid-t .img{width:34px;height:34px;object-fit:contain;vertical-align:middle;margin-right:9px;background:#2b2f34;border-radius:4px}' +
      '.skid-t .rank{color:#d9383a;font-weight:700}' +
      '.skid-bar{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px}' +
      '.skid-in{background:#1e2024;border:1px solid #34383d;color:#e8eaed;border-radius:6px;padding:9px 12px;font-size:14px;max-width:360px;flex:1}' +
      '.skid-btn{background:#d9383a;color:#fff;border:0;border-radius:6px;padding:9px 16px;font-weight:600;cursor:pointer;font-size:14px}' +
      '.skid-box{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:44px 24px;text-align:center;margin-top:10px}' +
      '.skid-box .ic{font-size:34px}.skid-box h2{margin:12px 0 8px;color:#fff;font-size:20px}' +
      '.mk-t th{cursor:default}.mk-t small{display:block;font-size:12px;color:#9aa0a6}.mk-t .up{color:#f07178}.mk-t .down{color:#4cc266}.mk-t a.lnk:hover{text-decoration:underline}.mk-t .num{font-variant-numeric:tabular-nums}@media(max-width:700px){.mk-t td:first-child{white-space:normal}.mk-t td.num:nth-child(2){white-space:nowrap}}@media(max-width:480px){.mk-t :is(th,td):nth-child(3){display:none}}.mk-s{margin:16px 0;color:#9aa0a6}' +
      '.tc-box{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:16px;margin:0 0 20px}.tc-wrap{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:32px}@media(max-width:700px){.tc-wrap{grid-template-columns:minmax(0,1fr);gap:24px}}' +
      '.tc-side h2{margin:0 0 12px;font-size:17px;color:#fff;text-align:center}.tc-side h2 small{font-size:13px;font-weight:400;color:#9aa0a6}' +
      '.tc-slots{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}@media(max-width:480px){.tc-slots{grid-template-columns:repeat(4,minmax(0,1fr))}}' +
      '.tc-slots button{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:1;min-width:0;padding:0;border:1px solid #34383d;border-radius:6px;background:#2b2f34;color:#9aa0a6;cursor:pointer}.tc-slots button:hover{border-color:#6b7075}.tc-slots button[aria-pressed=true]{border-color:#e54c4e;color:#e6e9ef}' +
      '.tc-slots img{width:100%;height:100%;padding:4px 4px 18px;object-fit:contain}.tc-slots b{position:absolute;left:0;right:0;bottom:2px;font-size:12px;color:#f07178;font-variant-numeric:tabular-nums}.tc-slots i{position:absolute;top:0;right:5px;font-style:normal;font-size:16px;line-height:20px;color:#c7ccd1}' +
      '.tc-rs{display:flex;align-items:center;justify-content:center;gap:8px;margin:16px 0 12px;font-weight:600;color:#c7ccd1}.tc-rs input{width:140px;height:44px;padding:0 12px;border:1px solid #4b5056;border-radius:6px;background:#1b1f26;color:#e6e9ef;font:inherit;font-size:16px}' +
      '.tc-side dl{display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;margin:0;align-items:baseline}.tc-side dt{text-align:right;font-weight:400;font-size:13px;color:#9aa0a6}.tc-side dd{margin:0;font-size:18px;font-weight:700;font-variant-numeric:tabular-nums}.tc-side .v,.tc-i .n.v b{color:#f07178}.tc-side .r{color:#4cc266}' +
      '.tc-diff{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 28px;max-width:560px;margin:20px auto 0;padding:12px 16px;border-radius:6px;background:#2b2f34;color:#c7ccd1;font-weight:600;text-align:center}.tc-diff .up{color:#4cc266}.tc-diff .down{color:#f07178}' +
      '.tc-bar{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center}.tc-q{position:relative;flex:1 1 240px}.tc-q input{width:100%;height:44px;padding:0 48px 0 14px;border:1px solid #4b5056;border-radius:6px;background:#1b1f26;color:#e6e9ef;font-size:16px}.tc-q button{position:absolute;top:0;right:0;width:44px;height:44px;border:0;background:none;color:#c7ccd1;font-size:20px;cursor:pointer}' +
      '.tc-max{display:flex;align-items:center;gap:8px;margin:0;font-size:14px;color:#c7ccd1}.tc-max select{height:44px;padding:0 10px;border:1px solid #4b5056;border-radius:6px;background:#1b1f26;color:#e6e9ef;font-size:16px;color-scheme:dark}' +
      '.tc-say{margin:12px 0;font-size:14px;color:#9aa0a6}.tc-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:12px}' +
      '.tc-i{display:block;min-width:0;padding:8px;border:1px solid #34383d;border-radius:6px;background:#252a33;color:#e6e9ef;font:inherit;font-size:13px;text-align:left;cursor:pointer}.tc-i:hover{border-color:#e54c4e}.tc-i strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.tc-i .pic{position:relative;display:block;height:112px;margin:8px 0;border-radius:4px;background:#2b2f34}.tc-i .pic img{width:100%;height:100%;object-fit:contain}.tc-i .pic .sk-tags{position:absolute;top:4px;left:4px}.tc-i .n{display:flex;justify-content:space-between;color:#9aa0a6}.tc-i .n b{color:#e6e9ef;font-variant-numeric:tabular-nums}' +
      '#skid-main :is(.tc-box button,.tc-box input,.tc-box select):focus-visible{outline:2px solid #e54c4e;outline-offset:2px}' +
      // player leaderboard cards (Rolimons-style grid)
      '.lb-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}' +
      '.lb-c{background:#1e2024;border:1px solid #34383d;border-radius:6px;overflow:hidden;display:block;text-decoration:none;color:inherit;transition:border-color .12s}' +
      '.lb-c:hover{border-color:#d9383a}' +
      '.lb-h{padding:8px 11px;font-weight:700;font-size:15px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:5px}' +
      '.lb-h .vb{flex:none;width:18px;height:18px}' +
      '.lb-av{background:#26292e;height:168px;display:flex;align-items:center;justify-content:center}' +
      '.lb-av img{width:150px;height:150px;object-fit:contain}' +
      '.lb-s{padding:4px 11px 9px}' +
      '.lb-row{display:flex;justify-content:space-between;align-items:baseline;padding:4px 0;font-size:13px}' +
      '.lb-row span{color:#9aa0a6}.lb-row b{font-weight:700}' +
      '.lb-row b.v{color:#d64b4d}.lb-row b.r{color:#62c462}' +
      '.gr-c{position:relative}#skid-main .gr-c .lb-h a{color:#fff;overflow:hidden;text-overflow:ellipsis}.gr-c .lb-h a::after{content:"";position:absolute;inset:0}' +
      '.gr-c:focus-within{border-color:#d9383a}.gr-o{position:relative;margin:-12px 0;padding:12px 0 12px 12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700}' +
      '.lb-pg{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:0 0 18px}' +
      '.lb-pg button{display:inline-flex;align-items:center;justify-content:center;min-width:40px;height:40px;padding:0 8px;background:transparent;border:0;color:#c7ccd1;border-radius:6px;font-size:14px;font-variant-numeric:tabular-nums;cursor:pointer;transition:background-color .12s,color .12s}@media(max-width:480px){.lb-pg button{min-width:32px;height:44px;padding:0 4px}}' +
      '.lb-pg button:hover:not(:disabled,.active){background:#34383d;color:#fff}' +
      '.lb-pg button.active{background:#d9383a;color:#fff;font-weight:600;cursor:default}' +
      '.lb-pg button:disabled{opacity:.35;cursor:default}' +
      '.lb-pg .dots{color:#9aa0a6;padding:0 2px}' +
      // deals grid (Rolimons-style: image + Price/RAP/Deal)
      '.dl-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(232px,1fr));gap:14px}' +
      '.dl-c{background:#1e2024;border:1px solid #34383d;border-radius:6px;overflow:hidden;display:block;text-decoration:none;color:inherit;transition:border-color .12s}' +
      '.dl-c:hover{border-color:#d9383a}' +
      '.dl-h{padding:7px 10px;font-weight:700;font-size:14px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-bottom:1px solid #2b2f34}' +
      '.dl-c.hot .dl-h{background:#1f6f45;border-bottom-color:#1f6f45}' +
      '.dl-b{display:flex;gap:10px;padding:10px}' +
      '.dl-b img{width:96px;height:96px;object-fit:contain;background:#26292e;border-radius:4px;flex:none}' +
      '.dl-s{flex:1;display:flex;flex-direction:column;justify-content:center;gap:6px}' +
      '.dl-row{display:flex;justify-content:space-between;align-items:baseline;font-size:13px}' +
      '.dl-row span{color:#9aa0a6}.dl-row b{font-weight:700;color:#e8eaed}.dl-row b.pct{color:#62c462}' +
      '.dl-ctrls{display:flex;gap:16px;flex-wrap:wrap;margin:0 0 18px}' +
      '.dl-ctrls label{display:flex;flex-direction:column;gap:5px;font-size:12px;color:#9aa0a6}' +
      '.dl-ctrls select{background:#1e2024;border:1px solid #34383d;color:#e8eaed;border-radius:6px;padding:9px 12px;font-size:14px;min-width:160px;cursor:pointer}' +
      '.dl-ctrls select:hover{border-color:#d9383a}' +
      // player lookup and profile
      '#page_content_body:has(.pl-search,.pl-cols,.bd-g){flex:1 1 0;min-width:0}' + // the template shrink-wraps this box, so the badge strip would widen the page
      '.pl-search{position:relative;max-width:1000px;margin:8px auto 14px}' +
      '#skid-main .pl-in{width:100%;height:56px;padding:0 64px 0 16px;border:0;border-radius:0;background:#e8e8e8;color:#1b1f26;font-size:18px}' +
      '.pl-in::placeholder{color:#575e6b;opacity:1}' +
      '.pl-x{position:absolute;top:6px;right:6px;width:44px;height:44px;border:0;background:#353c48;color:#fff;font-size:20px;line-height:1;cursor:pointer}.pl-x:hover{background:#1b1f26}' +
      '#skid-main .pl-status{text-align:center;margin:0 0 16px;font-size:14px}' +
      '.pl-g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}@media(min-width:600px){.pl-g{grid-template-columns:repeat(auto-fill,208px);justify-content:center}}' +
      '#skid-main a.pl-c,.pl-p{background:#252a33;border:1px solid #353c48;border-radius:4px;color:#e6e9ef}' +
      '#skid-main a.pl-c{display:block;min-width:0;text-decoration:none}#skid-main a.pl-c:hover{border-color:#e54c4e}' +
      '.pl-n{display:flex;align-items:center;gap:6px;min-height:44px;padding:6px 12px;font-weight:600}.pl-n span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.pl-vb{flex:none;width:18px;height:18px}' +
      '.pl-box{background:#2a2e37;border-top:1px solid #353c48;aspect-ratio:1/1;display:flex;align-items:center;justify-content:center}.pl-box img{width:80%;height:80%;object-fit:contain}' +
      '.pl-box img.pl-none{width:40%;height:40%;opacity:.35;filter:grayscale(1)}' +
      '.pl-miss{text-align:center;margin-top:28px}.pl-miss p{color:#9aa3b2;font-size:14px;margin:0 0 8px}' +
      '#skid-main .pl-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border:0;border-radius:6px;background:#e12f32;color:#fff;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer}#skid-main .pl-btn:hover{background:#d61f22}' +
      '#skid-main .pl-btn.dark{background:#303642;border-radius:22px;padding:0 24px}#skid-main .pl-btn.dark:hover{background:#3b4250}' +
      '#skid-main :is(.lb-pg button,.pl-btn,.pl-x,.pl-in,a.pl-c,.pl-ranges button,.legend button):focus-visible{outline:2px solid #e54c4e;outline-offset:2px}' +
      '.pl-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}#skid-main .pl-top h1{display:flex;align-items:center;gap:8px;overflow-wrap:anywhere}#skid-main .pl-top .sub{margin:0}.pl-acts{display:flex;flex-wrap:wrap;gap:8px}' +
      '.pl-cols{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}@media(min-width:900px){.pl-cols{grid-template-columns:340px minmax(0,1fr)}}' +
      '.pl-p{padding:16px;margin-bottom:16px}.pl-cols .pl-p{margin-bottom:0}.pl-cols{margin-bottom:16px}.pl-p h2{font-size:18px;margin:0;color:#fff}' +
      '.pl-p .pl-box{border:1px solid #353c48;border-radius:4px;aspect-ratio:auto;height:248px}.pl-p .pl-box img{width:216px;height:216px}.pl-p .pl-box img.pl-none{width:96px;height:96px}' +
      '.pl-t{display:grid;grid-template-columns:1fr 1fr;margin:8px 0 0}.pl-t div{padding:10px 0;border-bottom:1px solid #353c48;min-width:0}.pl-t div:nth-last-child(-n+2){border:0;padding-bottom:0}' +
      '.pl-t dt,.pl-bar dt{font-weight:400;font-size:13px;color:#9aa3b2}.pl-t dd{margin:0;font-size:20px;font-weight:600;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.pl-t dd.small{font-size:15px}' +
      '.pl-bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:16px}.pl-bar dl{display:flex;flex-wrap:wrap;gap:12px 32px;margin:0}.pl-bar dd{margin:0;font-weight:600;font-size:14px}' +
      '.pl-gh{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;color:#9aa3b2;font-size:13px}.pl-ranges{display:inline-flex;border:1px solid #353c48;border-radius:6px;overflow:hidden}' +
      '.pl-ranges button{min-width:48px;min-height:44px;border:0;background:none;color:#e6e9ef;cursor:pointer}.pl-ranges button[aria-pressed=true]{background:#303642;font-weight:600}' +
      '.pl-p .plot{position:relative;height:300px;margin-top:12px}.pl-p .plot canvas{width:100%;height:100%;display:block;touch-action:pan-y}' +
      '.pl-p .tip{position:absolute;top:0;left:0;padding:8px 12px;border:1px solid #353c48;border-radius:4px;background:#303642;font-size:13px;pointer-events:none;white-space:nowrap}.pl-p .tip[hidden]{display:none}' +
      '.pl-p .legend{display:flex;flex-wrap:wrap;justify-content:center}.pl-p .legend button{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 10px;border:0;background:none;color:#e6e9ef;font-size:14px;cursor:pointer}.pl-p .legend button::before{content:"";width:16px;height:2px;background:var(--c)}.pl-p .legend button[aria-pressed=false]{color:#9aa3b2;text-decoration:line-through}' +
      '.pl-empty{display:grid;place-content:center;min-height:260px;text-align:center;color:#9aa3b2}' +
      '.pl-own{display:flex;align-items:center;gap:16px;border-color:#e54c4e}.pl-own img{width:64px;height:64px;object-fit:contain;flex:none}.pl-own p{margin:4px 0 0;color:#b8c0cc;font-size:14px}' +
      '.pl-bs{display:flex;gap:12px;overflow-x:auto;padding:12px 0 4px;scrollbar-width:thin}' +
      '.pl-b{padding:0 6px;flex:none;width:80px;height:80px;border-radius:50%;border:2px solid #f07178;display:grid;place-content:center;text-align:center;font-size:14px;font-weight:700;line-height:1.2;color:#e6e9ef}.pl-b small{display:block;font-size:11px;font-weight:400;color:#9aa3b2}.pl-b.off{opacity:.5;border-style:dashed}.pl-bi{flex:none;width:80px;height:80px}.pl-bi.off{opacity:.4;filter:grayscale(1)}' +
      '#skid-main a.skid-c.pl-i{color:#e6e9ef;background:#252a33;border-color:#353c48}#skid-main a.skid-c.pl-i:hover{border-color:#e54c4e}.pl-i .thumb{background:#2a2e37}#skid-main .pl-i .p{color:#45c463;margin:0}.pl-i .v{color:#eb7072;font-weight:700;margin-top:3px}.pl-i small{color:#9aa3b2;font-size:12px}' +
      '.bd-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:16px}.bd-g .pl-p{margin:0}.bd-l{list-style:none;margin:0;padding:0}.bd-l li{display:flex;align-items:center;gap:14px;padding:10px 0;border-top:1px solid #353c48;font-size:14px}' +
      '.pl-d{width:min(560px,calc(100vw - 32px));max-height:85vh;padding:20px;border:1px solid #353c48;border-radius:8px;background:#252a33;color:#e6e9ef;overflow:auto}.pl-d::backdrop{background:rgba(10,12,15,.7)}.pl-d h2{font-size:20px;margin:0 0 12px}.pl-d h3{font-size:15px;margin:16px 0 4px}' +
      '.pl-d ul{list-style:none;margin:0;padding:0}.pl-d li{display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid #353c48;font-size:14px}.pl-d li .pl-b{padding:0 6px;width:64px;height:64px;font-size:12px}.pl-d li .pl-bi{width:64px;height:64px}' +
      '.pl-d .pl-dh{display:flex;justify-content:space-between;align-items:start}.pl-d .pl-dh .pl-x{position:static;border-radius:4px;flex:none}.pl-d input{width:100%;height:44px;padding:0 12px;border:1px solid #353c48;border-radius:6px;background:#1b1f26;color:#e6e9ef;font-size:16px;margin:8px 0 12px}.pl-d .err{color:#f07178;min-height:20px;margin:0 0 8px;font-size:14px}' +
      // verify page
      '.vf-card{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:20px;margin-top:4px;max-width:620px}' +
      '.vf-card h2{margin:0 0 12px;color:#fff;font-size:19px}' +
      '.vf-card.vf-ok{border-color:#2f8f4e}.vf-card.vf-ok h2{color:#62c462}' +
      '.fb-f label{display:block;margin:0 0 4px;font-size:14px;color:#c7ccd1}.fb-f :is(input,textarea){display:block;width:100%;margin:0 0 16px;padding:10px 12px;border:1px solid #4b5056;border-radius:6px;background:#1b1f26;color:#e6e9ef;font:inherit;font-size:16px}.fb-f textarea{min-height:160px;resize:vertical}.fb-f input{height:44px}.fb-f :is(input,textarea):focus-visible{outline:2px solid #e54c4e;outline-offset:2px}.fb-f button:disabled{opacity:.5;cursor:default}.fb-h{min-height:65px;margin:0 0 16px}.fb-s{margin:12px 0 0;min-height:21px;font-size:14px;color:#c7ccd1}.fb-s.err{color:#f0b429}' +
      '.vf-steps{margin:0 0 16px;padding-left:20px;color:#c7ccd1;font-size:14px;line-height:1.8}' +
      '.vf-phrase{background:#0f1113;border:1px dashed #4b5056;border-radius:8px;padding:14px 16px;font-size:18px;font-weight:700;color:#e8eaed;margin-bottom:12px;user-select:all;word-spacing:3px}';
    document.head.appendChild(style);

    var main = document.createElement('div');
    main.id = 'skid-main';
    body.insertBefore(main, body.firstChild);
    function hideBaked() { Array.prototype.forEach.call(body.children, function (c) { if (c !== main) c.style.setProperty('display', 'none', 'important'); }); }
    hideBaked();
    new MutationObserver(hideBaked).observe(body, { childList: true });

    function header(title, sub) { return '<h1>' + esc(title) + '</h1>' + (sub ? '<p class="sub">' + esc(sub) + '</p>' : ''); }
    function loading(t) { main.innerHTML = header(t, '') + '<div class="skid-muted">Loading live Roskid data\u2026</div>'; }

    // ---- renderers ----
    function renderGrid(title, sub, keep) {
      loading(title);
      withItems(function (items) {
        var list = keep ? items.filter(keep) : items;
        main.innerHTML = header(title, sub) + (list.length
          ? '<div class="skid-g">' + list.map(function (d) {
              return '<a class="skid-c' + tagClass(d.id) + '" href="/item?id=' + d.id + '">' + cardTags(d.id) + '<img class="thumb" loading="lazy" alt="" src="' + thumb(d.id) + '"' + IMG + '>' +
                '<div class="b"><div class="n" title="' + esc(d.name) + '">' + esc(d.name || d.id) + '</div><div class="p">' + rbx(d.value) + '</div><div class="rap">RAP ' + rbx(d.rap) + '</div></div></a>';
            }).join('') + '</div>'
          : '<div class="skid-box"><h2>Nothing here yet</h2><div class="skid-muted">No Roskid limiteds fit this page right now.</div></div>');
      });
    }

    function renderTable(title, sub) {
      loading(title);
      var dir = 1, key = 'value'; // dir 1 = descending (highest value first)
      withItems(function (items) {
        function draw() {
          var rows = items.slice().sort(function (a, b) { var x = a[key], y = b[key]; if (key === 'name') { x = (x || '').toLowerCase(); y = (y || '').toLowerCase(); return x < y ? -dir : x > y ? dir : 0; } return ((y || 0) - (x || 0)) * dir; });
          main.innerHTML = header(title, sub) +
            '<table class="skid-t"><thead><tr><th>#</th><th data-k="name">Item</th><th class="num" data-k="value">Value</th><th class="num" data-k="rap">RAP</th></tr></thead><tbody>' +
            rows.map(function (d, i) {
              return '<tr class="lnk" onclick="location.href=\'/item?id=' + d.id + '\'"><td class="rank">' + (i + 1) + '</td><td><img class="img" loading="lazy" alt="" src="' + thumb(d.id) + '"' + IMG + '>' + esc(d.name || d.id) + ' ' + tagHtml(d.id) + '</td><td class="num">' + rbx(d.value) + '</td><td class="num">' + rbx(d.rap) + '</td></tr>';
            }).join('') + '</tbody></table>';
          main.querySelectorAll('th[data-k]').forEach(function (th) { th.onclick = function () { var k = th.dataset.k; if (k === key) dir = -dir; else { key = k; dir = 1; } draw(); }; });
        }
        draw();
      });
    }

    // Rolimons-style player card grid: name + avatar + Rank/Value/RAP, paged 10/card.
    // Real names + RAP come from the baked /players.json (the source endpoint is CORS-blocked);
    // avatars are fetched live (that endpoint is CORS-open). Falls back to an anonymous live scan.
    function renderLeaderboard(title, sub) {
      loading(title);
      function show(players) {
        if (!players || !players.length) { main.innerHTML = header(title, sub) + '<div class="skid-box"><h2>No players found</h2><div class="skid-muted">Couldn\u2019t load the Roskid leaderboard right now.</div></div>'; return; }
        var per = 10, page = 1, pages = Math.max(1, Math.ceil(players.length / per));

        function card(p, rank) {
          return '<a class="lb-c" href="/player?id=' + p.id + '">' +
            '<div class="lb-h"><span style="overflow:hidden;text-overflow:ellipsis">' + esc(p.name) + '</span>' + (p.verified ? '<img class="vb" src="/badge-icons/verified.svg" alt="Verified">' : '') + '</div>' +
            '<div class="lb-av"><img alt="" loading="lazy" src="' + esc(p.avatar || '') + '"' + IMG + '></div>' +
            '<div class="lb-s"><div class="lb-row"><span>Rank</span><b>#' + rank + '</b></div>' +
            '<div class="lb-row"><span>Value</span><b class="v">' + rbx(p.value == null ? p.rap : p.value) + '</b></div>' +
            '<div class="lb-row"><span>RAP</span><b class="r">' + rbx(p.rap) + '</b></div></div></a>';
        }
        function draw() {
          var start = (page - 1) * per, slice = players.slice(start, start + per);
          var pager = pages <= 1 ? '' : '<nav class="lb-pg" aria-label="Pages"><button aria-label="Previous page" data-p="' + (page - 1) + '"' + (page === 1 ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>' +
            pageList(page, pages).map(function (n) { return n === '...' ? '<span class="dots">\u2026</span>' : '<button data-p="' + n + '"' + (n === page ? ' class="active" aria-current="page"' : '') + '>' + n + '</button>'; }).join('') +
            '<button aria-label="Next page" data-p="' + (page + 1) + '"' + (page === pages ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></nav>';
          main.innerHTML = header(title, sub) + pager +
            '<div class="lb-g">' + slice.map(function (p, i) { return card(p, start + i + 1); }).join('') + '</div>' +
            '<p class="sub" style="margin-top:16px">Value is set by Skidmons. Items without a set value count at their RAP. Updated every 5 minutes from public Roskid inventories.</p>';
          main.querySelectorAll('.lb-pg button[data-p]').forEach(function (b) { b.onclick = function () { var n = +b.dataset.p; if (n >= 1 && n <= pages && n !== page) { page = n; draw(); main.querySelector('.lb-pg .active').focus({ preventScroll: true }); window.scrollTo(0, 0); } }; });
        }
        draw(); // avatars are baked into players.json (full-body); no live fetch needed
      }
      skidData('players.json').then(function (p) { show(p || []); })
        .catch(function () { scanPlayers().then(function (ps) { show(ps.map(function (p) { return { id: p.id, name: 'User ' + p.id, rap: p.rap, value: p.value, verified: false, avatar: p.avatar }; })); }).catch(function () { show([]); }); });
    }

    // The biggest groups, from /groups.json. The whole card opens the group on Roskid; the owner's name opens their profile here.
    function renderGroups() {
      loading('Groups');
      skidData('groups.json').then(function (groups) {
        main.innerHTML = header('Groups', 'The ' + groups.length + ' biggest groups on Roskid.') + '<div class="lb-g">' + groups.map(function (g, i) {
          var o = g.owner;
          return '<div class="lb-c gr-c"><div class="lb-h"><a href="https://www.roskid.xyz/groups/' + Number(g.id) + '/' + (slug(g.name) || 'group') + '" target="_blank" rel="noopener" title="' + esc(g.name) + '">' + esc(g.name) + '</a></div>' +
            '<div class="lb-av"><img alt="" loading="lazy" src="' + esc(g.icon || '/favicon.svg') + '"' + IMG + '></div>' +
            '<div class="lb-s"><div class="lb-row"><span>Rank</span><b>#' + (i + 1) + '</b></div>' +
            '<div class="lb-row"><span>Members</span><b class="v">' + fmt(g.members) + '</b></div>' +
            '<div class="lb-row"><span>Owner</span>' + (o ? '<a class="gr-o" href="/player?id=' + Number(o.id) + '">' + esc(o.name) + '</a>' : '<b>Unknown</b>') + '</div></div></div>';
        }).join('') + '</div><p class="sub" style="margin-top:16px">Click a group to open it on Roskid. Member counts update every 5 minutes. New groups are added once a day.</p>';
      }).catch(function () { main.innerHTML = header('Groups', '') + '<div class="skid-box"><h2>Could not load groups</h2><div class="skid-muted">Refresh the page to try again.</div></div>'; });
    }

    // ---- player lookup and profile ----
    var NO_AVATAR = '<img class="pl-none" alt="" src="/favicon.svg">';
    function tick(v) { return v ? '<img class="pl-vb" src="/badge-icons/verified.svg" alt="Verified" title="Verified">' : ''; }
    function dialog(title, html) {
      var d = document.createElement('dialog');
      d.className = 'pl-d';
      d.innerHTML = '<div class="pl-dh"><h2>' + esc(title) + '</h2><button class="pl-x" aria-label="Close">\u00d7</button></div>' + html;
      d.querySelector('.pl-x').onclick = function () { d.close(); };
      d.onclick = function (e) { if (e.target === d) d.close(); };
      d.onclose = function () { d.remove(); };
      main.appendChild(d);
      d.showModal();
      return d;
    }

    function renderLookup() {
      main.innerHTML = '<h1 style="text-align:center;margin-bottom:12px">Player Lookup</h1>' +
        '<div class="pl-search"><input class="pl-in" type="text" aria-label="Search players" placeholder="Search players..." maxlength="40" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search"><button class="pl-x" aria-label="Clear search" hidden>\u00d7</button></div>' +
        '<p class="sub pl-status" role="status">Loading players</p><div class="pl-g"></div>' +
        '<div class="pl-miss"><p>Can\u2019t find your player?</p><button class="pl-btn dark">Add Player</button></div>';
      var input = main.querySelector('.pl-in'), clear = main.querySelector('.pl-x'), status = main.querySelector('.pl-status'), grid = main.querySelector('.pl-g');
      var names = null, faces = {}, timer = 0, LIMIT = 24;

      function run() {
        clearTimeout(timer);
        var q = input.value.trim();
        clear.hidden = !input.value;
        history.replaceState(null, '', location.pathname + (q ? '?q=' + encodeURIComponent(q) : '')); // Back returns to these results
        if (!names) return;
        var all = searchNames(names, q), list = all.slice(0, LIMIT);
        status.textContent = !q ? 'Type a username to find a player' : !all.length ? 'No player matches \u201c' + q + '\u201d' : all.length > LIMIT ? 'Showing the first ' + LIMIT + ' of ' + all.length + '. Type more to narrow it down' : all.length === 1 ? '1 player found' : all.length + ' players found';
        grid.innerHTML = list.map(function (p) {
          return '<a class="pl-c" href="/player?id=' + p.id + '"><div class="pl-n"><span>' + esc(p.n) + '</span>' + tick(p.v) + '</div>' +
            '<div class="pl-box" data-id="' + p.id + '">' + (faces[p.id] ? '<img alt="" src="' + esc(faces[p.id]) + '"' + IMG + '>' : NO_AVATAR) + '</div></a>';
        }).join('');
        var need = list.filter(function (p) { return !faces[p.id]; }).map(function (p) { return p.id; });
        if (need.length) get(API + '/v1/users/avatar-headshot?userIds=' + need.join(',') + '&size=150x150&format=Png&isCircular=false').then(function (j) {
          (j.data || []).forEach(function (a) {
            if (!a.imageUrl) return;
            faces[a.targetId] = a.imageUrl;
            var box = grid.querySelector('[data-id="' + Number(a.targetId) + '"]');
            if (box) box.innerHTML = '<img alt="" src="' + esc(a.imageUrl) + '"' + IMG + '>';
          });
        }).catch(function () {}); // the grey emblem stays
      }
      input.value = new URLSearchParams(location.search).get('q') || '';
      clear.hidden = !input.value;
      input.oninput = function () { clear.hidden = !input.value; clearTimeout(timer); timer = setTimeout(run, 200); };
      input.onkeydown = function (e) { if (e.key === 'Enter') run(); };
      clear.onclick = function () { input.value = ''; run(); input.focus(); };
      if (matchMedia('(hover: hover)').matches) input.focus(); // not on phones: the keyboard would cover the page

      main.querySelector('.pl-miss button').onclick = function () {
        var d = dialog('Add Player', '<form><p class="skid-muted" style="margin:0">New Roskid accounts show up in search after the daily update. To open one now, paste their Roskid profile link or user ID.</p>' +
          '<input name="who" aria-label="Username, profile link or user ID" placeholder="Username, profile link or user ID" autocomplete="off" autocapitalize="none" maxlength="200"><p class="err" role="alert"></p><button class="pl-btn">Open player</button></form>');
        var f = d.querySelector('form');
        f.onsubmit = function (e) {
          e.preventDefault();
          var v = f.who.value.trim(), known = (names || {})[v.toLowerCase()], id = known ? known.id : (v.match(/^\d+$/) || v.match(/\/users\/(\d+)/i) || []).slice(-1)[0];
          if (id) location.href = '/player?id=' + id;
          else d.querySelector('.err').textContent = 'That name is not in today\u2019s list. Try their profile link or user ID';
        };
      };
      Promise.all([get('/names.json'), skidData('players.json').catch(function () { return []; })]).then(function (r) {
        names = r[0];
        r[1].forEach(function (p) { if (p.avatar) faces[p.id] = p.avatar; });
        run();
      }).catch(function () { status.textContent = 'Couldn\u2019t load the player list. Refresh to try again'; });
    }

    // Same list the profiles use, so this page can't drift from what players actually earn.
    var BADGE_HELP = {
      Skidmons: ['Skidmons team', 'For the people who run Skidmons and set its item values. These are given, not earned.'],
      Verified: ['Verified', 'Get the blue check on your Roskid account. Roskid decides who gets one.'],
      Rank: ['Rank', 'Climb the leaderboard. Your rank comes from the total value of everything you own, so trade up or collect more valuable items.'],
      Top: ['Top players', 'Same climb as Rank, measured against everyone on the leaderboard.'],
      RAP: ['RAP', 'RAP is an item\u2019s recent average price. Yours adds up every collectible you own, copies included.'],
      Items: ['Collector', 'Own more collectibles. Every copy counts, even ones with no RAP.'],
      Rarest: ['Owner', 'Own the most valuable item on Skidmons. If another item overtakes it, the badge moves to that item\u2019s owners.']
    };
    function renderBadges() {
      loading('Skidmons Badges');
      skidData('items.json').catch(function () { return []; }).then(function (items) {
        var top = priced(items)[0], all = badges({ rarest: top && top.name, owner: true, team: true }), groups = {};
        all.forEach(function (b) { (groups[b.kind] = groups[b.kind] || []).push(b); });
        main.innerHTML = header('Skidmons Badges', all.length + ' badges. They show up on your profile on their own once you qualify, and your Roskid inventory has to be public.') +
          '<p style="margin:0 0 20px"><a class="pl-btn" href="/players">Find your profile</a></p>' +
          '<div class="bd-g">' + Object.keys(groups).map(function (k) {
            return '<section class="pl-p"><h2>' + BADGE_HELP[k][0] + '</h2><p class="skid-muted" style="margin:4px 0 8px">' + BADGE_HELP[k][1] + '</p><ul class="bd-l">' +
              groups[k].map(function (b) { return '<li>' + pill(b, true) + '<span>' + needHtml(b) + '</span></li>'; }).join('') + '</ul></section>';
          }).join('') + '</div>';
      });
    }
    function needHtml(b) { return esc(b.need).replace(/R\$ ([\d.,]+)/, '<span class="rbx">$1</span>'); }
    function pill(b, on) {
      if (b.icon) return '<img class="pl-bi' + (on ? '' : ' off') + '" src="/badge-icons/' + b.icon + '.svg" width="80" height="80" title="' + esc(b.need) + '" alt="' + esc(b.kind === 'Skidmons' ? b.label : b.kind === 'Verified' ? 'Verified' : b.kind + ' ' + b.label) + '">';
      return '<div class="pl-b' + (on ? '' : ' off') + '" title="' + esc(b.need) + '">' + // the rarest item has no drawn icon yet
         esc(b.label) + '<small>' + esc(b.kind) + '</small></div>';
    }

    // Every collectible a player owns, 100 per page.
    function allCollectibles(id, cursor, got) {
      return get(API + '/v1/users/' + id + '/assets/collectibles?sortOrder=Asc&limit=100&cursor=' + encodeURIComponent(cursor || '')).then(function (j) {
        got = (got || []).concat(j.data || []);
        return j.nextPageCursor && got.length < 5000 ? allCollectibles(id, j.nextPageCursor, got) : got;
      });
    }

    function renderPlayer(id) {
      if (!/^\d+$/.test(String(id || ''))) { renderLookup(); return; }
      loading('Player');
      var quiet = function (fallback) { return function () { return fallback; }; };
      Promise.all([
        allCollectibles(id).catch(function (e) { return e; }), get('/names.json').catch(quiet({})), skidData('players.json').catch(quiet([])), get('/history.json').catch(quiet({})),
        skidData('items.json').catch(quiet([])),
        get(API + '/v1/users/avatar-headshot?userIds=' + id + '&size=150x150&format=Png&isCircular=false').catch(quiet({})),
        skidTeam().catch(quiet([])) // Value Team badges, given in /panel
      ]).then(function (r) {
        var failed = r[0] instanceof Error, hidden = failed && !!(r[5].data || []).length; // a private inventory answers 403 without CORS headers, so it looks like an outage. The avatar loading proves Roskid is up
        var coll = failed ? [] : r[0], names = r[1], ranked = r[2];
        var who = Object.keys(names).map(function (k) { return names[k]; }).filter(function (p) { return String(p.id) === String(id); })[0];
        var baked = ranked.filter(function (p) { return String(p.id) === String(id); })[0] || {};
        if (!who && !coll.length) {
          main.innerHTML = header('Player not found', '') + '<div class="skid-box"><h2>No public data for user ' + esc(id) + '</h2><p class="skid-muted">New accounts appear after the daily update.</p><a class="pl-btn" href="/players">Back to Player Lookup</a></div>';
          return;
        }
        if (failed && !hidden) throw r[0];
        who = who || { n: baked.name || 'User ' + id };
        var name = who.n, rap = hidden ? baked.rap || 0 : totalRap(coll), value = hidden ? baked.value || rap : totalValue(coll), others = ranked.filter(function (p) { return String(p.id) !== String(id); });
        var rank = value > 0 ? others.filter(function (p) { return (p.value == null ? p.rap : p.value) > value; }).length + 1 : null;
        var verified = who.v || baked.verified;
        var rarest = priced(r[4])[0];
        var owns = !!rarest && coll.some(function (c) { return String(c.assetId) === String(rarest.id); });
        var face = baked.avatar || (((r[5].data || [])[0]) || {}).imageUrl;
        var seen = who.seen ? new Date(who.seen + 'T00:00:00Z') : null;
        var utcDay = function (d) { return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
        var all = badges({ rank: rank, total: others.length + 1, rap: rap, count: coll.length, verified: verified, owner: Number(id) === OWNER_ID, team: r[6].indexOf(Number(id)) >= 0, rarest: rarest && rarest.name, ownsRarest: owns });
        var rows = (r[3][id] || []).slice();

        // group copies: one card per item, with its serials
        var byAsset = {}, items = [];
        coll.forEach(function (c) {
          var g = byAsset[c.assetId];
          if (!g) { g = byAsset[c.assetId] = { id: c.assetId, name: c.name, rap: c.recentAveragePrice, value: valueOf(c.assetId, c.recentAveragePrice), n: 0, serials: [] }; items.push(g); }
          g.n++;
          if (c.serialNumber) g.serials.push(c.serialNumber);
        });
        items.sort(function (a, b) { return b.value - a.value; });

        function tile(label, value, small) { return '<div><dt>' + label + '</dt><dd' + (small ? ' class="small"' : '') + '>' + value + '</dd></div>'; }
        var worth = function (n) { return hidden && !n ? 'Private' : rbx(n); };
        document.title = name + ' | Skidmons';
        main.innerHTML =
          '<div class="pl-top"><div><h1>' + esc(name) + tick(verified) + '</h1><p class="sub">Skidmons Player Profile' + (who.u && who.u !== name ? ' \u00b7 @' + esc(who.u) : '') + '</p></div>' +
          '<div class="pl-acts"><a class="pl-btn" href="/trades">Trade Ads</a><button class="pl-btn" data-open="history">History</button></div></div>' +
          '<div class="pl-cols"><section class="pl-p" aria-label="Player card"><div class="pl-box">' + (face ? '<img alt="' + esc(name) + '\u2019s avatar" src="' + esc(face) + '"' + IMG + '>' : NO_AVATAR) + '</div><dl class="pl-t">' +
          tile('Value', worth(value)) + tile('Rank', rank ? '#' + rank : 'Unranked') + tile('RAP', worth(rap)) +
          tile('Status', !seen ? 'Unknown' : Date.now() - seen < 3 * 864e5 ? 'Active' : 'Away') +
          tile('Collectibles', hidden ? 'Private' : fmt(coll.length)) + tile('Previous Names', who.prev ? esc(who.prev.join(', ')) : 'None', true) + '</dl></section>' +
          '<section class="pl-p" aria-label="History graph" id="pl-graph"></section></div>' +
          '<section class="pl-p pl-bar" aria-label="Activity"><dl><div><dt>Last Seen Online</dt><dd>' + (seen ? utcDay(seen) : '-') + '</dd></div><div><dt>Location/Server</dt><dd>-</dd></div><div><dt>Trade Ads Created</dt><dd>-</dd></div></dl>' +
          '<div class="pl-acts"><a class="pl-btn" href="' + API + '/users/' + id + '/profile" target="_blank" rel="noopener">View on Roskid</a></div></section>' +
          (owns ? '<section class="pl-p pl-own"><img alt="" src="' + thumb(rarest.id) + '"' + IMG + '><div><h2>' + esc(rarest.name) + ' Owner</h2><p>This player currently owns the ' + esc(rarest.name) + '! Look for the ' + esc(rarest.name) + ' icon in their collectibles below.</p></div></section>' : '') +
          '<section class="pl-p"><div class="pl-gh"><h2>Badges</h2><button class="pl-btn" data-open="badges">Badges</button></div><div class="pl-bs">' + (all.filter(function (b) { return b.on; }).map(function (b) { return pill(b, true); }).join('') || '<p class="skid-muted" style="margin:0">No badges yet</p>') + '</div></section>' +
          '<h2 style="font-size:18px;color:#fff;margin:24px 0 12px">Collectibles' + (hidden ? '' : ', ' + fmt(coll.length)) + '</h2>' +
          (items.length ? '<div class="skid-g">' + items.map(function (i) {
            var serials = i.serials.sort(function (a, b) { return a - b; }), more = serials.length > 3 ? ' and ' + (serials.length - 3) + ' more' : '';
            return '<a class="skid-c pl-i' + tagClass(i.id) + '" href="/item?id=' + i.id + '">' + cardTags(i.id) + '<img class="thumb" loading="lazy" alt="" src="' + thumb(i.id) + '"' + IMG + '><div class="b"><div class="n" title="' + esc(i.name) + '">' + esc(i.name || i.id) + '</div>' +
              '<div class="v">Value ' + rbx(i.value) + '</div><div class="p">RAP ' + rbx(i.rap) + '</div><small>' + (i.n === 1 ? '1 copy' : i.n + ' copies') + (serials.length ? ', #' + serials.slice(0, 3).join(', #') + more : '') + '</small></div></a>';
          }).join('') + '</div>' : '<p class="skid-muted">' + (hidden ? 'This player keeps their inventory private on Roskid' : 'No collectibles yet') + '</p>') +
          '<p class="sub" style="margin-top:20px">Value is set by Skidmons. Items without a set value count at their RAP. Last seen, names and the graph update once a day.</p>';

        main.querySelector('[data-open=badges]').onclick = function () {
          var list = function (on) { return all.filter(function (b) { return b.on === on; }); };
          var part = function (title, l) { return '<h3>' + title + ', ' + l.length + '</h3><ul>' + l.map(function (b) { return '<li>' + pill(b, b.on) + '<span>' + needHtml(b) + '</span></li>'; }).join('') + '</ul>'; };
          dialog('Badges', part('Earned', list(true)) + part('Locked', list(false)));
        };
        main.querySelector('[data-open=history]').onclick = function () {
          dialog(name + '\u2019s history', rows.length ? '<table class="skid-t"><thead><tr><th>Day</th><th class="num">Value</th><th class="num">RAP</th><th class="num">Items</th></tr></thead><tbody>' + rows.slice().reverse().map(function (h) {
            return '<tr><td>' + utcDay(new Date(h[0] + 'T00:00:00Z')) + '</td><td class="num">' + rbx(h[3] == null ? h[1] : h[3]) + '</td><td class="num">' + rbx(h[1]) + '</td><td class="num">' + fmt(h[2]) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="skid-muted">No history yet</p>');
        };
        drawHistory(document.getElementById('pl-graph'), rows, { value: value, rap: rap, collectibles: hidden ? null : coll.length }, hidden);
      }).catch(function () {
        main.innerHTML = header('Couldn\u2019t load this player', '') + '<div class="skid-box"><p class="skid-muted">Roskid did not answer. Refresh to try again.</p></div>';
      });
    }

    // Daily snapshots plus the live numbers as the last point. The chart itself is shared with the game.
    function drawHistory(box, rows, live, hidden) {
      function empty(text) { box.innerHTML = '<div class="pl-empty">' + text + '</div>'; }
      if (!rows.length) { empty(hidden ? 'No history. This player\u2019s inventory is private' : 'No history yet. It starts once this player owns a collectible with RAP'); return; }
      import('/game/public/chart.js').then(function (m) {
        var now = Date.now();
        var points = rows.map(function (h) { return { t: Math.min(new Date(h[0] + 'T00:00:00').getTime(), now - 1), value: h[3] == null ? h[1] : h[3], rap: h[1], collectibles: h[2] }; });
        points.push({ t: now, value: live.value, rap: live.rap, collectibles: live.collectibles });
        var chart = m.historyChart(points, { left: 'R$', right: 'Items', icon: ROBUX, overlap: points.some(function (p) { return p.value === p.rap; }) });
        var DAYS = { '1w': 7, '1m': 30, '3m': 91, All: 0 }, d = function (t) { return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
        box.innerHTML = '<div class="pl-gh"><div class="pl-ranges" role="group" aria-label="Range">' + Object.keys(DAYS).map(function (k) { return '<button data-r="' + k + '">' + k + '</button>'; }).join('') + '</div><span class="pl-when"></span></div>';
        box.append(chart.plot, chart.legend);
        function pick(k) {
          var from = DAYS[k] ? now - DAYS[k] * 864e5 : points[0].t;
          box.querySelectorAll('[data-r]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.r === k); });
          box.querySelector('.pl-when').textContent = d(from) + ' \u2013 ' + d(now);
          chart.setRange(from, now);
        }
        box.querySelectorAll('[data-r]').forEach(function (b) { b.onclick = function () { pick(b.dataset.r); }; });
        pick('All');
      }).catch(function () { empty('The graph couldn\u2019t load. Refresh to try again'); });
    }

    // Every limited sale on Roskid, newest first. Roskid allows 60 requests a minute per visitor and does not say who traded.
    function renderMarket() {
      var only = (location.search.match(/[?&]item=(\d+)/) || [])[1]; // from an item page's Sales button
      var FEED = API + '/apisite/roskid/v1/market-activity?limit=50' + (only ? '&assetId=' + only : '');
      main.innerHTML = (only ? header('Sales of one item', 'Newest first. New sales show up within a minute.') + '<p class="sub"><a href="/item?id=' + only + '">Back to the item</a> \u00b7 <a href="/marketactivity">All sales</a></p>' : header('Market Activity', 'Every limited sold on Roskid, newest first. New sales show up within a minute.')) +
        '<table class="skid-t mk-t"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">RAP now</th><th class="num">Sold</th></tr></thead><tbody></tbody></table>' +
        '<p class="mk-s" role="status">Loading sales</p><button class="pl-btn" hidden>Show older sales</button>';
      var body = main.querySelector('tbody'), status = main.querySelector('.mk-s'), more = main.querySelector('.pl-btn'), sales = {}, cursor = null;
      function draw() {
        var list = Object.keys(sales).map(function (id) { return sales[id]; }).sort(function (a, b) { return b.id - a.id; });
        body.innerHTML = list.map(function (d) {
          var g = tradeGain(d.recentAveragePrice, d.price), when = new Date(d.soldAt);
          return '<tr><td><a class="lnk" href="/item?id=' + Number(d.assetId) + '"><img class="img" loading="lazy" alt="" src="' + thumb(Number(d.assetId)) + '"' + IMG + '>' + esc(d.name || 'Item ' + d.assetId) + '</a> ' + tagHtml(d.assetId) + '</td>' +
            '<td class="num"><b>' + rbx(d.price) + '</b>' + (g.pct ? '<small class="' + (g.by > 0 ? 'up' : 'down') + '">' + g.pct + '% ' + (g.by > 0 ? 'over' : 'under') + ' RAP</small>' : '') + '</td>' +
            '<td class="num">' + rbx(d.recentAveragePrice) + '</td><td class="num"><time datetime="' + esc(d.soldAt) + '" title="' + esc(when.toLocaleString()) + '">' + ago(when, Date.now()) + '</time></td></tr>';
        }).join('');
        status.textContent = list.length ? '' : 'No sales yet';
        if (only && list.length) main.querySelector('h1').textContent = 'Sales of ' + list[0].name;
        more.hidden = !cursor;
      }
      function load(from) {
        return get(FEED + (from ? '&cursor=' + from : '')).then(function (r) {
          if (from || !Object.keys(sales).length) cursor = r.nextPageCursor; // a refresh only adds new sales, it does not lose your place
          (r.data || []).forEach(function (d) { sales[d.id] = d; });
          draw();
        });
      }
      function failed() { status.textContent = 'Roskid did not answer. Trying again within a minute'; }
      more.onclick = function () { more.disabled = true; load(cursor).catch(function () { status.textContent = 'Could not load older sales. Try again in a minute'; }).then(function () { more.disabled = false; }); };
      load().catch(failed);
      // shortcut: over 50 sales in one minute would leave a gap until the page is reopened, page through them if Roskid gets that busy
      setInterval(function () { if (!document.hidden) load().catch(function () { if (!body.children.length) failed(); }); }, 60000);
    }

    function renderTradeCalc() {
      main.innerHTML = header('Trade Calculator', 'Click an empty slot, then click an item to put it there. Click an item in a slot to take it out.') +
        '<div class="tc-box"><div class="tc-wrap">' + [['L', 'Offer', 'What you give'], ['R', 'Request', 'What you get']].map(function (s) {
          return '<section class="tc-side" data-s="' + s[0] + '" aria-label="' + s[1] + '"><h2>' + s[1] + ' <small>' + s[2] + '</small></h2><div class="tc-slots"></div>' +
            '<label class="tc-rs"><span class="rbx"></span><input inputmode="numeric" maxlength="15" autocomplete="off" placeholder="0" aria-label="Robux in ' + s[1] + '"></label>' +
            '<dl><dt>Value</dt><dd class="v"></dd><dt>RAP</dt><dd class="r"></dd></dl></section>';
        }).join('') + '</div><p class="tc-diff" role="status"></p></div>' +
        '<div class="tc-box" id="tc-pick"><div class="tc-bar"><div class="tc-q"><input id="tc-q" type="text" aria-label="Search items" autocomplete="off" spellcheck="false" placeholder="Search items"><button aria-label="Clear search" hidden>\u00d7</button></div>' +
        '<label class="tc-max">Slots per side <select>' + Array.from({ length: TC_MAX }, function (_, i) { return '<option>' + (i + 1) + '</option>'; }).join('') + '</select></label></div>' +
        '<p class="tc-say" role="status">Loading items</p><div class="tc-items"></div></div>';
      var pick = document.getElementById('tc-pick'), q = document.getElementById('tc-q'), clear = pick.querySelector('button'), max = pick.querySelector('select'), grid = pick.querySelector('.tc-items'), status = pick.querySelector('.tc-say');
      var NAME = { L: 'Offer', R: 'Request' }, box = {}, slots = { L: [], R: [] }, active = { s: 'L', i: 0 }, all = [];
      main.querySelectorAll('.tc-side').forEach(function (el) { box[el.dataset.s] = el; });
      var saved = 0; try { saved = +localStorage.getItem('skidSlots'); } catch (e) { /* storage is blocked, so use the default */ }
      max.value = saved >= 1 && saved <= TC_MAX && saved % 1 === 0 ? saved : 5;

      function say(text) { status.textContent = text; }
      function filled(s) { return slots[s].filter(Boolean); }
      function nameOf(d) { return String(d.name || 'Item ' + d.id); }
      function robux(s) { return Number(box[s].querySelector('.tc-rs input').value.replace(/\D/g, '')) || 0; }
      function sum(s, key) { return filled(s).reduce(function (a, d) { return a + (Number(d[key]) || 0); }, robux(s)); }
      // the next empty slot after i on that side, going round, or null when it is full
      function nextFree(s, i) { for (var k = 0; k < slots[s].length; k++) { var at = (i + k) % slots[s].length; if (!slots[s][at]) return { s: s, i: at }; } return null; }
      function resize() { ['L', 'R'].forEach(function (s) { var kept = filled(s); slots[s] = Array.from({ length: +max.value }, function (_, i) { return kept[i] || null; }); }); active = nextFree(active ? active.s : 'L', 0); }
      function totals() {
        ['L', 'R'].forEach(function (s) { box[s].querySelector('.v').innerHTML = rbx(sum(s, 'value')); box[s].querySelector('.r').innerHTML = rbx(sum(s, 'rap')); });
        var any = sum('L', 'value') || sum('R', 'value') || filled('L').length || filled('R').length;
        main.querySelector('.tc-diff').innerHTML = !any ? 'Add items or Robux to see what you gain or lose' : ['value', 'rap'].map(function (key) {
          var d = tradeGain(sum('L', key), sum('R', key)), label = key === 'rap' ? 'RAP' : 'Value';
          return '<span class="' + (d.by > 0 ? 'up' : d.by < 0 ? 'down' : '') + '">' + label + ': ' + (d.by ? 'you ' + (d.by > 0 ? 'gain ' : 'lose ') + rbx(Math.abs(d.by)) + (d.pct == null ? '' : ' (' + d.pct + '%)') : 'even') + '</span>';
        }).join('');
      }
      function draw() {
        ['L', 'R'].forEach(function (s) {
          box[s].querySelector('.tc-slots').innerHTML = slots[s].map(function (d, i) {
            if (d) return '<button data-i="' + i + '" class="on" title="' + esc(nameOf(d)) + '" aria-label="Remove ' + esc(nameOf(d)) + ' from ' + NAME[s] + '"><img alt="" src="' + thumb(d.id) + '"' + IMG + '><b>' + rbx(d.value) + '</b><i aria-hidden="true">\u00d7</i></button>';
            var here = !!active && active.s === s && active.i === i;
            return '<button data-i="' + i + '" aria-pressed="' + here + '" aria-label="' + NAME[s] + ' slot ' + (i + 1) + ', empty">' + (here ? '<svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>' : '') + '</button>';
          }).join('');
        });
        var most = Math.max(filled('L').length, filled('R').length);
        [].forEach.call(max.options, function (o) { o.disabled = +o.value < most; }); // so a smaller setting never throws items away
        totals();
      }
      // shortcut: every match is drawn at once, add pages if Roskid ever passes a few hundred limiteds
      function drawItems() {
        var text = q.value.trim().toLowerCase(), shown = all.filter(function (d) { return nameOf(d).toLowerCase().indexOf(text) >= 0; });
        clear.hidden = !q.value;
        grid.innerHTML = shown.map(function (d) {
          return '<button class="tc-i" data-id="' + d.id + '"><strong>' + esc(nameOf(d)) + '</strong><span class="pic"><img alt="" loading="lazy" src="' + thumb(d.id) + '"' + IMG + '>' + cardTags(d.id) + '</span>' +
            '<span class="n">RAP <b>' + rbx(d.rap) + '</b></span><span class="n v">Value <b>' + rbx(d.value) + '</b></span></button>';
        }).join('');
        say(shown.length ? shown.length + (shown.length === 1 ? ' item' : ' items') : 'No item matches that search');
      }

      main.querySelector('.tc-wrap').addEventListener('click', function (e) {
        var b = e.target.closest('.tc-slots button'); if (!b) return;
        var s = b.closest('.tc-side').dataset.s, i = +b.dataset.i, gone = slots[s][i];
        slots[s][i] = null; active = { s: s, i: i };
        draw();
        box[s].querySelectorAll('.tc-slots button')[i].focus({ preventScroll: true });
        if (gone) say('Removed ' + nameOf(gone) + ' from ' + NAME[s]);
        else if (pick.getBoundingClientRect().top > innerHeight * .75) pick.scrollIntoView(); // on a phone the items start below the screen
      });
      main.querySelectorAll('.tc-rs input').forEach(function (el) {
        el.addEventListener('input', totals);
        el.addEventListener('change', function () { var n = robux(el.closest('.tc-side').dataset.s); el.value = n ? fmt(n) : ''; });
      });
      grid.addEventListener('click', function (e) {
        var b = e.target.closest('.tc-i'), d = b && all.filter(function (x) { return String(x.id) === b.dataset.id; })[0]; if (!d) return;
        if (!active) { say('That side is full. Click an empty slot on the other side, or pick more slots'); return; }
        var s = active.s;
        slots[s][active.i] = d; active = nextFree(s, active.i);
        draw();
        say('Added ' + nameOf(d) + ' to ' + NAME[s] + ', ' + filled(s).length + ' of ' + slots[s].length);
      });
      max.addEventListener('change', function () { try { localStorage.setItem('skidSlots', max.value); } catch (e) { /* not remembered, still works */ } resize(); draw(); });
      q.addEventListener('input', drawItems);
      clear.addEventListener('click', function () { q.value = ''; drawItems(); q.focus(); });
      resize(); draw();
      withItems(function (items) { // runs again when the live items arrive
        all = items; // priced() already puts the most valuable first
        var now = {}; all.forEach(function (d) { now[d.id] = d; });
        ['L', 'R'].forEach(function (s) { slots[s] = slots[s].map(function (d) { return d && (now[d.id] || d); }); });
        draw(); drawItems();
      });
    }

    var ROBUX = 'M345 47Q430-3 515 47L710 165C760 196 787 248 787 300V559C787 611 760 663 710 694L515 812Q430 862 345 812L150 694C100 663 73 611 73 559V300C73 248 100 196 150 165ZM385 105L190 223C157 243 142 272 142 310V549C142 587 157 616 190 636L385 754Q430 782 475 754L670 636C703 616 718 587 718 549V310C718 272 703 243 670 223L475 105Q430 77 385 105ZM390 200Q430 178 470 200L592 274C625 294 644 325 644 365V495C644 535 625 566 592 586L470 660Q430 682 390 660L268 586C235 566 216 535 216 495V365C216 325 235 294 268 274ZM357 357V503H503V357Z'; // robux.svg, for the charts
    var ICONS = { // 24px line icons
      box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', tag: 'M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01', copies: 'M9 9h11v11H9zM5 15H4V4h11v1',
      star: 'M12 3l2.7 5.7 6.3.8-4.6 4.3 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z', bars: 'M5 20v-6M12 20V9M19 20V4', line: 'M3 17l6-6 4 4 8-9M15 6h6v6', hoard: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
      pulse: 'M22 12h-4l-3 8L9 4l-3 8H2', gem: 'M7 4h10l4 5-9 11L3 9zM3 9h18', person: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
      hash: 'M4 9h16M4 15h16M10 3L8 21M16 3l-2 18', down: 'M12 4v11M7 11l5 5 5-5M5 20h14'
    };
    function icon(name) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + ICONS[name] + '"/></svg>'; }
    // Every page of a Roskid list, up to 1,000 rows
    function allPages(path, cursor, got) {
      return get(API + path + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')).then(function (j) {
        got = (got || []).concat(j.data || []);
        return j.nextPageCursor && got.length < 1000 ? allPages(path, j.nextPageCursor, got) : got;
      });
    }
    // A row of tabs above box. names: { key: label }, show(key) fills the box
    function tabs(label, names, box, show) {
      var bar = document.createElement('div');
      bar.className = 'it-tabs';
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', label);
      bar.innerHTML = Object.keys(names).map(function (k) { return '<button data-k="' + k + '">' + names[k] + '</button>'; }).join('');
      function pick(k) { bar.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.k === k); }); show(k); }
      bar.onclick = function (e) { if (e.target.dataset.k) pick(e.target.dataset.k); };
      box.before(bar);
      pick(Object.keys(names)[0]);
      return pick;
    }

    function renderItemDetail(id) {
      if (!/^\d+$/.test(String(id || ''))) { notFound(); return; }
      loading('Item ' + id);
      var asset = API + '/apisite/economy/v1/assets/' + id, orNull = function () { return null; };
      Promise.all([
        skidData('items.json').catch(orNull), get(asset + '/resale-data').catch(orNull), allPages('/apisite/economy/v1/assets/' + id + '/resellers?limit=100').catch(orNull),
        allPages('/apisite/inventory/v2/assets/' + id + '/owners?limit=100').catch(orNull), allPages('/apisite/roskid/v1/market-activity?limit=100&assetId=' + id).catch(orNull),
        get(skidValues.LIVE + 'owners.json').catch(orNull), get(skidValues.LIVE + 'days/' + Number(id) + '.json').catch(orNull)
      ]).then(function (r) {
        var item = (r[0] || []).filter(function (x) { return String(x.id) === String(id); })[0], rd = r[1] || {}, rows = r[3], people = r[5] || {}, days = r[6] || [];
        if (!item && !r[1] && !rows) { main.innerHTML = header('Couldn\u2019t load this item', '') + '<div class="skid-box"><p class="skid-muted">Roskid did not answer, or this is not a limited. Refresh to try again.</p></div>'; return; }
        if (!item && rows && !rows.length) { main.innerHTML = header('Item not found', '') + '<div class="skid-box"><p class="skid-muted">There is no Roskid limited with the number ' + id + '.</p><a class="pl-btn" href="/catalog">Back to the catalog</a></div>'; return; }
        var now = Date.now(), name = (item && item.name) || ((r[4] || [])[0] || {}).name || 'Item ' + id;
        var rap = Math.round(rd.recentAveragePrice != null ? rd.recentAveragePrice : item ? item.rap : 0) || 0, value = valueOf(id, rap);
        var prices = r[2] && r[2].map(function (x) { return x.price; }).filter(function (p) { return p > 0; }), best = prices && prices.length ? Math.min.apply(null, prices) : null;
        var sales = (r[4] || []).map(function (s) { return { t: new Date(s.soldAt).getTime(), price: s.price }; }).sort(function (a, b) { return a.t - b.t; }), last = sales[sales.length - 1];
        var isPremium = function (who) { return !!(people[who] && people[who].premium); };
        var c = rows && skidCopies(rows, isPremium), premiumKnown = Object.keys(people).some(function (k) { return people[k].premium != null; });
        if (c && !premiumKnown) c.premium = c.premiumOwners = null; // the server has not answered
        var hoardPct = c && c.available ? c.hoarded / c.available * 100 : 0;
        var made = (rows || []).map(function (x) { return new Date(x.created).getTime(); }).sort(function (a, b) { return a - b; });
        var month = sales.filter(function (s) { return s.t > now - 30 * 864e5; }).length, age = made.length ? Math.min(30, Math.max(1, (now - made[0]) / 864e5)) : 30;
        var unique = sales.length ? r[4][0].isLimitedUnique : (rows || []).some(function (x) { return x.serialNumber != null; });

        // chart lines: [[time, number]]. Days are kept by the Skidmons server and end in the live number
        function kept(key, live) {
          var out = days.map(function (d) { return [Math.min(new Date(d.day + 'T00:00:00').getTime(), now - 1), d[key]]; }).filter(function (p) { return p[1] != null; });
          return live == null ? out : out.concat([[now, live]]);
        }
        var raps = rapHistory(sales, rap);
        raps = raps.length ? raps.concat([[now, rap]]) : kept('rap', rap);
        var values = value === rap && days.every(function (d) { return d.value === d.rap; }) ? raps : kept('value', value); // without a set value it has always been the RAP
        var perDay = dailySales(sales), trend = trendOf(rap ? raps : [], now), demand = !c || !r[4] ? null : sales.length ? demandOf(month, c.available) : 'None';
        var when = function (t) { return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
        var pct = function (n) { return n.toFixed(1) + '%'; }, known = function (n) { return n == null ? '\u2014' : typeof n === 'number' ? fmt(n) : n; };
        function robux(n) { return typeof n === 'number' ? { robux: n } : n; } // fact() draws these with the icon
        var gain = best && value ? tradeGain(value, best) : null;
        function fact(ic, label, v, why) { return '<div' + (why ? ' title="' + why + '"' : '') + '>' + (ic ? icon(ic) : '') + '<div><dt>' + label + '</dt><dd>' + (v && v.robux != null ? rbx(v.robux) : esc(known(v))) + '</dd></div></div>'; }
        function stat(label, v, why) { return '<div' + (why ? ' title="' + why + '"' : '') + '><dt>' + label + '</dt><dd>' + esc(known(v)) + '</dd></div>'; }
        var short = acronym(name), tags = tagList(id);

        document.title = name + ' | Skidmons';
        main.innerHTML =
          '<div class="pl-top it-top"><div><h1>' + esc(name) + (short ? ' <span class="it-ac">(' + short + ')</span>' : '') +
          tags.map(function (t) { return t === 'rare' ? '<span class="it-rare"><span class="sk-tag rare"></span>Rare</span>' : '<span class="sk-tag projected" title="The price looks pushed up. Check it before you trade">PROJECTED</span>'; }).join('') + '</h1><p class="sub">Roskid Limited</p></div>' +
          '<div class="pl-acts"><a class="pl-btn" href="/trades">Trade Ads</a><a class="pl-btn" href="/marketactivity?item=' + id + '">Sales</a><button class="pl-btn" data-go="value">Value Changes</button><a class="pl-btn" href="' + API + '/catalog/' + id + '/' + slug(name) + '" target="_blank" rel="noopener">View on Roskid</a></div></div>' +
          '<section class="it-box it-main" aria-label="Item details"><div class="it-pic"><img alt="" src="' + thumb(id).replace(/=150/g, '=420') + '"' + IMG + '><span class="it-lim">LIMITED' + (unique ? '<b>U</b>' : '') + '</span></div><div><dl class="it-facts"></dl></div></section>' +
          '<dl class="it-4">' + fact('tag', 'Best Price', r[2] ? robux(best) || 'Not for sale' : null) + fact('line', 'RAP', robux(rap)) + fact('gem', 'Value', robux(value)) + fact('person', 'Demand', demand, 'Copies sold in the last 30 days against copies available') + '</dl>' +
          '<h2 class="it-h" id="charts">Charts</h2><section class="it-box" aria-label="Charts"><div class="it-chart"></div></section>' +
          '<h2 class="it-h">Ownership</h2><dl class="it-8">' + stat('Total Copies', c && c.copies) + stat('Available Copies', c && c.available, 'Copies with an owner Roskid shows') + stat('Premium Copies', c && c.premium, 'Copies owned by players with a Roskid membership') +
          stat('Hidden Copies', c && c.copies - c.available, 'Roskid does not say who owns these') + stat('Owners', c && c.owners) + stat('Premium Owners', c && c.premiumOwners) + stat('Hoarded Copies', c && c.hoarded, 'Copies held by players who own 2 or more') + stat('Percent Hoarded', c && pct(hoardPct)) + '</dl>' +
          '<h2 class="it-h">Owner Lists</h2><section class="it-box it-list" aria-label="Owner lists"><div></div></section>' +
          '<p class="sub">Demand, Trend and Avg Daily Sales come from the last 30 days of Roskid sales. Trade opens the owner\u2019s Roskid profile.</p>';

        var FACTS = {
          overview: fact('box', 'Type', item && item.type ? item.type.replace(/([a-z])([A-Z])/g, '$1 $2') : null) + fact('tag', 'Acronym', short || 'None') +
            fact('copies', 'Available Copies', c && c.available) + fact('line', 'RAP After Sale', best ? robux(Math.round(rapAfter(rap, best))) : null, 'RAP if someone buys it at the best price') +
            fact('star', 'Premium Copies', c && c.premium) + fact('hoard', 'Hoarded', c && pct(hoardPct)) +
            fact('bars', 'Avg Daily Sales', r[4] && (month / age).toFixed(2)) + fact('pulse', 'Trend', r[4] && trend, 'RAP now against 30 days ago'),
          valuation: fact('gem', 'Value', robux(value)) + fact('line', 'RAP', robux(rap)) + fact('tag', 'Best Price', r[2] ? robux(best) || 'Not for sale' : null) + fact('bars', 'Best Price vs Value', gain ? (gain.by ? gain.pct + '% ' + (gain.by > 0 ? 'over' : 'under') : 'Same') : null) +
            fact('person', 'Value Set By', VALUES[id] == null ? 'RAP' : 'Value Team') + fact('copies', 'Sellers', prices && prices.length) + fact('pulse', 'Demand', demand) + fact('tag', 'Tags', tags.map(function (t) { return t.charAt(0).toUpperCase() + t.slice(1); }).join(', ') || 'None'),
          info: fact('hash', 'Item ID', String(id)) + fact('box', 'Limited Type', unique ? 'Limited U' : 'Limited') + fact('copies', 'Sold by Roskid', rd.sales) + fact('hoard', 'Left in Stock', rd.numberRemaining) +
            fact('bars', 'Resales', r[4] && sales.length) + fact('tag', 'Last Sale Price', last && robux(last.price)) + fact('clock', 'Last Sale', r[4] && (last ? ago(last.t, now) : 'None')) + fact('clock', 'First Copy', made.length ? when(made[0]) : null)
        };
        var facts = main.querySelector('.it-facts');
        tabs('Item details', { overview: 'Overview', valuation: 'Valuation', info: 'More Info' }, facts, function (k) { facts.innerHTML = FACTS[k]; });

        var chart = main.querySelector('.it-chart'), RED = '#e05658', GREEN = '#45c463', BLUE = '#5dadec', GOLD = '#f0b429', GREY = '#9aa3b2', PURPLE = '#b48ee6';
        var CHARTS = {
          history: [{ label: 'Avg Daily Sales Price', color: BLUE, pane: 'R$', slope: true, daily: true, points: perDay }, { label: 'Sales Volume', color: RED, pane: 'Count', bar: true, daily: true, points: perDay.map(function (d) { return [d[0], d[2]]; }) },
            { label: 'RAP', color: GREEN, pane: 'R$', points: rap ? raps : [] }, { label: 'Best Price', color: GOLD, pane: 'R$', off: true, points: kept('best', best) }, { label: 'Sellers', color: PURPLE, pane: 'Count', off: true, points: kept('sellers', prices && prices.length) }],
          value: [{ label: 'RAP', color: GREEN, pane: 'R$', points: raps }, { label: 'Value', color: RED, pane: 'R$', dash: values === raps, points: values }],
          copies: [{ label: 'Total Copies', color: GREY, pane: 'Copies', points: made.map(function (t, i) { return [t, i + 1]; }).concat(made.length ? [[now, made.length]] : []) }, { label: 'Available Copies', color: GREEN, pane: 'Copies', points: kept('available', c && c.available) }, { label: 'Premium Copies', color: GOLD, pane: 'Copies', points: kept('premium', c && c.premium) }],
          owners: [{ label: 'Owners', color: RED, pane: 'Owners', points: kept('owners', c && c.owners) }, { label: 'Premium Owners', color: GOLD, pane: 'Owners', points: kept('premium_owners', c && c.premiumOwners) }],
          hoarding: [{ label: 'Hoarded Copies', color: RED, pane: 'Copies', points: kept('hoarded', c && c.hoarded) }, { label: 'Available Copies', color: GREEN, pane: 'Copies', points: kept('available', c && c.available) }]
        };
        var since = days.length ? when(new Date(days[0].day + 'T00:00:00').getTime()) : 'today', NOTES = { history: 'Best Price and Sellers are recorded', copies: 'Available and Premium are recorded', owners: 'Recorded', hoarding: 'Recorded' };
        var openChart = tabs('Charts', { history: 'History', value: 'Value', copies: 'Copies', owners: 'Ownership', hoarding: 'Hoarding' }, chart, function (k) {
          timeChart(chart, slug(name) + '-' + k, CHARTS[k], NOTES[k] ? NOTES[k] + ' since ' + since : '');
        });
        main.querySelector('[data-go]').onclick = function () { openChart('value'); document.getElementById('charts').scrollIntoView({ behavior: 'smooth' }); };
        ownerLists(main.querySelector('.it-list > div'), rows, people, isPremium, premiumKnown);
      }).catch(function (e) { console.error(e); main.innerHTML = header('Couldn\u2019t load this item', '') + '<div class="skid-box"><p class="skid-muted">Something went wrong. Refresh to try again.</p></div>'; });
    }

    // Lines and bars over time, with ranges, dates and a slider. Numbers hold until the next one, unless a series has slope.
    // series: [{ label, color, pane: axis title, points: [[time, number]] oldest first, bar, slope, dash, daily: one number a day, off: hidden at first }]
    function timeChart(box, file, series, note) {
      series = series.filter(function (s) { return s.points.length; });
      if (!series.length) { box.innerHTML = '<div class="pl-empty">No history yet</div>'; return; }
      import('/game/public/chart.js').then(function (m) {
        var DAY = 864e5, now = Date.now(), DAYS = { '1d': 1, '3d': 3, '1w': 7, '1m': 30, '3m': 91, '6m': 182, '1y': 365, All: 0 }, H = 300, NAV = 44;
        var first = Math.min(now - DAY, Math.min.apply(null, series.map(function (s) { return s.points[0][0]; }))), from = first, to = now, hover = null;
        var short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }), iso = function (t) { return new Date(t).toLocaleDateString('en-CA'); };
        series.forEach(function (s) { s.on = !s.off; });
        if (!series.some(function (s) { return s.on; })) series[0].on = true;
        box.innerHTML = '<div class="it-tools"><div class="pl-ranges" role="group" aria-label="Range">' + Object.keys(DAYS).map(function (k) { return '<button data-r="' + k + '">' + k + '</button>'; }).join('') + '</div>' +
          '<div class="it-dates"><input type="date" aria-label="From"><span aria-hidden="true">to</span><input type="date" aria-label="To"><button aria-label="Download this chart as a spreadsheet" title="Download as a spreadsheet"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + ICONS.down + '"/></svg></button></div></div>' +
          '<div class="it-plot"><svg height="' + H + '" role="img" aria-label="' + esc(series.map(function (s) { return s.label; }).join(', ')) + ' over time"></svg><div class="tip" hidden></div></div><svg class="it-nav" aria-hidden="true"></svg>' +
          '<div class="legend">' + series.map(function (s, i) { return '<button data-s="' + i + '" style="--c:' + s.color + '" aria-pressed="' + s.on + '">' + s.label + '</button>'; }).join('') + '</div>' + (note ? '<p>' + note + '</p>' : '');
        var plot = box.querySelector('.it-plot'), svg = plot.querySelector('svg'), tip = plot.querySelector('.tip'), nav = box.querySelector('.it-nav'), dates = box.querySelectorAll('.it-dates input'), L = 48, R = 8;
        function width() { return plot.clientWidth; }
        function f(n) { return n.toFixed(1); }
        // the points to draw between from and to, with the neighbours just outside
        function near(s, a, b) {
          var p = s.points, i = 0, j = p.length;
          while (i < p.length - 1 && p[i + 1][0] <= a) i++;
          while (j > i + 1 && p[j - 1][0] > b) j--;
          return p.slice(i, s.slope ? j + 1 : j).filter(function (q) { return s.slope || s.bar || q[0] <= b; });
        }
        function path(s, pts, x, y, end) {
          return pts.map(function (p, i) { return !i ? 'M' + f(x(p[0])) + ' ' + f(y(p[1])) : (s.slope ? 'L' + f(x(p[0])) + ' ' : 'H' + f(x(p[0])) + 'V') + f(y(p[1])); }).join('') + (s.slope || !pts.length ? '' : 'H' + f(x(end)));
        }
        function draw() {
          var w = width(); if (!w) return;
          svg.setAttribute('viewBox', '0 0 ' + w + ' ' + H);
          var x = function (t) { return L + (t - from) / (to - from) * (w - L - R); }, out = '<defs><clipPath id="it-clip"><rect x="' + (L - 4) + '" y="0" width="' + (w - L - R + 8) + '" height="' + H + '"/></clipPath></defs>', dots = [];
          var on = series.filter(function (s) { return s.on; }), panes = on.map(function (s) { return s.pane; }).filter(function (p, i, a) { return a.indexOf(p) === i; }).sort(function (a) { return a === 'Count' ? 1 : -1; });
          var line = '<line x1="' + L + '" x2="' + (w - R) + '" stroke="#353c48" ';
          panes.forEach(function (pane, n) {
            var top = panes.length === 1 || !n ? 24 : 212, bottom = panes.length === 1 || n ? H - 28 : 180;
            var mine = on.filter(function (s) { return s.pane === pane; }).map(function (s) { return { s: s, pts: near(s, from, to) }; });
            var all = mine.reduce(function (a, q) { return a.concat(q.pts.map(function (p) { return p[1]; })); }, mine.some(function (q) { return q.s.bar; }) ? [0] : []);
            if (!all.length) return;
            var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
            if (lo === hi) { lo *= 0.8; hi *= 1.2; } // a flat line sits mid-chart
            var marks = m.ticks(lo, hi, n || panes.length === 1 && H < 200 ? 2 : 4).filter(function (v) { return v >= 0; }), a = marks[0], b = marks[marks.length - 1];
            var said = marks.map(short.format), label = said.some(function (v, i) { return said.indexOf(v) !== i; }) ? fmt : short.format; // full numbers when the short ones repeat
            var y = function (v) { return bottom - (v - a) / (b - a || 1) * (bottom - top); };
            out += (pane === 'R$' ? '<path transform="translate(0 ' + (top - 22) + ') scale(.0165)" fill="#9aa3b2" fill-rule="evenodd" d="' + ROBUX + '"/>' : '<text x="0" y="' + (top - 10) + '">' + pane + '</text>') + marks.map(function (v) { return line + 'y1="' + f(y(v)) + '" y2="' + f(y(v)) + '"/><text x="' + (L - 8) + '" y="' + f(y(v) + 4) + '" text-anchor="end">' + label(v) + '</text>'; }).join('');
            out += '<g clip-path="url(#it-clip)">' + mine.map(function (q) {
              var s = q.s;
              if (s.bar) { var bw = Math.max(3, Math.min(20, DAY / (to - from) * (w - L - R) * 0.7)); return q.pts.map(function (p) { return '<rect x="' + f(x(p[0]) - bw / 2) + '" y="' + f(y(p[1])) + '" width="' + f(bw) + '" height="' + f(bottom - y(p[1])) + '" fill="' + s.color + '"/>'; }).join(''); }
              if (s.slope && q.pts.length < 60) dots = dots.concat(q.pts.map(function (p) { return '<circle cx="' + f(x(p[0])) + '" cy="' + f(y(p[1])) + '" r="3.5" fill="' + s.color + '"/>'; }));
              return '<path d="' + path(s, q.pts, x, y, to) + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round"' + (s.dash ? ' stroke-dasharray="6 6"' : '') + '/>';
            }).join('') + dots.splice(0).join('') + '</g>';
          });
          if (!on.length) out += '<text x="' + w / 2 + '" y="' + H / 2 + '" text-anchor="middle">Pick something below to show it</text>';
          var span = to - from, steps = Math.max(1, Math.min(6, Math.floor((w - L) / 90), span < 2 * DAY ? 6 : Math.floor(span / DAY))), opt = span < 2 * DAY ? { hour: 'numeric', minute: '2-digit' } : span > 400 * DAY ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' };
          for (var i = 0; i <= steps; i++) out += '<text x="' + f(x(from + span * i / steps)) + '" y="' + (H - 6) + '" text-anchor="' + (i === 0 ? 'start' : i === steps ? 'end' : 'middle') + '">' + new Date(from + span * i / steps).toLocaleString('en-US', opt) + '</text>';
          tip.hidden = hover == null || !on.length;
          if (!tip.hidden) {
            var t = from + (Math.min(Math.max(hover, L), w - R) - L) / (w - L - R) * span, gap = 14;
            on.forEach(function (s) { s.points.forEach(function (p) { var d = Math.abs(x(p[0]) - hover); if (p[0] >= from && p[0] <= to && d < gap) { gap = d; t = p[0]; } }); }); // snap to a nearby point
            out += '<line x1="' + f(x(t)) + '" x2="' + f(x(t)) + '" y1="16" y2="' + (H - 28) + '" stroke="#9aa3b2"/>';
            tip.innerHTML = '<div>' + new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '</div>' + on.map(function (s) {
              var p = s.points.filter(function (q) { return s.daily ? iso(q[0]) === iso(t) : q[0] <= t; }).pop();
              return '<div><span style="color:' + s.color + '">' + s.label + '</span> <b>' + (p ? (s.pane === 'R$' ? rbx : fmt)(p[1]) : s.daily ? 'no sales' : 'not recorded') + '</b></div>';
            }).join('');
          }
          svg.innerHTML = out;
          if (!tip.hidden) tip.style.transform = 'translate(' + (x(t) + tip.offsetWidth + 16 > w ? Math.max(0, x(t) - tip.offsetWidth - 12) : x(t) + 12) + 'px,24px)';
          // slider: the whole history, with the shown part bright
          var nx = function (v) { return (v - first) / (now - first) * w; }, s0 = series[series.length > 2 && series[2].points.length ? 2 : 0], v = s0.points.map(function (p) { return p[1]; }), nl = Math.min.apply(null, v), nh = Math.max.apply(null, v);
          nav.setAttribute('viewBox', '0 0 ' + w + ' ' + NAV);
          nav.innerHTML = '<rect width="' + w + '" height="' + NAV + '" fill="#1f232b"/><path d="' + path(s0, s0.points, nx, function (k) { return NAV - 6 - (k - nl) / (nh - nl || 1) * (NAV - 14); }, now) + '" fill="none" stroke="#7f8896"/>' +
            '<rect x="' + f(nx(from)) + '" width="' + f(nx(to) - nx(from)) + '" height="' + NAV + '" fill="#e05658" fill-opacity=".16"/>' + [nx(from), nx(to)].map(function (k) { return '<rect x="' + f(Math.min(Math.max(k - 4, 0), w - 8)) + '" y="8" width="8" height="28" rx="2" fill="#9aa3b2"/>'; }).join('');
        }
        function set(a, b, k) {
          from = a; to = b;
          box.querySelectorAll('[data-r]').forEach(function (e) { e.setAttribute('aria-pressed', e.dataset.r === k); });
          dates[0].value = iso(from); dates[1].value = iso(to);
          draw();
        }
        box.querySelector('.pl-ranges').onclick = function (e) { var k = e.target.dataset.r; if (k) set(DAYS[k] ? now - DAYS[k] * DAY : first, now, k); };
        dates.forEach(function (d) { d.min = iso(first); d.max = iso(now); d.onchange = function () {
          var a = new Date(dates[0].value + 'T00:00:00').getTime(), b = Math.min(now, new Date(dates[1].value + 'T00:00:00').getTime() + DAY - 1);
          if (b > a) set(a, b); else set(from, to);
        }; });
        box.querySelector('.it-dates button').onclick = function () {
          var a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob(['Line,Time,Number\n' + series.map(function (s) { return s.points.map(function (p) { return s.label + ',' + new Date(p[0]).toISOString() + ',' + p[1]; }).join('\n'); }).join('\n')], { type: 'text/csv' }));
          a.download = file + '.csv';
          a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
        };
        box.querySelector('.legend').onclick = function (e) { var s = series[e.target.dataset.s]; if (s) { s.on = !s.on; e.target.setAttribute('aria-pressed', s.on); draw(); } };
        svg.onpointermove = svg.onpointerdown = function (e) { hover = e.clientX - svg.getBoundingClientRect().left; draw(); };
        svg.onpointerleave = function () { hover = null; draw(); };
        var grab = null;
        nav.onpointerdown = function (e) {
          var px = e.clientX - nav.getBoundingClientRect().left, per = (now - first) / width(), a = (from - first) / per, b = (to - first) / per;
          grab = { part: Math.abs(px - a) < 16 && px < (a + b) / 2 ? 'from' : Math.abs(px - b) < 16 ? 'to' : 'both', x: px, from: from, to: to, per: per };
          nav.setPointerCapture(e.pointerId);
        };
        nav.onpointermove = function (e) {
          if (!grab) return;
          var by = (e.clientX - nav.getBoundingClientRect().left - grab.x) * grab.per;
          if (grab.part === 'from') set(Math.max(first, Math.min(grab.from + by, grab.to - DAY / 2)), grab.to);
          else if (grab.part === 'to') set(grab.from, Math.min(now, Math.max(grab.to + by, grab.from + DAY / 2)));
          else { by = Math.max(first - grab.from, Math.min(now - grab.to, by)); set(grab.from + by, grab.to + by); }
        };
        nav.onpointerup = nav.onpointercancel = function () { grab = null; };
        new ResizeObserver(draw).observe(plot);
        set(first, now, 'All');
      }).catch(function (e) { console.error(e); box.innerHTML = '<div class="pl-empty">The chart couldn\u2019t load. Refresh to try again</div>'; });
    }

    // Who owns an item: premium owners, everyone, and players with 2 or more copies
    function ownerLists(box, rows, people, isPremium, premiumKnown) {
      if (!rows) { box.innerHTML = '<p class="it-none">Roskid did not send the owners. Refresh to try again</p>'; return; }
      var now = Date.now(), seen = function (o) { return o && people[o.id] && people[o.id].seen ? new Date(people[o.id].seen).getTime() : null; };
      var all = rows.map(function (r) { return { o: r.owner, name: r.owner ? r.owner.name : 'Hidden', serial: r.serialNumber, seen: seen(r.owner), since: new Date(r.updated).getTime(), uaid: r.id }; });
      var held = {};
      all.forEach(function (r) { if (r.o) (held[r.o.id] = held[r.o.id] || { o: r.o, name: r.name, seen: r.seen, copies: 0 }).copies++; });
      var LISTS = { premium: all.filter(function (r) { return r.o && isPremium(r.o.id); }), all: all, hoards: Object.keys(held).map(function (k) { return held[k]; }).filter(function (h) { return h.copies > 1; }) };
      var time = function (t) { return t == null ? '\u2014' : '<time title="' + esc(new Date(t).toLocaleString()) + '">' + ago(t, now) + '</time>'; }, plain = function (v) { return v == null ? '\u2014' : v; };
      var COLS = { name: ['Player'], serial: ['Serial', plain, 'wide'], seen: ['Last Online', time], since: ['Ownership', time], copies: ['Copies', plain], uaid: ['UAID', plain, 'wide'] };
      var list, cols, sort, up, page = 1, size = 10, find = '';
      box.innerHTML = '<div class="it-bar"><label>Show <select>' + [10, 25, 50, 100].map(function (n) { return '<option>' + n + '</option>'; }).join('') + '</select></label><label>Search <input type="search" autocomplete="off"></label></div><div class="it-rows"></div><div class="it-bar"><span role="status"></span><nav class="lb-pg" aria-label="Pages"></nav></div>';
      var table = box.querySelector('.it-rows'), status = box.querySelector('[role=status]'), pager = box.querySelector('nav');
      function draw() {
        var hits = LISTS[list].filter(function (r) { return !find || (r.name + ' ' + plain(r.serial) + ' ' + plain(r.uaid)).toLowerCase().indexOf(find) >= 0; }).sort(function (a, b) {
          var x = a[sort], y = b[sort];
          return x == null || y == null ? (x == null) - (y == null) : (typeof x === 'string' ? x.localeCompare(y) : x - y) * (up ? 1 : -1); // unknowns last either way
        });
        var pages = Math.max(1, Math.ceil(hits.length / size)); page = Math.min(page, pages);
        var start = (page - 1) * size, shown = hits.slice(start, start + size);
        table.innerHTML = !shown.length ? '<p class="it-none">' + (find ? 'No owner matches that search' : list === 'hoards' ? 'Nobody owns more than one' : list === 'premium' ? (premiumKnown ? 'No owner has a Roskid membership' : 'Could not load who has premium. Try again in a few minutes') : 'No owners to show') + '</p>' :
          '<table class="skid-t"><thead><tr>' + cols.map(function (k) { return '<th class="' + (COLS[k][2] || '') + '" aria-sort="' + (k !== sort ? 'none' : up ? 'ascending' : 'descending') + '"><button data-c="' + k + '">' + COLS[k][0] + '<span aria-hidden="true">' + (k !== sort ? '' : up ? '\u25b2' : '\u25bc') + '</span></button></th>'; }).join('') + '<th class="plain">Trading</th></tr></thead><tbody>' +
          shown.map(function (r) {
            var pic = r.o && people[r.o.id] && people[r.o.id].avatar;
            return '<tr>' + cols.map(function (k) {
              return '<td class="' + (COLS[k][2] || '') + '">' + (k !== 'name' ? COLS[k][1](r[k]) : r.o ? '<a class="it-who" href="/player?id=' + Number(r.o.id) + '">' + (pic ? '<img alt="" loading="lazy" src="' + esc(pic) + '"' + IMG + '>' : '<i></i>') + esc(r.name) + '</a>' : '<span class="it-who hid" title="Roskid does not say who owns this copy">Hidden</span>') + '</td>';
            }).join('') + '<td>' + (r.o ? '<a class="pl-btn" href="' + API + '/users/' + Number(r.o.id) + '/profile" target="_blank" rel="noopener" aria-label="Trade with ' + esc(r.name) + ' on Roskid">Trade</a>' : '') + '</td></tr>';
          }).join('') + '</tbody></table>';
        status.textContent = hits.length ? 'Showing ' + (start + 1) + ' to ' + (start + shown.length) + ' of ' + hits.length + (hits.length === 1 ? ' entry' : ' entries') : '';
        pager.innerHTML = '<button data-p="' + (page - 1) + '"' + (page === 1 ? ' disabled' : '') + '>Prev</button>' + pageList(page, pages).map(function (p) { return p === '...' ? '<span class="dots">\u2026</span>' : '<button data-p="' + p + '"' + (p === page ? ' class="active" aria-current="page"' : '') + '>' + p + '</button>'; }).join('') + '<button data-p="' + (page + 1) + '"' + (page === pages ? ' disabled' : '') + '>Next</button>';
      }
      table.onclick = function (e) {
        var b = e.target.closest('[data-c]'); if (!b) return;
        up = sort === b.dataset.c ? !up : b.dataset.c === 'name' || b.dataset.c === 'serial'; sort = b.dataset.c; draw();
        table.querySelector('[data-c=' + sort + ']').focus();
      };
      pager.onclick = function (e) { if (e.target.dataset.p) { page = Number(e.target.dataset.p); draw(); } };
      box.querySelector('select').onchange = function () { size = Number(this.value); page = 1; draw(); };
      box.querySelector('input').oninput = function () { find = this.value.trim().toLowerCase(); page = 1; draw(); };
      tabs('Owner lists', { premium: 'Premium Copies', all: 'All Copies', hoards: 'Hoards' }, box, function (k) {
        list = k; page = 1; up = false;
        cols = k === 'hoards' ? ['name', 'copies', 'seen'] : ['name', 'serial', 'seen', 'since', 'uaid']; sort = k === 'hoards' ? 'copies' : 'since';
        draw();
      });
    }

    // Verify: prove you own a Roskid account by putting its id's phrase in your profile bio.
    // No password, no proxy: the daily build reads the (CORS-blocked) description server-side and
    // writes verified.json; this page shows the phrase and the current verified status.
    function renderVerify() {
      main.innerHTML = header('Verify', 'Prove you own a Roskid account \u2014 no password, no login.') +
        '<div class="skid-bar"><input class="skid-in" id="vf-q" placeholder="Your Roskid username or user ID\u2026"><button class="skid-btn" id="vf-go">Get my phrase</button></div>' +
        '<div id="vf-out"></div>';
      var out = document.getElementById('vf-out'), byName = {}, vset = {};
      Promise.all([
        fetch('/names.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
        fetch('/verified.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; })
      ]).then(function (r) { byName = r[0] || {}; (r[1] || []).forEach(function (id) { vset[id] = 1; }); });

      function run() {
        var v = (document.getElementById('vf-q').value || '').trim(), who = null;
        if (/^\d+$/.test(v)) who = { id: +v, name: v };
        else { var e = byName[v.toLowerCase()]; if (e) who = { id: e.id, name: e.n }; }
        if (!who) { out.innerHTML = '<div class="skid-box"><h2>User not found</h2><div class="skid-muted">Enter your exact Roskid username, or your numeric user ID.</div></div>'; return; }
        if (vset[who.id]) {
          out.innerHTML = '<div class="vf-card vf-ok"><h2>\u2713 Verified</h2><div class="skid-muted"><b>' + esc(who.name) + '</b> (ID ' + who.id + ') is a verified Roskid account on Skidmons.</div></div>';
          return;
        }
        var phrase = phraseFor(who.id);
        out.innerHTML =
          '<div class="vf-card"><h2>Verify ' + esc(who.name) + '</h2>' +
          '<ol class="vf-steps"><li>Copy your phrase below.</li>' +
          '<li>Paste it anywhere in your <b>Roskid profile description</b> (your bio) and save.</li>' +
          '<li>You\u2019ll be marked verified within 24 hours, at the next site update \u2014 keep the phrase in your bio until then.</li></ol>' +
          '<div class="vf-phrase">' + esc(phrase) + '</div>' +
          '<button class="skid-btn" id="vf-copy">Copy phrase</button>' +
          '<p class="skid-muted" style="margin-top:12px">Anyone can see this phrase, but only you can edit your Roskid bio \u2014 that\u2019s the proof. No password is ever asked for.</p></div>';
        document.getElementById('vf-copy').onclick = function () { try { navigator.clipboard.writeText(phrase); this.textContent = 'Copied'; } catch (e) {} };
      }
      document.getElementById('vf-go').onclick = run;
      document.getElementById('vf-q').addEventListener('keydown', function (e) { if (e.key === 'Enter') run(); });
    }

    // Deals: items whose lowest live listing is 10-90% below RAP. Lowest price comes from the
    // (CORS-open) resellers endpoint, one call per tracked item, run in small batches.
    function renderDeals() {
      loading('Deals');
      skidData('items.json').then(function (items) { scan(items || []); }).catch(function () { scan([]); });
      function scan(items) {
        var deals = [];
        (function run(i) {
          if (i >= items.length) return finish();
          Promise.all(items.slice(i, i + 8).map(function (it) {
            return get(API + '/apisite/economy/v1/assets/' + it.id + '/resellers?limit=10')
              .then(function (j) {
                var d = dealPct(it.rap, (j.data || []).map(function (r) { return r.price; }));
                if (d && d.deal >= 10 && d.deal <= 90) deals.push({ id: it.id, name: it.name, rap: it.rap, price: d.price, deal: d.deal });
              }).catch(function () {});
          })).then(function () { run(i + 8); });
        })(0);
        function card(d) {
          return '<a class="dl-c' + (d.deal >= 20 ? ' hot' : '') + tagClass(d.id) + '" href="/item?id=' + d.id + '">' +
            '<div class="dl-h" title="' + esc(d.name) + '">' + esc(d.name || d.id) + '</div>' +
            '<div class="dl-b"><img alt="" loading="lazy" src="' + thumb(d.id) + '"' + IMG + '>' +
            '<div class="dl-s">' + (tagHtml(d.id) && '<div>' + tagHtml(d.id) + '</div>') + '<div class="dl-row"><span>Price</span><b>' + rbx(d.price) + '</b></div>' +
            '<div class="dl-row"><span>RAP</span><b>' + rbx(d.rap) + '</b></div>' +
            '<div class="dl-row"><span>Deal</span><b class="pct">' + d.deal + '%</b></div></div></div></a>';
        }
        var SUB = 'Roskid limiteds listed below their RAP \u2014 10% to 90% off.';
        function finish() {
          if (!deals.length) { main.innerHTML = header('Deals', SUB) + '<div class="skid-box"><h2>No deals right now</h2><div class="skid-muted">No tracked Roskid limited is currently listed 10\u201390% below its RAP. Check back later.</div></div>'; return; }
          var sortKey = 'deal', minDeal = 10;
          var cmp = { deal: function (a, b) { return b.deal - a.deal; }, rap: function (a, b) { return b.rap - a.rap; }, price: function (a, b) { return a.price - b.price; }, name: function (a, b) { return (a.name || '').localeCompare(b.name || ''); } };
          main.innerHTML = header('Deals', SUB) +
            '<div class="dl-ctrls"><label>Sort By<select id="dl-sort"><option value="deal">Biggest Deal</option><option value="rap">Highest RAP</option><option value="price">Lowest Price</option><option value="name">Name (A\u2013Z)</option></select></label>' +
            '<label>Hide Deals Below<select id="dl-min"><option value="10">10%</option><option value="20">20%</option><option value="30">30%</option><option value="50">50%</option></select></label></div><div id="dl-grid"></div>';
          var grid = document.getElementById('dl-grid');
          function draw() {
            var list = deals.filter(function (d) { return d.deal >= minDeal; }).sort(cmp[sortKey]);
            grid.innerHTML = list.length ? '<div class="dl-g">' + list.map(card).join('') + '</div>' : '<p class="skid-muted">No deals match these filters.</p>';
          }
          document.getElementById('dl-sort').onchange = function () { sortKey = this.value; draw(); };
          document.getElementById('dl-min').onchange = function () { minDeal = +this.value; draw(); };
          draw();
        }
      }
    }

    function staticPage(title, html) { main.innerHTML = header(title, '') + '<div class="skid-muted">' + html + '</div>'; }
    function placeholder(title, text) {
      main.innerHTML = header(title, '') +
        '<div class="skid-box"><h2>' + esc(title) + ' is coming soon</h2>' +
        '<div class="skid-muted" style="max-width:520px;margin:0 auto">' + (text || 'This section needs data Roskid doesn\u2019t expose to the public yet (it\u2019s login-gated or site-computed). It\u2019ll light up once that data is available.') + '</div></div>';
    }
    var HUMAN_KEY = '0x4AAAAAAG-1e7zUAo1xeM_q'; // Cloudflare Turnstile, public. The server holds the secret half
    function renderFeedback() {
      main.innerHTML = header('Feedback', 'Found a bug, a wrong value, or have an idea? Tell the owner of Skidmons.') +
        '<form class="vf-card fb-f"><label for="fb-text">Your feedback, up to 1,000 characters</label><textarea id="fb-text" maxlength="1000" required></textarea>' +
        '<label for="fb-name">Roskid username (optional)</label><input id="fb-name" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false">' +
        '<div class="fb-h"></div><button class="pl-btn">Send feedback</button><p class="fb-s" role="status">Only the owner can read this. Do not include passwords.</p></form>';
      var form = main.querySelector('form'), text = document.getElementById('fb-text'), button = form.querySelector('button'), status = form.querySelector('.fb-s');
      function say(message, bad) { status.textContent = message; status.classList.toggle('err', !!bad); }
      var human, script = document.createElement('script');
      function noCheck() { say('The human check could not load. Turn off your ad blocker for this page and reload', true); return true; }
      window.skidHuman = function () {
        human = turnstile.render(form.querySelector('.fb-h'), { sitekey: HUMAN_KEY, action: 'feedback', theme: 'dark', size: 'flexible', 'error-callback': noCheck });
      };
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=skidHuman';
      script.async = true;
      script.onerror = noCheck;
      document.head.append(script);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var token = human && turnstile.getResponse(human);
        if (!token) { say('Finish the human check first', true); return; }
        button.disabled = true;
        say('Sending');
        fetch(skidValues.LIVE + 'feedback', { method: 'POST', body: JSON.stringify({ text: text.value, name: document.getElementById('fb-name').value, human: token }), signal: AbortSignal.timeout(15000) })
          .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw { say: d.error }; }); })
          .then(function () { text.value = ''; say('Sent. Thanks for the feedback'); })
          .catch(function (err) { say(err.say || 'Could not send it. Check your connection and try again', true); })
          .then(function () { button.disabled = false; turnstile.reset(human); }); // a check works once
      });
    }
    function notFound() { main.innerHTML = header('Page not found', '') + '<div class="skid-box"><h2>404 \u2014 nothing here</h2><div class="skid-muted">That page doesn\u2019t exist. <a href="/">Back to home</a>.</div></div>'; }

    var DISCLAIM = '<p class="legal" style="margin-top:16px;font-size:12px;color:#9a9a9a">Skidmons is endorsed by Roskid. It is not affiliated with or endorsed by Rolimons or Roblox Corporation.</p>';
    function isFree(d) { return !d.value && !d.rap; }
    var REAL = {
      'itemtable': function () { renderTable('Item Table', 'Every tracked Roskid limited, sortable by value or RAP.'); },
      'roblox-catalog': function () { renderGrid('Roskid Catalog', 'All Roskid limiteds tracked from public inventories.'); },
      'free-roblox-limiteds': function () { renderGrid('Free Roskid Limiteds', 'Limiteds with no value or RAP yet.', isFree); },
      'players': renderLookup,
      'player': function () { renderPlayer(new URLSearchParams(location.search).get('id')); },
      'groups': renderGroups,
      'leaderboard': function () { renderLeaderboard('Leaderboard', 'Top Roskid players by inventory value.'); },
      'halloffame': function () { placeholder('Hall of Fame', 'The Hall of Fame is being built. Check back soon.'); },
      'skidmonsbadges': renderBadges, 'rolibadges': renderBadges, // the old address still works
      'tradecalculator': renderTradeCalc,
      'marketactivity': renderMarket,
      'deals': renderDeals,
      'verify': renderVerify,
      'feedback': renderFeedback,
      'about': function () { staticPage('About Skidmons', 'Skidmons tracks the value of Roskid limited items \u2014 their RAP, stock and sales \u2014 pulled live from the public Roskid API. It\u2019s a community value tracker in the style of Rolimons, rebuilt for Roskid.' + DISCLAIM); },
      'termsandprivacy': function () { staticPage('Terms &amp; Privacy', 'Skidmons shows public Roskid data for informational purposes only; values are estimates and come with no guarantee. The site has no accounts and sets no tracking cookies. Use it at your own risk.<br><br>Player and item pages show what Roskid already makes public: usernames, earlier usernames, avatars, collectibles, RAP, when a player was last online and whether they have a Roskid membership. Items, RAP and last online are refreshed every 5 minutes, memberships about every half hour, names and the last seen day on player pages once a day. Daily RAP and item counts are kept for the history graphs. Want your page removed? Ask through the contact page.<br><br>Feedback is saved with the username you type, if any, and only the owner can read it. Your IP address is used only to limit spam and is not saved with it. The feedback form uses Cloudflare Turnstile to check that you are human.' + DISCLAIM); },
      'contact': function () { staticPage('Contact', 'Questions or corrections about Skidmons? Send them on the <a href="/feedback">feedback page</a>, or reach out through the Roskid community Discord. Replies are best-effort.' + DISCLAIM); },
      // catalog dropdown subcategories that map to data we actually have
      'roblox-limited-2': function () { renderGrid('Roskid Limiteds 2.0', 'All tracked Roskid limiteds.'); },
      'free-roblox-items': function () { renderGrid('Free Roskid Items', 'Items with no value or RAP yet.', isFree); },
      'projecteditems': function () { renderGrid('Projected Items', 'Items whose price looks pushed up. Check them before you trade.', function (d) { return tagList(d.id).indexOf('projected') >= 0; }); }
    };
    var PLACEHOLDER = {
      trades: 'Trade Ads', valuechanges: 'Value Changes', luckycat: 'Lucky Cat',
      leaks: 'Leaks', staff: 'Staff', games: 'Games',
      gametable: 'Game Table', promotionrates: 'Promotion Rates', requestgame: 'Request a Game', developercommunitystaff: 'Developer Community',
      discordbots: 'Discord Bots', articles: 'Articles', preferences: 'Preferences',
      // catalog/marketplace subcategories with no public Roskid data
      accessories: 'Accessories', faces: 'Faces', 'hair-accessories': 'Hair Accessories', clothing: 'Clothing',
      'avatar-body-parts': 'Avatar Body Parts', 'avatar-animations': 'Avatar Animations', 'new': 'New Items', 'new-ugc': 'New UGC',
      'new-ugc-emotes': 'New UGC Emotes', 'new-ugc-makeup': 'New UGC Makeup', 'deleted-ugc': 'Deleted UGC', deleted: 'Deleted Items'
    };

    // Values first, so nothing flashes RAP and then changes. no-cache = always ask if a newer file exists.
    skidValues().then(function (v) {
      VALUES = v[0]; TAGS = v[1];
      var mItem = location.pathname.match(/\/(?:item|bundle)\/(\d+)/i); // baked deep-links served via 404.html
      var k = pathKey(location.pathname);
      var mPlayer = location.pathname.match(/\/player\/(\d+)\/?$/i);
      if (mItem) renderItemDetail(mItem[1]);
      else if (mPlayer) renderPlayer(mPlayer[1]);
      else if (k === 'item') renderItemDetail(new URLSearchParams(location.search).get('id'));
      else if (REAL[k]) REAL[k]();
      else if (PLACEHOLDER[k]) placeholder(PLACEHOLDER[k]);
      else notFound();
    });

    // rebrand any remaining baked "Roblox" text to "Roskid" (same walker as the live pages)
    function rebrand(root) { var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, hits = []; while (n = w.nextNode()) { var p = n.parentNode; if (p && p.closest('script, style, .legal')) continue; if (/roblox/i.test(n.nodeValue)) hits.push(n); } hits.forEach(function (t) { t.nodeValue = t.nodeValue.replace(/ROBLOX/g, 'ROSKID').replace(/Roblox/g, 'Roskid').replace(/roblox/g, 'roskid'); }); if (/roblox/i.test(document.title)) document.title = document.title.replace(/ROBLOX/g, 'ROSKID').replace(/Roblox/g, 'Roskid').replace(/roblox/g, 'roskid'); }
    rebrand(document.body); setTimeout(function () { rebrand(document.body); }, 1500);
  });
})();
