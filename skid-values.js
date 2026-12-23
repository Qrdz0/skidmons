// Item values and tags, edited in /panel and stored on the password server (panel-server/), so the Value Team never
// needs access to the site's own files. Anything malformed is dropped.
(function (g) {
  var LIVE = 'https://skidmons-panel.skidmons.workers.dev/';
  function clean(data, ok) {
    var out = {};
    Object.keys(data || {}).forEach(function (id) { if (/^\d+$/.test(id) && ok(data[id])) out[id] = data[id]; });
    return out;
  }
  function cleanValues(v) { return clean(v, function (n) { return Number.isSafeInteger(n) && n >= 0; }); }
  function cleanTags(t) { return clean(t, Array.isArray); }
  function json(url) { return fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(4000) }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  // Server busy or a broken file: use the copy the update job last checked, then RAP only
  function load(file) { return json(LIVE + file).catch(function () { return json('/' + file); }).catch(function () { return {}; }); }
  g.skidValues = function () { return Promise.all([load('values.json').then(cleanValues), load('tags.json').then(cleanTags)]); };
  g.skidTeam = function () { return json(LIVE + 'team.json').then(function (ids) { return Array.isArray(ids) ? ids : []; }); }; // Value Team badges, [Roskid user id]
  g.skidValues.LIVE = LIVE;
  g.skidValues.cleanValues = cleanValues;
  g.skidValues.cleanTags = cleanTags;
})(globalThis);
