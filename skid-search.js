// The Search window in the menu bar, on every page: limiteds and players from the site's own data.
(function () {
  var LIMIT = 24, API = 'https://www.roskid.xyz', faces = {}, tabs = null;
  function json(url) { return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function fmt(n) { return Number(n || 0).toLocaleString(); }
  // the Robux icon in front of an amount, used by every script on the page
  document.head.append(el('style', '', '.rbx{white-space:nowrap}.rbx::before{content:"";display:inline-block;width:.9em;height:1em;margin-right:.3em;vertical-align:-.13em;background:currentColor;-webkit-mask:url(/robux.svg) center/contain no-repeat;mask:url(/robux.svg) center/contain no-repeat}'));
  // names that start with the search first, then the closest in length
  function match(list, q) {
    q = q.trim().toLowerCase();
    if (!q) return list;
    return list.filter(function (x) { return x.name.toLowerCase().indexOf(q) >= 0; })
      .sort(function (a, b) { return a.name.toLowerCase().indexOf(q) - b.name.toLowerCase().indexOf(q) || a.name.length - b.name.length; });
  }
  function card(href, name, src) {
    var a = el('a', 'skid_search_card shadow_md_35 shift_up_md'), box = el('div', 'skid_search_pic std_item_card_img_bkgnd_gradient'), img = el('img');
    a.href = href; img.alt = ''; img.loading = 'lazy'; img.src = src || '/favicon.svg';
    img.onerror = function () { img.onerror = null; img.src = '/favicon.svg'; };
    box.append(img); a.append(el('div', 'skid_search_name', name), box);
    return a;
  }
  function itemCard(d) {
    var a = card('/item?id=' + d.id, d.name, API + '/asset-thumbnail/image?assetId=' + d.id + '&width=150&height=150&format=png'), tags = el('div', 'global_item_search_system_item_tag_container');
    [['rare', 'Rare'], ['projected', 'Projected']].forEach(function (t) {
      if (d.tags.indexOf(t[0]) < 0) return;
      var icon = el('div', 'global_item_search_system_item_tag_icon global_item_search_' + t[0] + '_tag_icon');
      icon.title = t[1]; icon.setAttribute('role', 'img'); icon.setAttribute('aria-label', t[1]); tags.append(icon);
    });
    a.children[1].append(tags);
    [['RAP', d.rap], ['Value', d.value]].forEach(function (s) { var row = el('div', 'skid_search_stat'); row.append(el('span', '', s[0]), el('b', 'rbx', fmt(s[1]))); a.append(row); });
    return a;
  }
  function playerCard(p) { var a = card('/player?id=' + p.id, p.name, faces[p.id]); a.dataset.id = p.id; return a; }
  function loadItems() {
    return Promise.all([skidData('items.json'), skidValues()]).then(function (r) {
      return r[0].map(function (d) { var v = r[1][0][d.id]; return { id: d.id, name: d.name || 'Item ' + d.id, rap: d.rap, value: v == null ? d.rap : v, tags: r[1][1][d.id] || [] }; })
        .sort(function (a, b) { return b.value - a.value; });
    });
  }
  // richest players first, so the list is useful before typing
  function loadPlayers() {
    return Promise.all([json('/names.json'), skidData('players.json').catch(function () { return []; })]).then(function (r) {
      var seen = {}, out = [];
      r[1].forEach(function (p) { faces[p.id] = p.avatar; });
      r[1].concat(Object.keys(r[0]).map(function (k) { return { id: r[0][k].id, name: r[0][k].n }; }))
        .forEach(function (p) { if (!seen[p.id]) { seen[p.id] = 1; out.push({ id: p.id, name: String(p.name) }); } });
      return out;
    });
  }
  function loadFaces(grid) {
    var need = [].filter.call(grid.children, function (a) { return !faces[a.dataset.id]; });
    if (need.length) json(API + '/v1/users/avatar-headshot?userIds=' + need.map(function (a) { return a.dataset.id; }).join(',') + '&size=150x150&format=Png&isCircular=false').then(function (j) {
      (j.data || []).forEach(function (f) {
        if (!f.imageUrl) return;
        faces[f.targetId] = f.imageUrl;
        need.forEach(function (a) { if (a.dataset.id === String(f.targetId)) a.querySelector('img').src = f.imageUrl; });
      });
    }).catch(function () {}); // the grey emblem stays
  }
  function tab(kind, load, draw, after) {
    var input = document.getElementById('global_' + kind + '_search_textbox'), pane = input.closest('.tab-pane'), status = pane.querySelector('[role=status]'), grid = pane.querySelector('.skid_search_grid'), what = kind === 'item' ? 'limiteds' : 'players', list = null, timer = 0;
    function show() {
      if (!list) return;
      var all = match(list, input.value), some = all.slice(0, LIMIT);
      status.textContent = !all.length ? 'No ' + what + ' match that search' : all.length > LIMIT ? 'Showing ' + LIMIT + ' of ' + all.length + ' ' + what + '. Type to narrow it down' : '';
      grid.replaceChildren.apply(grid, some.map(draw));
      if (after) after(grid);
    }
    function start() {
      if (list) return;
      status.textContent = 'Loading ' + what;
      load().then(function (l) { list = l; show(); }, function () { status.textContent = 'Could not load ' + what + '. Close this window and try again'; });
    }
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(show, 150); });
    document.getElementById(input.id + '_clear').addEventListener('click', function () { input.value = ''; show(); input.focus(); });
    return { start: start, focus: function () { input.focus(); } };
  }
  window.show_global_search_modal = function () {
    var modal = $('#search_modal');
    if (!tabs) {
      tabs = { '#global_items_search_tab_pane': tab('item', loadItems, itemCard), '#global_players_search_tab_pane': tab('player', loadPlayers, playerCard, loadFaces) };
      modal.find('a[data-toggle="tab"]').on('shown.bs.tab', open);
      modal.on('shown.bs.modal', open);
    }
    modal.modal('show');
  };
  function open() { var t = tabs[$('#search_modal a[data-toggle="tab"].active').attr('href')]; t.start(); t.focus(); }
})();
