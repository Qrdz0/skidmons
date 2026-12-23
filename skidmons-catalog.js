/* skidmons catalog — lists Roskid limiteds from a static items.json snapshot
   (built from public inventories, since Roskid's catalog search is login-gated).
   Card click fetches live stock/sales directly from Roskid (its API allows CORS). */
(function () {
  'use strict';

  var API = 'https://www.roskid.xyz'; // Roskid API; called directly from the browser (CORS open).

  function fmt(n) { return n == null ? '\u2014' : Number(n).toLocaleString(); }
  // pure: does an item name match the search keyword? Unit-checked via ?selftest.
  function matches(name, kw) { return (name || '').toLowerCase().indexOf(kw.toLowerCase()) >= 0; }

  if (location.search.indexOf('selftest') >= 0) {
    console.assert(matches('Valkyrie Helm', 'valk') === true, 'matches case-insensitive');
    console.assert(matches('Rainbow Fedora', 'xyz') === false, 'matches miss');
    console.assert(matches(null, 'a') === false, 'matches null name');
    console.log('[skidmons] catalog selftest ok');
    return;
  }

  function ready(fn) { document.readyState !== 'loading' ? fn() : document.addEventListener('DOMContentLoaded', fn); }

  ready(function () {
    var box = document.getElementById('filter-textbox-search');
    var body = document.getElementById('page_content_body');
    if (!box || !body) return;

    var style = document.createElement('style');
    style.textContent =
      '#navbarUgcDropdown,[aria-labelledby="navbarUgcDropdown"],.navbar_menu_item_outer:has(#navbarUgcDropdown),.nav-item:has(#navbarUgcDropdown){display:none!important}' +
      '#skid_cat{max-width:1138px;margin:14px auto;padding:0 12px}' +
      '#skid_cat .g{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}' +
      '.sk-tag{display:inline-block;padding:0 6px;border-radius:2px;color:#14171c;font-size:12px;font-weight:600;line-height:20px;white-space:nowrap}.sk-tag.rare{position:relative;width:24px;height:24px;padding:0;background:url(/rare.svg) center/contain no-repeat;font-size:0;vertical-align:middle}.sk-tag.rare:hover::after{content:"Rare";position:absolute;top:28px;left:0;z-index:2;padding:0 8px;border-radius:4px;background:#0b0d10;color:#fff;font-size:13px;line-height:26px}.sk-tag.projected{background:#f0b429}:not(.sk-tags)>.sk-tag+.sk-tag{margin-left:4px}.is-rare,.is-projected{position:relative}.is-rare{box-shadow:0 0 0 1px #5dadec}.is-projected{box-shadow:0 0 0 1px #f0b429}.sk-tags{position:absolute;top:6px;left:6px;z-index:1;display:flex;align-items:center;flex-wrap:wrap;gap:4px}' +
      '.skid-c{background:#1e2024;border:1px solid #34383d;border-radius:8px;overflow:hidden;cursor:pointer;transition:border-color .12s}' +
      '.skid-c:hover{border-color:#d9383a}' +
      '.skid-c .thumb{width:100%;aspect-ratio:1/1;object-fit:contain;background:#2b2f34;display:block}' +
      '.skid-c .b{padding:9px 10px}' +
      '.skid-c .n{font-weight:600;font-size:13px;color:#e8eaed;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.skid-c .p{color:#e05658;font-weight:700;margin-top:3px}' +
      '.skid-c .rap{color:#9aa0a6;font-size:12px;margin-top:2px}' +
      '.skid-muted{color:#9aa0a6;font-size:13px;line-height:1.5;padding:12px 0}';
    document.head.appendChild(style);

    var res = document.createElement('div');
    res.id = 'skid_cat';
    body.insertBefore(res, body.firstChild);

    // Only Roskid items: hide every baked Rolimons block except our results and the filter bar.
    function hideBaked() {
      Array.prototype.forEach.call(body.children, function (c) {
        if (c === res) return;
        if (c.querySelector && c.querySelector('.filter_control_grid')) return;
        c.style.setProperty('display', 'none', 'important');
      });
    }
    hideBaked();
    new MutationObserver(hideBaked).observe(body, { childList: true });

    function get(path) {
      return fetch(path).then(function (r) {
        if (!r.ok) throw new Error('API ' + r.status);
        return r.json();
      });
    }

    var ALL = [], VALUES = {}, TAGS = {};
    // Rare and Projected labels from the owner panel. Same as skid-pages.js.
    function tagList(id) { return ['rare', 'projected'].filter(function (t) { return (TAGS[id] || []).indexOf(t) >= 0; }); }
    function tagHtml(id) { return tagList(id).map(function (t) { return '<span class="sk-tag ' + t + '"' + (t === 'projected' ? ' title="The price looks pushed up. Check it before you trade"' : '') + '>' + t.toUpperCase() + '</span>'; }).join(''); }
    function tagClass(id) { return tagList(id).map(function (t) { return ' is-' + t; }).join(''); }
    // Item values from the owner panel; an item without one is worth its RAP. Same rule as skid-pages.js.
    function priced(items) {
      return (items || []).map(function (i) { return { id: i.id, name: i.name, rap: i.rap, value: VALUES[i.id] == null ? Number(i.rap) || 0 : VALUES[i.id] }; })
        .sort(function (a, b) { return b.value - a.value || (b.rap || 0) - (a.rap || 0); });
    }
    var SCAN = 60;                  // shortcut: scans users 1..SCAN; misses items held only by higher ids
    var REFRESH_MS = 3 * 60 * 1000; // live re-scan interval (within the 1–5 min target)

    // Live-build the limited list from public inventories in the browser (same logic as build-items.mjs).
    function mergeItems(lists) {
      var seen = {}, out = [];
      lists.forEach(function (d) { (d || []).forEach(function (x) {
        if (x && x.assetId != null && !(x.assetId in seen)) { seen[x.assetId] = 1; out.push({ id: x.assetId, name: x.name, rap: x.recentAveragePrice }); }
      }); });
      return out.sort(function (a, b) { return (b.rap || 0) - (a.rap || 0); });
    }
    function scanItems() {
      var ids = []; for (var i = 1; i <= SCAN; i++) ids.push(i);
      return Promise.all(ids.map(function (id) {
        return get(API + '/v1/users/' + id + '/assets/collectibles?sortOrder=Asc&limit=100')
          .then(function (j) { return j.data || []; }).catch(function () { return []; });
      })).then(mergeItems);
    }

    function render(items, kw) {
      if (!items.length) {
        res.innerHTML = '<div class="skid-muted">' + (kw ? 'No items match \u201c' + kw + '\u201d.' : 'No Roskid limiteds found yet.') + '</div>';
        return;
      }
      res.innerHTML = '<div class="g">' + items.map(function (d) {
        return '<div class="skid-c' + tagClass(d.id) + '" data-id="' + d.id + '">' + (tagHtml(d.id) && '<span class="sk-tags">' + tagHtml(d.id) + '</span>') +
          '<img class="thumb" loading="lazy" alt="" src="' + API + '/asset-thumbnail/image?assetId=' + d.id + '&width=150&height=150&format=png" onerror="this.style.visibility=\'hidden\'">' +
          '<div class="b">' +
          '<div class="n" title="' + (d.name || '') + '">' + (d.name || d.id) + '</div>' +
          '<div class="p">' + fmt(d.value) + '</div>' +
          '<div class="rap">RAP ' + fmt(d.rap) + '</div></div></div>';
      }).join('') + '</div>';
    }

    // Render ALL, honouring whatever is in the search box.
    function apply() {
      var kw = box.value.trim();
      render(kw ? ALL.filter(function (d) { return matches(d.name, kw); }) : ALL, kw);
    }

    var scanning = false;
    function refresh() {
      if (scanning) return; scanning = true;
      scanItems().then(function (items) { 
        if (!items.length) return;
        var live = {}; items.forEach(function (i) { live[i.id] = 1; });
        ALL = priced(items.concat(ALL.filter(function (i) { return !live[i.id]; }))); // the snapshot covers owners past SCAN
        apply();
      })
        .catch(function () {}).then(function () { scanning = false; });
    }

    function load() {
      box.value = new URLSearchParams(location.search).get('q') || '';
      res.innerHTML = '<div class="skid-muted">Loading Roskid limiteds\u2026</div>';
      Promise.all(['/values.json', '/tags.json'].map(function (f) { return fetch(f, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }); }))
        .then(function (v) { VALUES = v[0] || {}; TAGS = v[1] || {}; return get('/items.json'); }) // instant first paint from the snapshot
        .then(function (items) { ALL = priced(items); apply(); })
        .catch(function () {})
        .then(function () { refresh(); setInterval(refresh, REFRESH_MS); }); // live data + keep refreshing
    }

    // Clicking a card opens its item page (stock/sales/View-on-Roskid live there).
    res.addEventListener('click', function (e) {
      var c = e.target.closest('.skid-c'); if (!c || !c.dataset.id) return;
      location.href = '/item?id=' + c.dataset.id;
    });

    // Capture phase so we beat the page's own filter handler.
    box.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault(); e.stopImmediatePropagation();
      var v = box.value.trim();
      render(v ? ALL.filter(function (d) { return matches(d.name, v); }) : ALL, v);
    }, true);

    function rebrand(root){ var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null),n,hits=[];
      while(n=w.nextNode()){ var p=n.parentNode; if(p&&(p.tagName==='SCRIPT'||p.tagName==='STYLE'))continue;
        if(/roblox/i.test(n.nodeValue))hits.push(n); }
      hits.forEach(function(t){ t.nodeValue=t.nodeValue.replace(/ROBLOX/g,'ROSKID').replace(/Roblox/g,'Roskid').replace(/roblox/g,'roskid'); });
      if(/roblox/i.test(document.title))document.title=document.title.replace(/ROBLOX/g,'ROSKID').replace(/Roblox/g,'Roskid').replace(/roblox/g,'roskid'); }
    rebrand(document.body);setTimeout(function(){rebrand(document.body);},1500);
    load();
  });
})();
