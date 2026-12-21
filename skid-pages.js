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
  // SVG path "M.. L.." for a sparkline of vals across w x h (y inverted; min at bottom). Pure.
  function linePath(vals, w, h) {
    var n = (vals || []).length; if (!n) return '';
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), span = (max - min) || 1;
    return vals.map(function (v, i) {
      var x = n === 1 ? w / 2 : i * w / (n - 1);
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + (h - (v - min) / span * h).toFixed(1);
    }).join(' ');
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
    console.assert(linePath([0, 10], 100, 20) === 'M0.0 20.0 L100.0 0.0', 'linePath two');
    console.assert(linePath([5], 10, 10) === 'M5.0 10.0' && linePath([], 10, 10) === '', 'linePath single+empty');
    console.assert(slug('Epic Egg') === 'Epic-Egg' && slug("Red Valk's  Hood") === 'Red-Valks-Hood', 'slug');
    console.assert(phraseFor(1) === 'day day red wave tree' && phraseFor(16) === 'tree rain snow wolf red', 'phraseFor');
    console.log('[skidmons] pages selftest ok');
    return;
  }

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  function get(path) { return fetch(path.charAt(0) === '/' || /^https?:/.test(path) ? path : '/' + path).then(function (r) { if (!r.ok) throw new Error('API ' + r.status); return r.json(); }); }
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
        .then(function (j) { var c = j.data || []; return { id: id, rap: totalRap(c), count: c.length }; }).catch(function () { return { id: id, rap: 0, count: 0 }; });
    }));
    return Promise.all([pPlayers, pAv]).then(function (r) {
      return r[0].filter(function (p) { return p.rap > 0 || p.count > 0; })
        .map(function (p) { p.avatar = avatars[p.id] || ''; return p; })
        .sort(function (a, b) { return b.rap - a.rap; });
    });
  }

  // Items cache shared across renderers: instant paint from the snapshot, then one live re-scan.
  var ITEMS = null;
  function withItems(onData) {
    if (ITEMS) { onData(ITEMS); }
    get('/items.json').then(function (x) { if (!ITEMS) { ITEMS = x || []; onData(ITEMS); } }).catch(function () {})
      .then(function () { return scanItems(); }).then(function (x) { if (x && x.length) { ITEMS = x; onData(ITEMS); } }).catch(function () {});
    // shortcut: load-time refresh only (no setInterval) to avoid repeated 60-request bursts on secondary pages
  }

  function ready(fn) { document.readyState !== 'loading' ? fn() : document.addEventListener('DOMContentLoaded', fn); }

  ready(function () {
    var body = document.getElementById('page_content_body');
    if (!body) return;

    var style = document.createElement('style');
    style.textContent =
      '#navbarUgcDropdown,[aria-labelledby="navbarUgcDropdown"],.navbar_menu_item_outer:has(#navbarUgcDropdown),.nav-item:has(#navbarUgcDropdown){display:none!important}' +
      '#skid-main{max-width:1138px;margin:16px auto 40px;padding:0 12px;color:#e8eaed}' +
      '#skid-main h1{font-size:26px;margin:0 0 4px;color:#fff}' +
      '#skid-main .sub{color:#9aa0a6;font-size:13px;margin:0 0 20px}' +
      '#skid-main a{color:#e05658}' +
      '.skid-muted{color:#9aa0a6;font-size:14px;line-height:1.7}' +
      '.skid-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}' +
      '.skid-c{background:#1e2024;border:1px solid #34383d;border-radius:8px;overflow:hidden;display:block;text-decoration:none;color:inherit;transition:border-color .12s}' +
      '.skid-c:hover{border-color:#d9383a}' +
      '.skid-t a.lnk{color:inherit;text-decoration:none}.skid-t tr.lnk{cursor:pointer}' +
      '.id-wrap{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start;background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:18px}' +
      '.id-wrap img{width:180px;height:180px;object-fit:contain;background:#2b2f34;border-radius:8px}' +
      '.id-stats{display:flex;gap:28px;flex-wrap:wrap;margin-top:10px}' +
      '.id-stats b{color:#d9383a;font-size:20px;display:block;line-height:1.1}.id-stats span{color:#9aa0a6;font-size:12px}' +
      '#skid-main h1.id-title{display:flex;align-items:center;gap:12px;flex-wrap:wrap}' +
      '#skid-main a.roskid-link{font-size:13px;font-weight:600;background:#d9383a;color:#fff;padding:5px 12px;border-radius:6px;text-decoration:none;white-space:nowrap}' +
      '#skid-main a.roskid-link:hover{background:#c22e30}' +
      '.id-chart-wrap{margin-top:16px;background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:16px}' +
      '.id-chart-wrap h3{margin:0 0 12px;font-size:13px;color:#9aa0a6;font-weight:600;text-transform:uppercase;letter-spacing:.04em}' +
      '.id-chart{width:100%;height:120px;display:block}' +
      '.id-chart-note{color:#9aa0a6;font-size:13px;margin:0}' +
      '.skid-c .thumb{width:100%;aspect-ratio:1/1;object-fit:contain;background:#2b2f34;display:block}' +
      '.skid-c .b{padding:9px 10px}.skid-c .n{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.skid-c .p{color:#e05658;font-weight:700;margin-top:3px}' +
      'table.skid-t{width:100%;border-collapse:collapse;font-size:14px}' +
      '.skid-t th,.skid-t td{padding:9px 12px;border-bottom:1px solid #2b2f34;text-align:left;white-space:nowrap}' +
      '.skid-t th{color:#9aa0a6;font-weight:600;cursor:pointer;user-select:none}' +
      '.skid-t td.num,.skid-t th.num{text-align:right}' +
      '.skid-t tr:hover td{background:#1e2024}' +
      '.skid-t .img{width:34px;height:34px;object-fit:contain;vertical-align:middle;margin-right:9px;background:#2b2f34;border-radius:4px}' +
      '.skid-t .rank{color:#d9383a;font-weight:700}' +
      '.skid-bar{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px}' +
      '.skid-in{background:#1e2024;border:1px solid #34383d;color:#e8eaed;border-radius:6px;padding:9px 12px;font-size:14px;max-width:360px;flex:1}' +
      '.skid-btn{background:#d9383a;color:#fff;border:0;border-radius:6px;padding:9px 16px;font-weight:600;cursor:pointer;font-size:14px}' +
      '.skid-box{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:44px 24px;text-align:center;margin-top:10px}' +
      '.skid-box .ic{font-size:34px}.skid-box h2{margin:12px 0 8px;color:#fff;font-size:20px}' +
      '.tc-wrap{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:700px){.tc-wrap{grid-template-columns:1fr}}' +
      '.tc-side{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:14px}' +
      '.tc-side h3{margin:0 0 10px;font-size:15px;color:#fff}' +
      '.tc-list{list-style:none;padding:0;margin:0 0 10px;max-height:320px;overflow:auto}' +
      '.tc-list li{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #2b2f34;font-size:13px}' +
      '.tc-list li img{width:30px;height:30px;object-fit:contain;background:#2b2f34;border-radius:4px}' +
      '.tc-list li .rm{margin-left:auto;color:#9aa0a6;cursor:pointer;font-weight:700}' +
      '.tc-tot{font-weight:700;color:#e05658}.tc-diff{margin-top:16px;font-size:16px;font-weight:700;text-align:center}' +
      // player leaderboard cards (Rolimons-style grid)
      '.lb-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}' +
      '.lb-c{background:#1e2024;border:1px solid #34383d;border-radius:6px;overflow:hidden;display:block;text-decoration:none;color:inherit;transition:border-color .12s}' +
      '.lb-c:hover{border-color:#d9383a}' +
      '.lb-h{padding:8px 11px;font-weight:700;font-size:15px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:5px}' +
      '.lb-h .vb{flex:none;width:15px;height:15px;border-radius:50%;background:#3ba3ff;color:#fff;font-size:10px;line-height:15px;text-align:center}' +
      '.lb-av{background:#26292e;height:168px;display:flex;align-items:center;justify-content:center}' +
      '.lb-av img{width:150px;height:150px;object-fit:contain}' +
      '.lb-s{padding:4px 11px 9px}' +
      '.lb-row{display:flex;justify-content:space-between;align-items:baseline;padding:4px 0;font-size:13px}' +
      '.lb-row span{color:#9aa0a6}.lb-row b{font-weight:700}' +
      '.lb-row b.v{color:#4bb3d6}.lb-row b.r{color:#62c462}' +
      '.lb-pg{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:0 0 18px}' +
      '.lb-pg button{min-width:30px;height:30px;padding:0 7px;background:#1e2024;border:1px solid #34383d;color:#e8eaed;border-radius:4px;font-size:13px;cursor:pointer}' +
      '.lb-pg button:hover:not(:disabled){border-color:#d9383a}' +
      '.lb-pg button.active{background:#d9383a;border-color:#d9383a;color:#fff;font-weight:700}' +
      '.lb-pg button:disabled{opacity:.4;cursor:default}' +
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
      // verify page
      '.vf-card{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:20px;margin-top:4px;max-width:620px}' +
      '.vf-card h2{margin:0 0 12px;color:#fff;font-size:19px}' +
      '.vf-card.vf-ok{border-color:#2f8f4e}.vf-card.vf-ok h2{color:#62c462}' +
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
    function renderGrid(title, sub, freeOnly) {
      loading(title);
      withItems(function (items) {
        var list = freeOnly ? items.filter(function (d) { return !d.rap; }) : items;
        main.innerHTML = header(title, sub) + (list.length
          ? '<div class="skid-g">' + list.map(function (d) {
              return '<a class="skid-c" href="/item?id=' + d.id + '"><img class="thumb" loading="lazy" alt="" src="' + thumb(d.id) + '"' + IMG + '>' +
                '<div class="b"><div class="n" title="' + esc(d.name) + '">' + esc(d.name || d.id) + '</div><div class="p">' + fmt(d.rap) + '</div></div></a>';
            }).join('') + '</div>'
          : '<div class="skid-box"><h2>Nothing here yet</h2><div class="skid-muted">No matching Roskid limiteds were found in the public inventories.</div></div>');
      });
    }

    function renderTable(title, sub) {
      loading(title);
      var dir = 1, key = 'rap'; // dir 1 = descending (highest RAP first)
      withItems(function (items) {
        function draw() {
          var rows = items.slice().sort(function (a, b) { var x = a[key], y = b[key]; if (key === 'name') { x = (x || '').toLowerCase(); y = (y || '').toLowerCase(); return x < y ? -dir : x > y ? dir : 0; } return ((y || 0) - (x || 0)) * dir; });
          main.innerHTML = header(title, sub) +
            '<table class="skid-t"><thead><tr><th>#</th><th data-k="name">Item</th><th class="num" data-k="rap">RAP</th></tr></thead><tbody>' +
            rows.map(function (d, i) {
              return '<tr class="lnk" onclick="location.href=\'/item?id=' + d.id + '\'"><td class="rank">' + (i + 1) + '</td><td><img class="img" loading="lazy" alt="" src="' + thumb(d.id) + '"' + IMG + '>' + esc(d.name || d.id) + '</td><td class="num">' + fmt(d.rap) + '</td></tr>';
            }).join('') + '</tbody></table>';
          main.querySelectorAll('th[data-k]').forEach(function (th) { th.onclick = function () { var k = th.dataset.k; if (k === key) dir = -dir; else { key = k; dir = 1; } draw(); }; });
        }
        draw();
      });
    }

    // Rolimons-style player card grid: name + avatar + Rank/Value/RAP, paged 10/card.
    // Real names + RAP come from the baked /players.json (the source endpoint is CORS-blocked);
    // avatars are fetched live (that endpoint is CORS-open). Falls back to an anonymous live scan.
    function renderLeaderboard(title, sub, limit) {
      loading(title);
      function show(players) {
        if (!players || !players.length) { main.innerHTML = header(title, sub) + '<div class="skid-box"><h2>No players found</h2><div class="skid-muted">Couldn\u2019t load the Roskid leaderboard right now.</div></div>'; return; }
        if (limit) players = players.slice(0, limit);
        var per = 10, page = 1, pages = limit ? 1 : Math.max(1, Math.ceil(players.length / per));

        function card(p, rank) {
          return '<a class="lb-c" href="/player?id=' + p.id + '">' +
            '<div class="lb-h"><span style="overflow:hidden;text-overflow:ellipsis">' + esc(p.name) + '</span>' + (p.verified ? '<span class="vb">\u2713</span>' : '') + '</div>' +
            '<div class="lb-av"><img alt="" loading="lazy" src="' + esc(p.avatar || '') + '"' + IMG + '></div>' +
            '<div class="lb-s"><div class="lb-row"><span>Rank</span><b>#' + rank + '</b></div>' +
            '<div class="lb-row"><span>Value</span><b class="v">R$ ' + fmt(p.rap) + '</b></div>' +
            '<div class="lb-row"><span>RAP</span><b class="r">R$ ' + fmt(p.rap) + '</b></div></div></a>';
        }
        function draw() {
          var start = (page - 1) * per, slice = limit ? players : players.slice(start, start + per);
          var pager = (limit || pages <= 1) ? '' : '<div class="lb-pg"><button data-p="' + (page - 1) + '"' + (page === 1 ? ' disabled' : '') + '>\u25C0</button>' +
            pageList(page, pages).map(function (n) { return n === '...' ? '<span class="dots">\u2026</span>' : '<button data-p="' + n + '" class="' + (n === page ? 'active' : '') + '">' + n + '</button>'; }).join('') +
            '<button data-p="' + (page + 1) + '"' + (page === pages ? ' disabled' : '') + '>\u25B6</button></div>';
          main.innerHTML = header(title, sub) + pager +
            '<div class="lb-g">' + slice.map(function (p, i) { return card(p, limit ? i + 1 : start + i + 1); }).join('') + '</div>' +
            '<p class="sub" style="margin-top:16px">Value mirrors RAP \u2014 Roskid has no separate value metric. Ranked from public Roskid inventories.</p>';
          main.querySelectorAll('.lb-pg button[data-p]').forEach(function (b) { b.onclick = function () { var n = +b.dataset.p; if (n >= 1 && n <= pages && n !== page) { page = n; draw(); window.scrollTo(0, 0); } }; });
        }
        draw(); // avatars are baked into players.json (full-body); no live fetch needed
      }
      get('/players.json').then(function (p) { show(p || []); })
        .catch(function () { scanPlayers().then(function (ps) { show(ps.map(function (p) { return { id: p.id, name: 'User ' + p.id, rap: p.rap, verified: false, avatar: p.avatar }; })); }).catch(function () { show([]); }); });
    }

    function renderTradeCalc() {
      main.innerHTML = header('Trade Calculator', 'Add Roskid limiteds to each side and compare total RAP.') +
        '<div class="skid-bar"><input class="skid-in" id="tc-q" list="tc-items" placeholder="Type an item name\u2026"><button class="skid-btn" data-side="L">Add to yours</button><button class="skid-btn" data-side="R" style="background:#555">Add to theirs</button></div>' +
        '<datalist id="tc-items"></datalist>' +
        '<div class="tc-wrap"><div class="tc-side"><h3>Your items \u2014 <span class="tc-tot" id="tc-tL">0</span></h3><ul class="tc-list" id="tc-L"></ul></div>' +
        '<div class="tc-side"><h3>Their items \u2014 <span class="tc-tot" id="tc-tR">0</span></h3><ul class="tc-list" id="tc-R"></ul></div></div>' +
        '<div class="tc-diff" id="tc-diff"></div>';
      var sides = { L: [], R: [] };
      withItems(function (items) {
        document.getElementById('tc-items').innerHTML = items.map(function (d) { return '<option value="' + esc(d.name || d.id) + '">'; }).join('');
        var byName = {}; items.forEach(function (d) { byName[(d.name || '').toLowerCase()] = d; });
        function redraw() {
          ['L', 'R'].forEach(function (s) {
            var tot = sides[s].reduce(function (a, d) { return a + (d.rap || 0); }, 0);
            document.getElementById('tc-t' + s).textContent = fmt(tot);
            document.getElementById('tc-' + s).innerHTML = sides[s].map(function (d, i) {
              return '<li><img alt="" src="' + thumb(d.id) + '"' + IMG + '>' + esc(d.name || d.id) + ' <span style="color:#e05658;font-weight:700">' + fmt(d.rap) + '</span><span class="rm" data-s="' + s + '" data-i="' + i + '">\u00d7</span></li>';
            }).join('');
          });
          var dl = sides.L.reduce(function (a, d) { return a + (d.rap || 0); }, 0), dr = sides.R.reduce(function (a, d) { return a + (d.rap || 0); }, 0);
          var diff = dl - dr;
          document.getElementById('tc-diff').innerHTML = diff === 0 ? 'Even trade' : (diff > 0 ? 'You give <span style="color:#e05658">' + fmt(diff) + '</span> more RAP' : 'You gain <span style="color:#4caf50">' + fmt(-diff) + '</span> more RAP');
        }
        main.querySelectorAll('button[data-side]').forEach(function (b) { b.onclick = function () { var d = byName[(document.getElementById('tc-q').value || '').toLowerCase()]; if (d) { sides[b.dataset.side].push(d); redraw(); } }; });
        main.addEventListener('click', function (e) { var r = e.target.closest('.rm'); if (r) { sides[r.dataset.s].splice(+r.dataset.i, 1); redraw(); } });
        redraw();
      });
    }

    function renderItemDetail(id) {
      if (!/^\d+$/.test(String(id || ''))) { notFound(); return; }
      loading('Item ' + id);
      Promise.allSettled([
        get('/items.json'),
        get(API + '/apisite/economy/v1/assets/' + id + '/resale-data'),
        get(API + '/apisite/economy/v1/assets/' + id + '/resellers?limit=10')
      ]).then(function (r) {
        var item = r[0].status === 'fulfilled' ? (r[0].value || []).filter(function (x) { return String(x.id) === String(id); })[0] : null;
        var rd = r[1].status === 'fulfilled' ? (r[1].value || {}) : {};
        var resellers = r[2].status === 'fulfilled' ? ((r[2].value || {}).data || []) : [];
        var name = (item && item.name) || 'Item ' + id;
        var prices = resellers.map(function (x) { return x.price; }).filter(function (p) { return p > 0; });
        var best = prices.length ? Math.min.apply(null, prices) : null;
        var vol = (rd.volumeDataPoints || []).map(function (p) { return Number(p.value) || 0; });
        var avgDaily = vol.length ? Math.round(vol.reduce(function (a, b) { return a + b; }, 0) / vol.length) : null;
        // RAP history: daily priceDataPoints, oldest first. One point can't draw a line.
        var hist = (rd.priceDataPoints || []).slice().sort(function (a, b) { return new Date(a.date) - new Date(b.date); }).map(function (p) { return Number(p.value) || 0; });

        function tile(v, label) { return '<div><b>' + fmt(v) + '</b><span>' + label + '</span></div>'; }
        var chart;
        if (hist.length >= 2) {
          var line = linePath(hist, 300, 120);
          chart = '<svg class="id-chart" viewBox="0 0 300 120" preserveAspectRatio="none">' +
            '<path d="' + line + ' L300.0 120 L0.0 120 Z" fill="rgba(217,56,58,.14)" stroke="none"/>' +
            '<path d="' + line + '" fill="none" stroke="#d9383a" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
        } else {
          chart = '<p class="id-chart-note">Not enough history yet \u2014 the RAP chart fills in as daily snapshots accumulate.</p>';
        }

        main.innerHTML =
          '<h1 class="id-title">' + esc(name) +
          '<a class="roskid-link" href="' + API + '/catalog/' + id + '/' + slug(name) + '" target="_blank" rel="noopener">View on Roskid</a></h1>' +
          '<p class="sub">Roskid Limited \u00b7 ID ' + id + '</p>' +
          '<div class="id-wrap"><img alt="" src="' + thumb(id) + '"' + IMG + '><div><div class="id-stats">' +
          tile(item ? item.rap : rd.recentAveragePrice, 'RAP') +
          tile(best, 'Best Price') +
          tile(rd.numberRemaining, 'Remaining') +
          tile(rd.assetStock, 'Stock') +
          tile(rd.sales, 'Sales') +
          tile(avgDaily, 'Avg Daily Sales') +
          '</div></div></div>' +
          '<div class="id-chart-wrap"><h3>RAP history</h3>' + chart + '</div>' +
          '<p class="sub" style="margin-top:18px"><a href="/catalog">\u2190 Back to catalog</a></p>';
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
        fetch('/names.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
        fetch('/verified.json').then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; })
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
      get('/items.json').then(function (items) { scan(items || []); }).catch(function () { scan([]); });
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
          return '<a class="dl-c' + (d.deal >= 20 ? ' hot' : '') + '" href="/item?id=' + d.id + '">' +
            '<div class="dl-h" title="' + esc(d.name) + '">' + esc(d.name || d.id) + '</div>' +
            '<div class="dl-b"><img alt="" loading="lazy" src="' + thumb(d.id) + '"' + IMG + '>' +
            '<div class="dl-s"><div class="dl-row"><span>Price</span><b>' + fmt(d.price) + '</b></div>' +
            '<div class="dl-row"><span>RAP</span><b>' + fmt(d.rap) + '</b></div>' +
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
    function placeholder(title) {
      main.innerHTML = header(title, '') +
        '<div class="skid-box"><h2>' + esc(title) + ' is coming soon</h2>' +
        '<div class="skid-muted" style="max-width:520px;margin:0 auto">This section needs data Roskid doesn\u2019t expose to the public yet (it\u2019s login-gated or site-computed). It\u2019ll light up once that data is available.</div></div>';
    }
    function notFound() { main.innerHTML = header('Page not found', '') + '<div class="skid-box"><h2>404 \u2014 nothing here</h2><div class="skid-muted">That page doesn\u2019t exist. <a href="/">Back to home</a>.</div></div>'; }

    var DISCLAIM = '<p style="margin-top:16px;font-size:12px;color:#6b7075">Skidmons is a fan-made value tracker for the Roskid community and is not affiliated with Roskid, Rolimons, or Roblox Corporation.</p>';
    var REAL = {
      'itemtable': function () { renderTable('Item Table', 'Every tracked Roskid limited, sortable by RAP.'); },
      'roblox-catalog': function () { renderGrid('Roskid Catalog', 'All Roskid limiteds tracked from public inventories.', false); },
      'free-roblox-limiteds': function () { renderGrid('Free Roskid Limiteds', 'Limiteds currently showing no RAP.', true); },
      'players': function () { renderLeaderboard('Players', 'Roskid players ranked by inventory value.', 0); },
      'leaderboard': function () { renderLeaderboard('Leaderboard', 'Top Roskid players by inventory value.', 0); },
      'halloffame': function () { renderLeaderboard('Hall of Fame', 'The highest-value Roskid players.', 10); },
      'tradecalculator': renderTradeCalc,
      'deals': renderDeals,
      'verify': renderVerify,
      'about': function () { staticPage('About Skidmons', 'Skidmons tracks the value of Roskid limited items \u2014 their RAP, stock and sales \u2014 pulled live from the public Roskid API. It\u2019s a community value tracker in the style of Rolimons, rebuilt for Roskid.' + DISCLAIM); },
      'termsandprivacy': function () { staticPage('Terms &amp; Privacy', 'Skidmons shows public Roskid data for informational purposes only; values are estimates and come with no guarantee. The site stores no accounts and no personal data, and sets no tracking cookies. Use it at your own risk.' + DISCLAIM); },
      'contact': function () { staticPage('Contact', 'Questions or corrections about Skidmons? Reach out through the Roskid community Discord. This is a fan project, so replies are best-effort.' + DISCLAIM); },
      // catalog dropdown subcategories that map to data we actually have
      'roblox-limited-2': function () { renderGrid('Roskid Limiteds 2.0', 'All tracked Roskid limiteds.', false); },
      'free-roblox-items': function () { renderGrid('Free Roskid Items', 'Items currently showing no RAP.', true); }
    };
    var PLACEHOLDER = {
      trades: 'Trade Ads', valuechanges: 'Value Changes', projecteditems: 'Projected Items', luckycat: 'Lucky Cat',
      marketactivity: 'Market Activity', leaks: 'Leaks', rolibadges: 'Skidbadges', staff: 'Staff', games: 'Games',
      gametable: 'Game Table', promotionrates: 'Promotion Rates', requestgame: 'Request a Game', developercommunitystaff: 'Developer Community',
      groups: 'Groups', discordbots: 'Discord Bots', articles: 'Articles', preferences: 'Preferences',
      // catalog/marketplace subcategories with no public Roskid data
      accessories: 'Accessories', faces: 'Faces', 'hair-accessories': 'Hair Accessories', clothing: 'Clothing',
      'avatar-body-parts': 'Avatar Body Parts', 'avatar-animations': 'Avatar Animations', 'new': 'New Items', 'new-ugc': 'New UGC',
      'new-ugc-emotes': 'New UGC Emotes', 'new-ugc-makeup': 'New UGC Makeup', 'deleted-ugc': 'Deleted UGC', deleted: 'Deleted Items'
    };

    var mItem = location.pathname.match(/\/(?:item|bundle)\/(\d+)/i); // baked deep-links served via 404.html
    var k = pathKey(location.pathname);
    if (mItem) renderItemDetail(mItem[1]);
    else if (k === 'item') renderItemDetail(new URLSearchParams(location.search).get('id'));
    else if (REAL[k]) REAL[k]();
    else if (PLACEHOLDER[k]) placeholder(PLACEHOLDER[k]);
    else notFound();

    // rebrand any remaining baked "Roblox" text to "Roskid" (same walker as the live pages)
    function rebrand(root) { var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, hits = []; while (n = w.nextNode()) { var p = n.parentNode; if (p && (p.tagName === 'SCRIPT' || p.tagName === 'STYLE')) continue; if (/roblox/i.test(n.nodeValue)) hits.push(n); } hits.forEach(function (t) { t.nodeValue = t.nodeValue.replace(/ROBLOX/g, 'ROSKID').replace(/Roblox/g, 'Roskid').replace(/roblox/g, 'roskid'); }); if (/roblox/i.test(document.title)) document.title = document.title.replace(/ROBLOX/g, 'ROSKID').replace(/Roblox/g, 'Roskid').replace(/roblox/g, 'roskid'); }
    rebrand(document.body); setTimeout(function () { rebrand(document.body); }, 1500);
  });
})();
