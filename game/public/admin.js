import { el, api, svg, sprite, fmt, toast, action, dialog, form, userLink, rarity, tags, badge } from './common.js';

const view = document.getElementById('view');
let config = null;

const option = (value, label, selected) => el('option', { value, selected: value === selected }, label);
const KIND_LABELS = { value: 'Value', rap: 'RAP', collectibles: 'Collectibles', rank: 'Rank', verified: 'Verified', rarity: 'Rolled rarity' };

function badgeDialog(b = { code: '', label: '', kind: 'value', threshold: 1000, color: '#4a9eff', icon: 'chart' }) {
  const text = (label, props) => el('label', {}, label, el('input', { required: true, ...props }));
  const percent = el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'is_percent', checked: Boolean(b.is_percent) }), 'Count the threshold as a top percentage');
  const hint = el('p', { class: 'meta' });
  const kind = el('select', { name: 'kind' }, config.kinds.map((k) => option(k, KIND_LABELS[k], b.kind)));
  const threshold = text('Threshold', { name: 'threshold', type: 'number', min: 1, step: 1, value: b.threshold });
  const sync = () => {
    percent.hidden = kind.value !== 'rank';
    threshold.hidden = kind.value === 'verified';
    hint.textContent = {
      rank: 'Rank 10 means #10 or better. As a percentage, 10 means the top 10%',
      rarity: `Rarity goes from 1 to ${config.rarities.length}: ${config.rarities.join(', ')}`,
      verified: 'Earned by every verified collector',
    }[kind.value] ?? 'Earned at this number or higher';
  };
  kind.addEventListener('change', sync);
  sync();
  const box = dialog(b.id ? `Edit ${b.label}` : 'Add a badge', form([
    text('Label on the badge', { name: 'label', maxlength: 16, value: b.label }),
    text('Code, used internally', { name: 'code', pattern: '[a-z0-9_]{2,40}', title: 'Lowercase letters, numbers and underscores', value: b.code }),
    el('label', {}, 'Based on', kind), threshold, percent, hint,
    text('Color', { name: 'color', type: 'color', value: b.color }),
    el('label', {}, 'Icon', el('select', { name: 'icon' }, config.icons.map((i) => option(i, i[0].toUpperCase() + i.slice(1), b.icon)))),
  ], b.id ? 'Save badge' : 'Add badge', async (f) => {
    await api('/admin/badges/config', {
      id: b.id, label: f.label.value, code: f.code.value, kind: f.kind.value, threshold: f.kind.value === 'verified' ? 1 : Number(f.threshold.value),
      is_percent: f.is_percent.checked, color: f.color.value, icon: f.icon.value,
    });
    box.close(); toast('Saved. Every profile uses it now'); render();
  }));
}

function removeDialog(b) {
  const box = dialog(`Delete ${b.label}?`, [el('p', {}, `"${b.requirement}" disappears from every profile. Turn it off instead if you may want it back.`),
    el('div', { class: 'row' }, el('button', { type: 'button', class: 'danger', onclick: action(async () => { await api(`/admin/badges/config/${b.id}`, {}, 'DELETE'); box.close(); toast('Badge deleted'); render(); }) }, 'Delete badge'),
      el('button', { type: 'button', class: 'quiet', onclick: () => box.close() }, 'Keep it'))]);
}

const badgeRow = (b) => el('tr', {},
  el('td', {}, badge(b, !b.active)), el('td', {}, b.code), el('td', {}, KIND_LABELS[b.kind]), el('td', { class: 'right' }, b.kind === 'verified' ? '-' : `${fmt(b.threshold)}${b.is_percent ? '%' : ''}`),
  el('td', { class: 'num' }, b.color),
  el('td', {}, el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: Boolean(b.active), onchange: async (e) => {
    const active = e.target.checked;
    try { await api('/admin/badges/config', { id: b.id, active }); toast(`${b.label} is ${active ? 'on' : 'off'}`); } catch (err) { toast(err.message); }
    render();
  } }), 'Active')),
  el('td', {}, el('div', { class: 'row' }, el('button', { type: 'button', class: 'quiet', onclick: () => badgeDialog(b) }, 'Edit'), el('button', { type: 'button', class: 'danger', onclick: () => removeDialog(b) }, 'Delete'))));

// --- players ---

const TEAM_BADGES = { BADGE_ADMIN: 'Badge', SKIDMONS_OWNER: 'Skidmons Owner', VALUE_TEAM: 'Value Team' };
const number = (name, label, value, props = {}) => el('label', {}, label, el('input', { name, type: 'number', step: 1, required: true, value, ...props }));
const checkbox = (name, label, checked, props = {}) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name, checked: Boolean(checked), ...props }), label);

