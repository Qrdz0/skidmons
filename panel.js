// Value Team panel. GitHub is the login: saving commits to skidmons-team-values, which only invited people can write to.
// The owner also gets the badge list, which lives in the site's own repository so the team cannot change it.
// The key lives only in this module's memory and is only ever sent to api.github.com.
const OWNER = 'Qrdz0';
const DATA = 'repos/Qrdz0/skidmons-team-values';
const SITE = 'repos/Qrdz0/skidmons';
const TAGS = { rare: 'Rare', projected: 'Projected' };
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');

// '' -> null (use RAP), '1,200' -> 1200, anything else that is not a whole number -> undefined
export function parseValue(text) {
  const clean = text.replace(/[,\s]/g, '');
  if (!clean) return null;
  return /^\d{1,12}$/.test(clean) ? Number(clean) : undefined;
}
// Only the edited items change, so a save from another device in between is kept.
export function applyEdits(values, edits) {
  const next = { ...values };
  for (const [id, value] of edits) if (value === null) delete next[id]; else next[id] = value;
  return next;
}

let key = '';
let items = [];
let names = {}; // Roskid username -> { id, n }, owner only
// edits: item id -> new content, null to remove the entry, or undefined for a value that is not a valid number
const values = { path: `${DATA}/contents/values.json`, saved: {}, edits: new Map() }; // { id: number }, missing = use RAP
const tags = { path: `${DATA}/contents/tags.json`, saved: {}, edits: new Map() };     // { id: ['rare', 'projected'] }
const team = { path: `${SITE}/contents/team.json`, saved: [] };            // [Roskid user id]
const changed = () => new Set([...values.edits.keys(), ...tags.edits.keys()]).size;

async function github(path, options = {}) {
  let r;
  try {
    r = await fetch(`https://api.github.com/${path}`, { ...options, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}` } });
  } catch { throw new Error('Could not reach GitHub. Check your connection and try again'); }
  if (r.ok) return r.json();
  if (r.status === 401) throw new Error('GitHub did not accept that key. It may be expired or cut off');
  if (r.status === 403 || r.status === 404) throw new Error(`That key cannot edit ${path.includes(`${SITE}/`) ? 'the badge list. It needs the skidmons repository too, with Contents set to Read and write' : 'item values. Check the steps for making a key'}`);
  if (r.status === 409) throw new Error('Someone saved at the same moment. Press Save again');
  throw new Error(`GitHub answered with an error (${r.status}). Try again in a minute`);
}
const load = async ({ path }) => { const file = await github(`${path}?ref=main`); return { sha: file.sha, data: JSON.parse(atob(file.content.replace(/\s/g, ''))) }; };
async function write(store, change, message) {
  const latest = await load(store);
  const next = change(latest.data);
  await github(store.path, { method: 'PUT', body: JSON.stringify({ branch: 'main', sha: latest.sha, message, content: btoa(`${JSON.stringify(next, null, 1)}\n`) }) });
  store.saved = next;
}
async function push(store) {
  const count = store.edits.size;
  if (!count) return;
  await write(store, (data) => applyEdits(data, store.edits), `Update ${count} ${count === 1 ? 'item' : 'items'}`);
  store.edits.clear();
}

function showTeam(message = '') {
  $('members').replaceChildren(...team.saved.map((id) => {
    const li = document.createElement('li');
    const name = Object.values(names).find((p) => p.id === id)?.n || `User ${id}`;
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: 'Remove badge', ariaLabel: `Remove badge from ${name}` });
    remove.addEventListener('click', () => saveTeam((ids) => ids.filter((x) => x !== id), `Removed the badge from ${name}`));
    li.append(name, remove);
    return li;
  }));
  $('team-status').textContent = message;
}
async function saveTeam(change, done) {
  $('team').inert = true;
  $('team-status').textContent = 'Saving';
  try {
    await write(team, change, 'team: update Value Team badges');
    showTeam(`${done}. Profiles update in a few minutes`);
    return true;
  } catch (err) { $('team-status').textContent = err.message; } finally { $('team').inert = false; }
}

function row(item) {
  const li = document.createElement('li');
  const img = Object.assign(new Image(), { alt: '', loading: 'lazy', width: 48, height: 48, src: `https://www.roskid.xyz/asset-thumbnail/image?assetId=${Number(item.id)}&width=150&height=150&format=png` });
  const text = document.createElement('div');
  const name = Object.assign(document.createElement('strong'), { textContent: item.name || `Item ${item.id}` });
  text.append(name, Object.assign(document.createElement('small'), { textContent: `RAP ${fmt(item.rap)}` }));
  const saved = values.saved[item.id] ?? null;
  const input = Object.assign(document.createElement('input'), { inputMode: 'numeric', autocomplete: 'off', placeholder: fmt(item.rap), ariaLabel: `Value of ${name.textContent}` });
  const current = values.edits.has(item.id) ? values.edits.get(item.id) : saved;
  const mark = () => { li.classList.toggle('changed', values.edits.has(item.id) || tags.edits.has(item.id)); showStatus(); };
  input.value = current == null ? '' : fmt(current);
  input.addEventListener('input', () => {
    const value = parseValue(input.value);
    if (value === saved) values.edits.delete(item.id); else values.edits.set(item.id, value);
    input.setAttribute('aria-invalid', value === undefined);
    mark();
  });
  const savedTags = tags.saved[item.id] ?? [];
  const currentTags = (tags.edits.has(item.id) ? tags.edits.get(item.id) : savedTags) ?? [];
  const group = Object.assign(document.createElement('div'), { className: 'tags' });
  const boxes = Object.entries(TAGS).map(([tag, label]) => {
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: tag, checked: currentTags.includes(tag), ariaLabel: `${label}: ${name.textContent}` });
    const wrap = document.createElement('label');
    wrap.append(box, label);
    group.append(wrap);
    return box;
  });
  group.addEventListener('change', () => {
    const picked = boxes.filter((b) => b.checked).map((b) => b.value);
    if (picked.join() === savedTags.join()) tags.edits.delete(item.id); else tags.edits.set(item.id, picked.length ? picked : null);
    mark();
  });
  li.classList.toggle('changed', values.edits.has(item.id) || tags.edits.has(item.id));
  li.append(img, text, input, group);
  return li;
}

