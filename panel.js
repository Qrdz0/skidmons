// Value Team panel. Saving commits to skidmons-team-values with one GitHub key that can edit only that repository.
// The team types a password instead: passwords.json there holds a copy of the key locked with each password.
// Passwords and the key live only in this module's memory. The key is only ever sent to api.github.com.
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

const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz'; // 32 of them, so every random byte maps evenly
export const newPassword = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => LETTERS[b & 31]).join('').replace(/.{6}(?=.)/g, '$&-');
// A plain hash is enough only because passwords are 120 random bits. Never let people choose their own.
const cipher = async (password) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password.toLowerCase().replace(/[^a-z0-9]/g, ''))), 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function lock(secret, password) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cipher(password), new TextEncoder().encode(secret));
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(data)));
}
// { name: locked key } -> { name, secret } for the entry this password opens, or undefined
export async function unlock(entries, password) {
  const opener = await cipher(password);
  for (const [name, locked] of Object.entries(entries)) {
    try {
      const bytes = Uint8Array.from(atob(locked), (c) => c.charCodeAt(0));
      return { name, secret: new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, opener, bytes.slice(12))) };
    } catch { /* not this one */ }
  }
}

let key = '';
let who = ''; // name on the password, or the owner's GitHub name
let items = [];
let names = {}; // Roskid username -> { id, n }, owner only
// edits: item id -> new content, null to remove the entry, or undefined for a value that is not a valid number
const values = { path: `${DATA}/contents/values.json`, saved: {}, edits: new Map() }; // { id: number }, missing = use RAP
const tags = { path: `${DATA}/contents/tags.json`, saved: {}, edits: new Map() };     // { id: ['rare', 'projected'] }
const team = { path: `${DATA}/contents/team.json`, saved: [] };            // [Roskid user id]
const passwords = { path: `${DATA}/contents/passwords.json`, saved: {} };  // { name: locked key }
const changed = () => new Set([...values.edits.keys(), ...tags.edits.keys()]).size;

async function github(path, options = {}) {
  let r;
  try {
    r = await fetch(`https://api.github.com/${path}`, { ...options, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', ...(key && { Authorization: `Bearer ${key}` }) } });
  } catch { throw new Error('Could not reach GitHub. Check your connection and try again'); }
  if (r.ok) return r.json();
  const fail = (text) => { throw Object.assign(new Error(text), { status: r.status }); };
  if (!key && (r.status === 403 || r.status === 429)) fail('Too many tries. Wait an hour, then try again');
  if (r.status === 401) fail('This key no longer works. The owner needs to make a new key and new passwords');
  if (r.status === 403 || r.status === 404) fail('This key cannot edit item values. The owner needs to check the steps for making a key');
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
  await write(store, (data) => applyEdits(data, store.edits), `${who}: update ${count} ${count === 1 ? 'item' : 'items'}`);
  store.edits.clear();
}

function showList(list, people, what, remove) {
  $(list).replaceChildren(...people.map(([id, name]) => {
    const li = document.createElement('li');
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: `Remove ${what}`, ariaLabel: `Remove ${what} from ${name}` });
    button.addEventListener('click', () => remove(id, name));
    li.append(name, button);
    return li;
  }));
}
function showPeople() {
  showList('members', team.saved.map((id) => [id, Object.values(names).find((p) => p.id === id)?.n || `User ${id}`]), 'badge',
    (id, name) => savePeople('team', team, (ids) => ids.filter((x) => x !== id), `Removed the badge from ${name}`));
  showList('people', Object.keys(passwords.saved).map((name) => [name, name]), 'password',
    (name) => savePeople('passwords', passwords, (all) => { const { [name]: gone, ...rest } = all; return rest; }, `Removed the password from ${name}`));
}
async function savePeople(form, store, change, done) {
  $(form).inert = true;
  if (form === 'passwords') $('made').hidden = true;
  $(`${form}-status`).textContent = 'Saving';
  try {
    await write(store, change, `${who}: update ${form}`);
    showPeople();
    $(`${form}-status`).textContent = done;
    return true;
  } catch (err) { $(`${form}-status`).textContent = err.message; } finally { $(form).inert = false; }
}
// Whoever has a password can get at the key inside it, so refuse a key that could also change the site itself.
async function keyIsLimited() {
  try {
    await github(`${SITE}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: '', encoding: 'utf-8' }) }); // changes nothing even if allowed
    return false;
  } catch (err) {
    if (err.status === 403 || err.status === 404) return true;
    throw err;
  }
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
    const typed = $('key').value.trim();
    key = '';
    try {
      const owner = /^(github_pat|gh[a-z])_/.test(typed);
      if (owner) {
        key = typed;
        const [me, repo] = await Promise.all([github('user'), github(DATA)]);
        if (me.login !== OWNER || !repo.permissions?.push) throw new Error('Only the owner uses a GitHub key. Ask the owner for a password');
        who = me.login;
      } else {
        const entry = await unlock((await load(passwords)).data, typed);
        if (!entry) throw new Error('Wrong password. Copy all of it, or ask the owner for a new one');
        ({ name: who, secret: key } = entry);
      }
      const local = (file) => fetch(file, { cache: 'no-cache' }).then((r) => r.json());
      const [valueFile, tagFile, list] = await Promise.all([load(values), load(tags), local('/items.json')]);
      if (owner) {
        const [teamFile, passwordFile, players] = await Promise.all([load(team), load(passwords), local('/names.json')]);
        team.saved = teamFile.data;
        passwords.saved = passwordFile.data;
        names = players;
        $('passwords').hidden = $('team').hidden = false;
        $('title').textContent = 'Owner panel';
        showPeople();
      }
      $('who').textContent = who;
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
    if (await savePeople('team', team, (ids) => [...new Set([...ids, player.id])], `${player.n} has the badge. Their profile updates in about five minutes`)) $('member').value = '';
  });
  $('passwords').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('person').value.trim();
    const status = $('passwords-status');
    $('made').hidden = true;
    if (!/^[A-Za-z][\w -]{0,19}$/.test(name)) { status.textContent = 'Use a name of up to 20 letters, numbers or spaces, starting with a letter'; return; }
    if (Object.hasOwn(passwords.saved, name) && !confirm(`${name} already has a password. Replace it with a new one?`)) return;
    status.textContent = 'Checking the key';
    try {
      if (!await keyIsLimited()) { status.textContent = 'Your key can also change the site itself, so it is not safe to share as a password. Make a key for only skidmons-team-values and unlock with that'; return; }
      const password = newPassword();
      const locked = await lock(key, password);
      if (!await savePeople('passwords', passwords, (all) => ({ ...all, [name]: locked }), `This is the password for ${name}. It is shown only once, so copy it now`)) return;
      $('password').textContent = password;
      $('made').hidden = false;
      $('person').value = '';
    } catch (err) { status.textContent = err.message; }
  });
  $('copy').addEventListener('click', () => navigator.clipboard.writeText($('password').textContent).then(() => { $('passwords-status').textContent = 'Copied. Send it in a private message'; }, () => { $('passwords-status').textContent = 'Could not copy. Select the password and copy it yourself'; }));
  $('search').addEventListener('input', showItems);
  $('undo').addEventListener('click', () => { values.edits.clear(); tags.edits.clear(); showItems(); showStatus(); });
  $('save').addEventListener('click', save);
  addEventListener('beforeunload', (e) => { if (changed()) e.preventDefault(); });
}
