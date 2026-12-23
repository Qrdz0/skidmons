// Owner value panel. GitHub is the login: saving commits values.json, which needs write access to the repo.
// The key lives only in this module's memory and is only ever sent to api.github.com.
const FILE = 'https://api.github.com/repos/Qrdz0/skidmons/contents/values.json';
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
let values = {};
let items = [];
const edits = new Map(); // item id -> number, null (use RAP) or undefined (not a valid number)

async function github(options = {}) {
  let r;
  try {
    r = await fetch(FILE + (options.method ? '' : '?ref=main'), { ...options, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}` } });
  } catch { throw new Error('Could not reach GitHub. Check your connection and try again'); }
  if (r.ok) return r.json();
  if (r.status === 401) throw new Error('GitHub did not accept that key. It may be expired or cut off');
  if (r.status === 403 || r.status === 404) throw new Error('That key cannot edit Skidmons. It needs Contents set to Read and write on the skidmons repository');
  if (r.status === 409) throw new Error('Someone saved at the same moment. Press Save again');
  throw new Error(`GitHub answered with an error (${r.status}). Try again in a minute`);
}
const load = async () => { const file = await github(); return { sha: file.sha, values: JSON.parse(atob(file.content.replace(/\s/g, ''))) }; };

function row(item) {
  const li = document.createElement('li');
  const img = Object.assign(new Image(), { alt: '', loading: 'lazy', width: 48, height: 48, src: `https://www.roskid.xyz/asset-thumbnail/image?assetId=${Number(item.id)}&width=150&height=150&format=png` });
  const text = document.createElement('div');
  const name = Object.assign(document.createElement('strong'), { textContent: item.name || `Item ${item.id}` });
  text.append(name, Object.assign(document.createElement('small'), { textContent: `RAP ${fmt(item.rap)}` }));
  const saved = values[item.id] ?? null;
  const input = Object.assign(document.createElement('input'), { inputMode: 'numeric', autocomplete: 'off', placeholder: fmt(item.rap), ariaLabel: `Value of ${name.textContent}` });
  const current = edits.has(item.id) ? edits.get(item.id) : saved;
  input.value = current == null ? '' : fmt(current);
  input.addEventListener('input', () => {
    const value = parseValue(input.value);
    if (value === saved) edits.delete(item.id); else edits.set(item.id, value);
    input.setAttribute('aria-invalid', value === undefined);
    li.classList.toggle('changed', edits.has(item.id));
    showStatus();
  });
  li.classList.toggle('changed', edits.has(item.id));
  li.append(img, text, input);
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
  const bad = [...edits.values()].filter((v) => v === undefined).length;
  $('status').textContent = message ?? (bad ? 'Values must be whole numbers, like 1,200' : edits.size ? `${edits.size} unsaved ${edits.size === 1 ? 'change' : 'changes'}` : 'No changes');
  $('undo').disabled = !edits.size;
  $('save').disabled = !edits.size || bad > 0;
}

async function save() {
  const count = edits.size;
  $('editor').inert = true;
  showStatus('Saving');
  try {
    const latest = await load();
    const next = applyEdits(latest.values, edits);
    await github({ method: 'PUT', body: JSON.stringify({ branch: 'main', sha: latest.sha, message: `values: update ${count} ${count === 1 ? 'item' : 'items'}`, content: btoa(`${JSON.stringify(next, null, 1)}\n`) }) });
    values = next;
    edits.clear();
    showItems();
    showStatus('Saved. Items update in about a minute, ranks and totals in about five');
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
      const [file, list] = await Promise.all([load(), fetch('/items.json', { cache: 'no-cache' }).then((r) => r.json())]);
      values = file.values;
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
  $('search').addEventListener('input', showItems);
  $('undo').addEventListener('click', () => { edits.clear(); showItems(); showStatus(); });
  $('save').addEventListener('click', save);
  addEventListener('beforeunload', (e) => { if (edits.size) e.preventDefault(); });
}