function showItems() {
  const q = $('search').value.trim().toLowerCase();
  const list = items.filter((i) => !q || (i.name || '').toLowerCase().includes(q) || String(i.id) === q);
  $('items').replaceChildren(...list.map(row));
  $('items').hidden = !list.length;
  $('count').textContent = list.length ? `${list.length} of ${items.length} items` : 'No item matches that search';
}

function showStatus(message) {
  const count = changed();
  const bad = [...values.edits.values()].filter((v) => v === undefined).length;
  $('status').textContent = message ?? (bad ? 'Values must be whole numbers, like 1,200' : count ? `${count} unsaved ${count === 1 ? 'item' : 'items'}` : 'No changes');
  $('undo').disabled = !count;
  $('save').disabled = !count || bad > 0;
}

async function save() {
  $('editor').inert = true;
  showStatus('Saving');
  try {
    await push(values); // one after the other: each save is its own commit, and a failed one keeps its edits
    await push(tags);
    showItems();
    showStatus('Saved. Items update in about five minutes, ranks and totals within the hour');
  } catch (err) {
    showStatus();
    $('status').textContent = err.message;
  } finally { $('editor').inert = false; }
}

if (globalThis.document) {
  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $('login').querySelector('button');
    button.disabled = true;
    $('login-error').textContent = '';
    key = $('key').value.trim();
    try {
      const [me, repo] = await Promise.all([github('user'), github(DATA)]);
      if (!repo.permissions?.push) throw new Error(`${me.login} is not on the Value Team. Ask the owner for an invite, and accept it on GitHub`);
      const local = (file) => fetch(file, { cache: 'no-cache' }).then((r) => r.json());
      const [valueFile, tagFile, list] = await Promise.all([load(values), load(tags), local('/items.json')]);
      if (me.login === OWNER) {
        const [teamFile, players] = await Promise.all([load(team), local('/names.json')]);
        team.saved = teamFile.data;
        names = players;
        $('team').hidden = false;
        $('title').textContent = 'Owner panel';
        showTeam();
      }
      $('who').textContent = me.login;
      values.saved = valueFile.data;
      tags.saved = tagFile.data;
      items = list;
      $('key').value = '';
      $('login').hidden = true;
      $('editor').hidden = false;
      showItems();
      showStatus();
      $('search').focus();
    } catch (err) {
      key = '';
      $('login-error').textContent = err.message;
    } finally { button.disabled = false; }
  });
  $('team').addEventListener('submit', async (e) => {
    e.preventDefault();
    const player = names[$('member').value.trim().toLowerCase()];
    if (!player?.id) { $('team-status').textContent = 'No Roskid player has that username. New accounts appear after the daily update'; return; }
    if (await saveTeam((ids) => [...new Set([...ids, player.id])], `${player.n} has the badge`)) $('member').value = '';
  });
  $('search').addEventListener('input', showItems);
  $('undo').addEventListener('click', () => { values.edits.clear(); tags.edits.clear(); showItems(); showStatus(); });
  $('save').addEventListener('click', save);
  addEventListener('beforeunload', (e) => { if (changed()) e.preventDefault(); });
}