function playerDialog(u) {
  const box = dialog(`Edit ${u.username}`, form([
    el('div', { class: 'pair' }, number('value', 'Value', u.value), number('rap', 'RAP', u.rap)),
    el('p', { class: 'meta' }, 'Any whole number, also below zero. Later rolls and trades still add to it. Recalculating goes back to what the vault is worth'),
    checkbox('verified', 'Verified collector', u.is_verified),
    el('fieldset', {}, el('legend', {}, 'Team badges'),
      Object.entries(TEAM_BADGES).map(([code, label]) => checkbox(code, label, u.admin_badges.includes(code), { disabled: Boolean(u.is_tracked) })),
      el('p', { class: 'meta' }, u.is_tracked ? 'This player has not joined yet, so they cannot hold a team badge' : 'Each of these opens this whole panel, including giving badges to others')),
  ], 'Save player', async (f) => {
    const [value, rap] = [Number(f.value.value), Number(f.rap.value)];
    // Only what changed: sending untouched totals would pin them as set by hand.
    if (value !== u.value || rap !== u.rap) { await api(`/admin/player/${u.id}/set-value`, { value, rap }); Object.assign(u, { value, rap }); }
    if (f.verified.checked !== Boolean(u.is_verified)) { await api(`/admin/users/${u.id}/verified`, { verified: f.verified.checked }); u.is_verified = f.verified.checked; }
    for (const code of Object.keys(TEAM_BADGES)) {
      const enabled = f[code].checked;
      if (enabled !== u.admin_badges.includes(code)) u.admin_badges = (await api(`/admin/player/${u.id}/badges`, { badge_code: code, enabled })).admin_badges;
    }
    box.close(); toast(`${u.username} saved`); render();
  }));
}

const playerRow = (u) => el('li', { class: 'edit-row' },
  el('div', { class: 'grow' }, userLink(u.id, u.username, u.is_verified, svg(u.image_url ?? '/sprites.svg#emblem', 'sprite small')),
    el('p', { class: 'num' }, el('span', { class: 'value' }, `Value ${fmt(u.value)}`), ', ', el('span', { class: 'rap' }, `RAP ${fmt(u.rap)}`)),
    el('p', { class: 'meta' }, [`${fmt(u.collectibles)} Skidmons`, u.is_manual && 'Totals set by hand', u.is_tracked && 'Not joined yet', ...u.admin_badges.map((c) => TEAM_BADGES[c])].filter(Boolean).join(', '))),
  el('button', { type: 'button', class: 'quiet', 'aria-label': `Edit ${u.username}`, onclick: () => playerDialog(u) }, 'Edit'));

let query = '';
let sortBy = 'value';
async function playersTab() {
  const list = el('ul', { class: 'list' });
  const status = el('p', { class: 'meta', role: 'status' });
  let latest = 0;
  let timer = 0;
  async function load() {
    const mine = ++latest; // answers can arrive out of order; only the newest search may draw
    const players = await api(`/admin/players?sort=${sortBy}&q=${encodeURIComponent(query)}`);
    if (mine !== latest) return;
    status.textContent = players.length === 50 ? 'Showing the first 50. Search to find anyone else' : players.length ? `${fmt(players.length)} found` : 'No player matches that name';
    list.replaceChildren(...players.map(playerRow));
  }
  const input = el('input', { type: 'search', value: query, maxlength: 20, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', oninput: () => {
    query = input.value.trim();
    clearTimeout(timer);
    timer = setTimeout(() => load().catch((err) => { status.textContent = err.message; }), 200);
  } });
  const sort = (label, key) => el('button', { type: 'button', 'aria-pressed': String(sortBy === key), onclick: () => { sortBy = key; render(); } }, label);
  await load();
  return [el('div', { class: 'spread' }, el('h2', {}, 'Players'), el('div', { class: 'toggles', role: 'group', 'aria-label': 'Sort by' }, sort('Value', 'value'), sort('RAP', 'rap'))),
    el('label', {}, 'Search by username', input), status, list];
}

// --- Skidmons ---

function skidmonDialog(s, rarities) {
  const price = { min: -1e12, max: 1e12 };
  const box = dialog(`Edit ${s.name}`, form([
    el('div', { class: 'pair' }, number('base_value', 'Value', s.base_value, price), number('rap_value', 'RAP', s.rap_value, price)),
    el('p', { class: 'meta' }, 'Everyone who owns one gets the new price at once. At zero or below it cannot be bought'),
    checkbox('is_rare', 'Rare', s.is_rare), checkbox('is_projected', 'Projected, the price looks pushed up', s.is_projected),
    el('label', {}, 'Rarity', el('select', { name: 'rarity' }, rarities.map((r) => option(r, r, s.rarity)))),
    number('drop_weight', 'Drop weight', s.drop_weight, { min: 0, max: 1e6 }),
    el('p', { class: 'meta' }, 'How often it rolls compared with others of the same rarity. 2 is twice as often as 1, and 0 never rolls'),
  ], 'Save Skidmon', async (f) => {
    await api(`/admin/skidmon/${s.id}`, {
      base_value: Number(f.base_value.value), rap_value: Number(f.rap_value.value), rarity: f.rarity.value,
      is_rare: f.is_rare.checked, is_projected: f.is_projected.checked, drop_weight: Number(f.drop_weight.value),
    });
    box.close(); toast(`${s.name} saved`); render();
  }));
}

