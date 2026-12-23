import { el, api, svg, fmt, toast, action, dialog, form, userLink, badge } from './common.js';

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

const teamRow = (u) => el('tr', {}, el('td', { class: 'num' }, `#${u.rank}`), el('td', {}, userLink(u.id, u.username, u.is_verified, u.image_url && svg(u.image_url, 'sprite small'))),
  el('td', { class: 'right value' }, fmt(u.value)), el('td', { class: 'right rap' }, fmt(u.rap)),
  el('td', {}, el('div', { class: 'row' }, el('a', { class: 'button', href: `/player/${u.id}` }, 'Inspect profile'),
    el('button', { type: 'button', class: 'quiet', onclick: action(async () => { await api(`/admin/users/${u.id}/verified`, { verified: !u.is_verified }); render(); }) }, u.is_verified ? 'Remove verified' : 'Verify'))));

let sortBy = 'value';
async function render() {
  let team;
  try {
    [config, team] = await Promise.all([api('/admin/badges/config'), api(`/admin/value-team?sort=${sortBy}`)]);
  } catch (err) {
    view.replaceChildren(el('div', { class: 'panel empty' }, el('h1', {}, err.message), el('a', { class: 'button', href: '/' }, 'Go to the game')));
    return;
  }
  const sort = (label, key) => el('button', { type: 'button', 'aria-pressed': String(sortBy === key), onclick: () => { sortBy = key; render(); } }, label);
  const head = (...labels) => el('thead', {}, el('tr', {}, labels.map((l) => el('th', { class: ['Threshold', 'Value', 'RAP'].includes(l) && 'right' }, l))));
  view.replaceChildren(el('h1', {}, 'Badges & Value Settings'),
    el('section', { class: 'panel stack' },
      el('div', { class: 'spread' }, el('div', {}, el('h2', {}, 'Value Team'), el('p', { class: 'meta' }, 'Top 10 collectors')), el('div', { class: 'row' },
        el('div', { class: 'toggles', role: 'group', 'aria-label': 'Rank by' }, sort('Value', 'value'), sort('RAP', 'rap')),
        el('button', { type: 'button', onclick: action(async () => { const { updated } = await api('/admin/recalculate-values', {}); toast(`Recalculated ${fmt(updated)} collectors`); render(); }) }, 'Recalculate All Values & Ranks'))),
      el('div', { class: 'scroll' }, el('table', { class: 'board' }, head('Rank', 'Collector', 'Value', 'RAP', 'Actions'), el('tbody', {}, team.map(teamRow))))),
    el('section', { class: 'panel stack' },
      el('div', { class: 'spread' }, el('div', {}, el('h2', {}, 'Badges'), el('p', { class: 'meta' }, 'Changes apply to every profile at once')), el('button', { type: 'button', onclick: () => badgeDialog() }, 'Add a badge')),
      el('div', { class: 'scroll' }, el('table', { class: 'board' }, head('Badge', 'Code', 'Based on', 'Threshold', 'Color', 'Active', 'Actions'), el('tbody', {}, config.badges.map(badgeRow))))));
}
render();
