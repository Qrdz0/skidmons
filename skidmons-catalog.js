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

    var ALL = [];

    function render(items, kw) {
      if (!items.length) {
        res.innerHTML = '<div class="skid-muted">' + (kw ? 'No items match \u201c' + kw + '\u201d.' : 'No Roskid limiteds found yet.') + '</div>';
        return;
      }
      res.innerHTML = '<div class="g">' + items.map(function (d) {
        return '<div class="skid-c" data-id="' + d.id + '">' +
          '<img class="thumb" loading="lazy" alt="" src="' + API + '/asset-thumbnail/image?assetId=' + d.id + '&width=150&height=150&format=png" onerror="this.style.visibility=\'hidden\'">' +
          '<div class="b">' +
          '<div class="n" title="' + (d.name || '') + '">' + (d.name || d.id) + '</div>' +
          '<div class="p">' + fmt(d.rap) + '</div>' +
          '<div class="rap" id="rap-' + d.id + '">tap for stock</div></div></div>';
      }).join('') + '</div>';
    }

    function load() {
      res.innerHTML = '<div class="skid-muted">Loading Roskid limiteds\u2026</div>';
      get('items.json')
        .then(function (items) { ALL = items || [];
          var q = new URLSearchParams(location.search).get('q') || '';
          if (q) { box.value = q; render(ALL.filter(function (d) { return matches(d.name, q); }), q); }
          else render(ALL, ''); })
        .catch(function (e) {
          res.innerHTML = '<div class="skid-muted">Couldn\u2019t load items: ' + e.message + '.</div>';
        });
    }

    // Live stock/sales for one item when its card is clicked (resale-data is public).
    res.addEventListener('click', function (e) {
      var c = e.target.closest('.skid-c'); if (!c) return;
      var id = c.dataset.id, el = document.getElementById('rap-' + id);
      if (!el || el.dataset.done) return;
      el.textContent = '\u2026';
      get(API + '/apisite/economy/v1/assets/' + id + '/resale-data')
        .then(function (d) { el.textContent = 'Stock ' + fmt(d.assetStock) + ' \u00b7 Sales ' + fmt(d.sales); el.dataset.done = '1'; })
        .catch(function () { el.textContent = 'stock n/a'; });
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
