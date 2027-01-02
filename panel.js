// Value Team panel. The password server (panel-server/) checks every change, so this page decides nothing itself.
// The password lives only in this module's memory and is only ever sent to that server.
const SERVER = 'https://skidmons-panel.skidmons.workers.dev/';
const TAGS = { rare: 'Rare', projected: 'Projected' };
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');

// '' -> null (use RAP), '1,200' -> 1200, anything else that is not a whole number -> undefined
export function parseValue(text) {
  const clean = text.replace(/[,\s]/g, '');
  if (!clean) return null;
  return /^\d{1,12}$/.test(clean) ? Number(clean) : undefined;
}

let password = '';
let who = '';
let items = [];
let names = {}; // Roskid username -> { id, n }, owner only
// edits: item id -> new content, null to remove the entry, or undefined for a value that is not a valid number
const values = { saved: {}, edits: new Map() }; // { id: number }, missing = use RAP
const tags = { saved: {}, edits: new Map() };   // { id: ['rare', 'projected'] }
let team = [];   // [Roskid user id], owner only
let people = []; // [{ name, owner }], owner only
const changed = () => new Set([...values.edits.keys(), ...tags.edits.keys()]).size;

async function ask(action, body = {}) {
  let r;
  try {
    r = await fetch(SERVER + action, { method: 'POST', headers: { Authorization: `Bearer ${password}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  } catch { throw new Error('Could not reach the password server. Check your connection and try again'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `The password server had a problem (${r.status}). Try again in a minute`);
  return data;
}

// the server's 5-minute list, or the daily one when that is missing
function loadItems() {
  const from = (url) => fetch(url, { cache: 'no-cache' }).then((r) => r.json());
  return from(`${SERVER}items.json`).then((list) => (list.length ? list : Promise.reject())).catch(() => from('/items.json'));
}

function showList(list, entries, what, remove) {
  $(list).replaceChildren(...entries.map(([id, name, fixed]) => {
    const li = document.createElement('li');
    li.append(name);
    if (fixed) return li;
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: `Remove ${what}`, ariaLabel: `Remove ${what} from ${name}` });
    button.addEventListener('click', () => remove(id, name));
    li.append(button);
    return li;
  }));
}
function showPeople() {
  showList('members', team.map((id) => [id, Object.values(names).find((p) => p.id === id)?.n || `User ${id}`]), 'badge',
    (id, name) => savePeople('team', 'badge', { id, on: false }, `Removed the badge from ${name}`));
  showList('people', people.map((p) => [p.name, p.owner ? `${p.name} (you)` : p.name, p.owner]), 'password',
    (name) => savePeople('passwords', 'remove-password', { name }, `Removed the password from ${name}. It no longer works`));
}
async function savePeople(form, action, body, done) {
  $(form).inert = true;
  if (form === 'passwords') $('made').hidden = true;
  $(`${form}-status`).textContent = 'Saving';
  try {
    const data = await ask(action, body);
    team = data.team ?? team;
    people = data.people ?? people;
    showPeople();
    $(`${form}-status`).textContent = done;
    return data;
  } catch (err) { $(`${form}-status`).textContent = err.message; } finally { $(form).inert = false; }
}

function showFeedback({ feedback, feedbackCount }) {
  $('feedback-status').textContent = !feedbackCount ? 'No feedback yet' : feedbackCount > feedback.length ? `Newest ${feedback.length} of ${fmt(feedbackCount)} messages` : `${feedbackCount} ${feedbackCount === 1 ? 'message' : 'messages'}`;
  $('messages').replaceChildren(...feedback.map(({ n, name, text, at }) => {
    const li = document.createElement('li');
    const when = new Date(`${at.replace(' ', 'T')}Z`).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const from = name || 'No username';
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: 'Delete', ariaLabel: `Delete feedback from ${from}, ${when}` });
    button.addEventListener('click', async () => {
      if (!confirm('Delete this feedback? This cannot be undone.')) return;
      button.disabled = true;
      try { showFeedback(await ask('remove-feedback', { n })); } catch (err) { button.disabled = false; $('feedback-status').textContent = err.message; }
    });
    li.append(Object.assign(document.createElement('small'), { textContent: `${from}, ${when}` }), Object.assign(document.createElement('p'), { textContent: text }), button);
    return li;
  }));
}

function row(item) {
  const li = document.createElement('li');
  const img = Object.assign(new Image(), { alt: '', loading: 'lazy', width: 48, height: 48, src: `https://www.roskid.xyz/asset-thumbnail/image?assetId=${Number(item.id)}&width=150&height=150&format=png` });
  const text = document.createElement('div');
  const name = Object.assign(document.createElement('strong'), { textContent: item.name || `Item ${item.id}` });
  const rap = Object.assign(document.createElement('small'), { textContent: 'RAP ' });
  rap.append(Object.assign(document.createElement('span'), { className: 'rbx', textContent: fmt(item.rap) }));
  text.append(name, rap);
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
  $('why').hidden = !count;
  $('undo').disabled = !count;
  $('save').disabled = !count || bad > 0;
}

async function save() {
  $('editor').inert = true;
  showStatus('Saving');
  try {
    const data = await ask('save', { values: Object.fromEntries(values.edits), tags: Object.fromEntries([...tags.edits].map(([id, list]) => [id, list ?? []])), note: $('note').value });
    for (const store of [values, tags]) store.edits.clear();
    values.saved = data.values;
    tags.saved = data.tags;
    $('note').value = '';
    showItems();
    showStatus(`${data.discord === false ? 'Saved, but Discord did not take the post.' : data.discord ? 'Saved and posted to Discord.' : 'Saved.'} The site updates in about a minute`);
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
    password = $('key').value.replace(/[^a-z0-9]/gi, ''); // the server ignores dashes and spaces too
    try {
      const [me, list] = await Promise.all([ask('login'), loadItems()]);
      if (me.owner) {
        names = await fetch('/names.json', { cache: 'no-cache' }).then((r) => r.json());
        team = me.team;
        people = me.people;
        $('passwords').hidden = $('team').hidden = $('feedback').hidden = false;
        $('title').textContent = 'Owner panel';
        showPeople();
        showFeedback(me);
      }
      who = me.name;
      $('who').textContent = who;
      values.saved = me.values;
      tags.saved = me.tags;
      items = list;
      $('key').value = '';
      $('login').hidden = true;
      $('editor').hidden = false;
      showItems();
      showStatus();
      $('search').focus();
    } catch (err) {
      password = '';
      $('login-error').textContent = err.message;
    } finally { button.disabled = false; }
  });
  $('team').addEventListener('submit', async (e) => {
    e.preventDefault();
    const player = names[$('member').value.trim().toLowerCase()];
    if (!player?.id) { $('team-status').textContent = 'No Roskid player has that username. New accounts appear after the daily update'; return; }
    if (await savePeople('team', 'badge', { id: player.id, on: true }, `${player.n} has the badge. Their profile updates in about a minute`)) $('member').value = '';
  });
  $('passwords').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('person').value.trim();
    const known = people.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (known && !confirm(`${known.name} already has a password. Replace it with a new one?`)) return;
    const data = await savePeople('passwords', 'password', { name }, `This is the password for ${known?.name ?? name}. It is shown only once, so copy it now`);
    if (!data) return;
    if (known?.name === who) password = data.password; // you just replaced your own
    $('password').textContent = data.password;
    $('made').hidden = false;
    $('person').value = '';
  });
  $('copy').addEventListener('click', () => navigator.clipboard.writeText($('password').textContent).then(() => { $('passwords-status').textContent = 'Copied. Send it in a private message'; }, () => { $('passwords-status').textContent = 'Could not copy. Select the password and copy it yourself'; }));
  $('search').addEventListener('input', showItems);
  $('undo').addEventListener('click', () => { values.edits.clear(); tags.edits.clear(); $('note').value = ''; showItems(); showStatus(); });
  $('save').addEventListener('click', save);
  addEventListener('beforeunload', (e) => { if (changed()) e.preventDefault(); });
}
