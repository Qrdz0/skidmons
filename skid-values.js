// Item values and tags, edited in /panel and stored in the skidmons-team-values repository so the Value Team
// never needs access to the site's own files. That also makes them untrusted here: anything malformed is dropped.
(function (g) {
  var LIVE = 'https://raw.githubusercontent.com/Qrdz0/skidmons-team-values/main/';
  function clean(data, ok) {
    var out = {};
    Object.keys(data || {}).forEach(function (id) { if (/^\d+$/.test(id) && ok(data[id])) out[id] = data[id]; });
    return out;
  }
  function cleanValues(v) { return clean(v, function (n) { return Number.isSafeInteger(n) && n >= 0; }); }
  function cleanTags(t) { return clean(t, Array.isArray); }
  function json(url) { return fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(4000) }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  // GitHub busy or a broken file: use the copy the update job last checked, then RAP only
  function load(file) { return json(LIVE + file).catch(function () { return json('/' + file); }).catch(function () { return {}; }); }
  g.skidValues = function () { return Promise.all([load('values.json').then(cleanValues), load('tags.json').then(cleanTags)]); };
  g.skidValues.cleanValues = cleanValues;
  g.skidValues.cleanTags = cleanTags;
})(globalThis);
