/* skidmons player lookup — wires the player page search box to the Roskid API directly (CORS open).
   Endpoints used: /v1/users/{id}/assets/collectibles, /v1/users/avatar-headshot,
   /v1/users/{id}/friends/count, /v1/users/{id}/followers/count. */
(function () {
  'use strict';

  var API = 'https://www.roskid.xyz'; // Roskid API; called directly from the browser (CORS open).

  // RAP = sum of each collectible's recent average price. Pure → unit-checked via ?selftest.
  function totalRap(items) {
    return (items || []).reduce(function (s, i) { return s + (Number(i.recentAveragePrice) || 0); }, 0);
  }

  if (location.search.indexOf('selftest') >= 0) {
    console.assert(totalRap([{ recentAveragePrice: 10 }, { recentAveragePrice: 5 }, { x: 1 }]) === 15, 'totalRap sum');
    console.assert(totalRap([]) === 0 && totalRap(null) === 0, 'totalRap empty');
    console.log('[skidmons] player selftest ok');
    return;
  }

  var fmt = function (n) { return n == null ? '\u2014' : Number(n).toLocaleString(); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }

  ready(function () {
    var box = document.getElementById('player_search_textbox');
    var body = document.getElementById('page_content_body');
    if (!box || !body) return;

    var style = document.createElement('style');
    style.textContent =
      '#navbarUgcDropdown,[aria-labelledby="navbarUgcDropdown"],.navbar_menu_item_outer:has(#navbarUgcDropdown),.nav-item:has(#navbarUgcDropdown){display:none!important}' +
      '#skid_res{max-width:1138px;margin:14px auto;padding:0 12px}' +
      '.skid-card{background:#1e2024;border:1px solid #34383d;border-radius:10px;padding:16px;margin-bottom:14px}' +
      '.skid-head{display:flex;gap:14px;align-items:center}' +
      '.skid-head img{width:72px;height:72px;border-radius:8px;background:#2b2f34;object-fit:contain}' +
      '.skid-head h2{margin:0;font-size:20px;color:#e8eaed}' +
      '.skid-stats{display:flex;gap:26px;flex-wrap:wrap;margin-top:8px}' +
      '.skid-stats b{color:#d9383a;font-size:18px;display:block;line-height:1.1}' +
      '.skid-stats span{color:#9aa0a6;font-size:12px}' +
      '.skid-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}' +
      '.skid-item{background:#1e2024;border:1px solid #34383d;border-radius:8px;padding:10px}' +
      '.skid-item .t{width:100%;aspect-ratio:1/1;object-fit:contain;display:block;margin-bottom:6px}' +
      '.skid-item .n{font-weight:600;font-size:13px;color:#e8eaed;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.skid-item .r{color:#e05658;font-weight:700;margin-top:4px}' +
      '.skid-muted{color:#9aa0a6;font-size:13px;line-height:1.5}';
    document.head.appendChild(style);

    var res = document.createElement('div');
    res.id = 'skid_res';
    var bar = box.closest('div') || box.parentNode; // search-bar wrapper
    bar.parentNode.insertBefore(res, bar.nextSibling); // results panel right below the search bar

    function get(path) {
      return fetch(API + path).then(function (r) {
        if (!r.ok) throw new Error('API ' + r.status);
        return r.json();
      });
    }

    function lookup(id, name) {
      res.innerHTML = '<div class="skid-card skid-muted">Loading player ' + esc(name || id) + '\u2026</div>';
      Promise.allSettled([
        get('/v1/users/' + id + '/assets/collectibles?sortOrder=Asc&limit=100'), // shortcut: first 100 only, no cursor paging — loop nextPageCursor when inventories exceed 100
        get('/v1/users/avatar-headshot?userIds=' + id + '&size=150x150&format=Png&isCircular=false'),
        get('/v1/users/' + id + '/friends/count'),
        get('/v1/users/' + id + '/followers/count')
      ]).then(function (r) {
        if (r[0].status !== 'fulfilled') throw r[0].reason; // collectibles is the core data
        var coll = r[0].value.data || r[0].value.collectibles || [];
        var avatar = r[1].status === 'fulfilled' ? (((r[1].value.data || [])[0]) || {}).imageUrl : '';
        var friends = r[2].status === 'fulfilled' ? r[2].value.count : null;
        var followers = r[3].status === 'fulfilled' ? r[3].value.count : null;

        res.innerHTML =
          '<div class="skid-card"><div class="skid-head">' +
          '<img src="' + (avatar || '') + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
          '<div><h2>' + esc(name || ('User ' + id)) + '</h2><div class="skid-stats">' +
          '<div><b>' + fmt(totalRap(coll)) + '</b><span>RAP</span></div>' +
          '<div><b>' + fmt(coll.length) + '</b><span>Collectibles</span></div>' +
          '<div><b>' + fmt(friends) + '</b><span>Friends</span></div>' +
          '<div><b>' + fmt(followers) + '</b><span>Followers</span></div>' +
          '</div></div></div></div>' +
          (coll.length
            ? '<div class="skid-grid">' + coll.map(function (i) {
                return '<div class="skid-item">' +
                  '<img class="t" loading="lazy" alt="" src="' + API + '/asset-thumbnail/image?assetId=' + i.assetId + '&width=150&height=150&format=png" onerror="this.style.visibility=\'hidden\'">' +
                  '<div class="n" title="' + (i.name || '') + '">' + (i.name || i.assetId) + '</div>' +
                  '<div class="r">' + fmt(i.recentAveragePrice) + '</div></div>';
              }).join('') + '</div>'
            : '<div class="skid-card skid-muted">No collectibles.</div>');
      }).catch(function (e) {
        res.innerHTML = '<div class="skid-card skid-muted">Couldn\u2019t load player ' + id + ': ' + e.message +
          '.<br>The Roskid API may be down, or that user ID doesn\u2019t exist.</div>';
      });
    }

    // Username -> id comes from the baked names.json (the live username endpoint is CORS-blocked);
    // the profile view then uses the CORS-open /v1 endpoints, so it works for any resolved id.
    var byName = {}, idToName = {};
    function go(v) {
      v = (v || '').trim();
      if (!v) return;
      if (/^\d+$/.test(v)) return lookup(v, idToName[v]);
      var e = byName[v.toLowerCase()];
      if (e) lookup(e.id, e.n);
      else res.innerHTML = '<div class="skid-card skid-muted">No Roskid user named \u201c' + esc(v) + '\u201d was found. Try their exact username, or their numeric user ID.</div>';
    }
    // Capture phase + stopImmediatePropagation so we beat the page's own search handler.
    box.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      go(box.value);
    }, true);
    fetch('/names.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (m) {
      byName = m || {};
      Object.keys(byName).forEach(function (k) { idToName[byName[k].id] = byName[k].n; });
      var pre = new URLSearchParams(location.search).get('id'); // leaderboard rows deep-link by id
      if (pre) { box.value = idToName[pre] || pre; go(pre); }
    });

    function rebrand(root){ var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null),n,hits=[];
      while(n=w.nextNode()){ var p=n.parentNode; if(p&&(p.tagName==='SCRIPT'||p.tagName==='STYLE'))continue;
        if(/roblox/i.test(n.nodeValue))hits.push(n); }
      hits.forEach(function(t){ t.nodeValue=t.nodeValue.replace(/ROBLOX/g,'ROSKID').replace(/Roblox/g,'Roskid').replace(/roblox/g,'roskid'); });
      if(/roblox/i.test(document.title))document.title=document.title.replace(/ROBLOX/g,'ROSKID').replace(/Roblox/g,'Roskid').replace(/roblox/g,'roskid'); }
    rebrand(document.body);setTimeout(function(){rebrand(document.body);},1500);
  });
})();