async function skidmonsTab() {
  const { rarities, skidmons } = await api('/admin/skidmons');
  return [el('h2', {}, 'Skidmons'), el('ul', { class: 'list' }, skidmons.map((s) => el('li', { class: 'edit-row' }, sprite(s, 'small'),
    el('div', { class: 'grow' }, el('div', { class: 'row' }, el('strong', {}, s.name), rarity(s.rarity), tags(s)),
      el('p', { class: 'num' }, el('span', { class: 'value' }, `Value ${fmt(s.base_value)}`), ', ', el('span', { class: 'rap' }, `RAP ${fmt(s.rap_value)}`)),
      s.drop_weight !== 1 && el('p', { class: 'meta' }, s.drop_weight ? `Drop weight ${fmt(s.drop_weight)}` : 'Never rolls')),
    el('button', { type: 'button', class: 'quiet', 'aria-label': `Edit ${s.name}`, onclick: () => skidmonDialog(s, rarities) }, 'Edit'))))];
}

// --- badges and recalculate ---

async function badgesTab() {
  config = await api('/admin/badges/config');
  const head = ['Badge', 'Code', 'Based on', 'Threshold', 'Color', 'Active', 'Actions'];
  return [el('div', { class: 'spread' }, el('div', {}, el('h2', {}, 'Badges and thresholds'), el('p', { class: 'meta' }, 'Changes apply to every profile at once')), el('button', { type: 'button', onclick: () => badgeDialog() }, 'Add a badge')),
    el('div', { class: 'scroll' }, el('table', { class: 'board' }, el('thead', {}, el('tr', {}, head.map((l) => el('th', { class: l === 'Threshold' && 'right' }, l)))), el('tbody', {}, config.badges.map(badgeRow))))];
}

function recalculateDialog() {
  const box = dialog('Recalculate all players?', [el('p', {}, 'Every total goes back to what the vault is worth. Values and RAP set by hand are lost.'),
    el('div', { class: 'row' }, el('button', { type: 'button', onclick: action(async () => { const { updated } = await api('/admin/recalculate-values', {}); box.close(); toast(`Recalculated ${fmt(updated)} players`); }) }, 'Recalculate all'),
      el('button', { type: 'button', class: 'quiet', onclick: () => box.close() }, 'Cancel'))]);
}
const recalculateTab = () => [el('h2', {}, 'Recalculate all'),
  el('p', { class: 'sub' }, 'Adds up every vault again, refreshes ranks and saves a point on each history graph. Totals set by hand go back to the vault total'),
  el('div', {}, el('button', { type: 'button', onclick: recalculateDialog }, 'Recalculate all'))];

// --- tabs ---

const TABS = { players: ['Players', playersTab], skidmons: ['Skidmons', skidmonsTab], badges: ['Badges', badgesTab], recalculate: ['Recalculate', recalculateTab] };
let turn = 0;

async function render() {
  const mine = ++turn; // a slow tab must not replace the one opened after it
  const current = Object.hasOwn(TABS, location.hash.slice(1)) ? location.hash.slice(1) : 'players';
  let content;
  try {
    await api('/admin/me');
    content = await TABS[current][1]();
  } catch (err) {
    if (mine !== turn) return;
    view.replaceChildren(el('div', { class: 'panel empty' }, el('h1', {}, err.status === 403 ? 'Access denied' : 'Could not load the panel'),
      el('p', {}, err.status === 403 ? 'This page is for the Skidmons team' : err.message),
      err.status === 403 ? el('a', { class: 'button', href: '/players' }, 'Go to players') : el('button', { type: 'button', onclick: render }, 'Try again')));
    return;
  }
  if (mine !== turn) return;
  view.replaceChildren(el('h1', {}, 'Admin'),
    el('nav', { class: 'tabs', 'aria-label': 'Admin sections' }, Object.entries(TABS).map(([key, [label]]) => el('a', { href: `#${key}`, 'aria-current': key === current && 'page' }, label))),
    el('section', { class: 'panel stack' }, content));
}
addEventListener('hashchange', () => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); render(); });
render();
