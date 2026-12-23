import { el, api, svg, icon, sprite, showcaseImage, fmt, utc, day, ago, count, names, toast, action, dialog, form, verifiedMark, userLink, rarity, tags, flagClass, badge } from './common.js';
import { historyChart } from './chart.js';

const view = document.getElementById('view');
const account = document.getElementById('account');
const menu = document.getElementById('menu');
let me = null;
let indexData = null;
const loadIndex = async (fresh = false) => (indexData = (!fresh && indexData) || await api('/index'));

// --- account ---

function setMe(user) {
  me = user;
  account.replaceChildren(...(me
    ? [el('span', { class: 'meta num wide-text' }, `${fmt(me.shards)} shards`), userLink(me.id, el('span', { class: 'me' }, me.username), me.is_verified, svg(me.image_url ?? '/sprites.svg#emblem', 'sprite small'))]
    : [el('button', { class: 'quiet', type: 'button', onclick: () => authDialog('login') }, 'Log in'),
      el('button', { class: 'wide-text', type: 'button', onclick: () => authDialog('register') }, 'Join')]));
  const link = (href, label) => el('a', { href }, label);
  const nav = document.querySelector('.nav');
  nav.querySelector('[href="/admin"]')?.remove();
  if (me?.admin_badges.length) nav.append(link('/admin', 'Admin'));
  menu.replaceChildren(
    el('div', { class: 'narrow-text' }, [...document.querySelectorAll('.nav a')].map((a) => a.cloneNode(true))),
    link('/feed', 'Feed'),
    me ? '' : el('button', { type: 'button', onclick: () => authDialog('register') }, 'Join'),
    me ? el('button', { type: 'button', onclick: () => editProfile(me) }, 'Settings') : '',
    link('/terms', 'Terms'), link('/privacy', 'Privacy'),
    me ? el('button', { type: 'button', onclick: action(async () => { await api('/logout', {}); setMe(null); route(); }) }, 'Log out') : '');
}
menu.addEventListener('click', (e) => { if (e.target.closest('a, button')) menu.hidePopover(); });

const field = (label, props, tag = 'input') => el('label', {}, label, el(tag, { required: true, ...props }));

function authDialog(mode, reason) {
  const joining = mode === 'register';
  const box = dialog(joining ? 'Join Skidmons' : 'Log in', [
    reason && el('p', { class: 'sub' }, reason),
    form([
      field('Username', { name: 'username', autocomplete: 'username', minlength: joining && 3, maxlength: 20, autocapitalize: 'none' }),
      field(joining ? 'Password, 8 characters or more' : 'Password', { name: 'password', type: 'password', autocomplete: joining ? 'new-password' : 'current-password', minlength: joining && 8, maxlength: 128 }),
      joining && el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'terms', required: true }),
        el('span', {}, 'I agree to the ', el('a', { href: '/privacy', target: '_blank' }, 'Privacy Policy'), ' and ', el('a', { href: '/terms', target: '_blank' }, 'Terms'))),
    ], joining ? 'Create account' : 'Log in', async (f) => {
      setMe(await api(`/${mode}`, { username: f.username.value, password: f.password.value, accept_terms: f.terms?.checked }));
      box.close();
      route();
    }),
    el('button', { class: 'quiet', type: 'button', onclick: () => { box.close(); authDialog(joining ? 'login' : 'register', reason); } },
      joining ? 'I already have an account' : 'I need an account'),
  ]);
}

function needLogin(reason) {
  if (me) return false;
  authDialog('login', reason);
  return true;
}

function editProfile(user) {
  const bio = field('About you', { name: 'bio', maxlength: 200, rows: 3, required: false }, 'textarea');
  bio.lastChild.value = user.bio;
  const box = dialog('Edit profile', [
    form([field('Username', { name: 'username', value: user.username, minlength: 3, maxlength: 20 }), bio,
      el('p', { class: 'meta' }, 'Your old username stays visible under Previous names')],
    'Save profile', async (f) => { setMe(await api('/profile', { username: f.username.value, bio: f.bio.value })); box.close(); route(); }),
    el('button', { class: 'danger', type: 'button', onclick: () => { box.close(); deleteAccount(); } }, 'Delete account'),
  ]);
}

function deleteAccount() {
  const box = dialog('Delete account', [
    el('p', {}, 'This removes your profile, vault, trades and history for good. It cannot be undone.'),
    form([field('Your password', { name: 'password', type: 'password', autocomplete: 'current-password' })], 'Delete everything', async (f) => {
      await api('/account/delete', { password: f.password.value });
      box.close(); setMe(null); go('/');
    }),
  ]);
}

// --- roll ---

async function rollPage() {
  const data = await loadIndex();
  const pull = el('section', { class: 'pull', 'aria-live': 'polite' },
    el('div', { class: 'lineup' }, data.skidmons.map((s) => sprite(s))),
    el('p', { class: 'sub' }, '12 creatures. Every copy gets its own serial number'));

  const daily = el('button', { class: 'quiet', type: 'button', onclick: action(async () => {
    setMe(await api('/daily', {}));
    showBalance();
    toast(`${fmt(data.daily_shards)} shards added`);
    daily.hidden = true;
  }) }, `Claim ${fmt(data.daily_shards)} daily shards`);
  daily.hidden = !me?.daily_ready;
  const balance = el('p', { class: 'sub num', hidden: !me }, `You have ${fmt(me?.shards ?? 0)} shards`);
  const showBalance = () => { balance.textContent = `You have ${fmt(me.shards)} shards`; };

  const roll = el('button', { type: 'button', onclick: action(async () => {
    if (needLogin('Log in or join to roll. New accounts start with 1,000 shards')) return;
    const r = await api('/roll', {});
    setMe(r.me);
    showBalance();
    pull.style.setProperty('--c', r.skidmon.color);
    pull.replaceChildren(sprite(r.skidmon), el('h2', {}, r.skidmon.name), el('p', { class: 'row' }, rarity(r.skidmon.rarity), tags(r.skidmon), el('span', { class: 'serial' }, `#${r.serial}`)),
      el('p', { class: 'sub' }, r.skidmon.description), el('p', { class: 'num' }, `Value ${fmt(r.skidmon.base_value)}, RAP ${fmt(r.skidmon.rap_value)}`));
  }) }, `Roll for ${data.roll_cost} shards`);

  return ['Roll', el('h1', {}, 'Roll a Skidmon'),
    el('div', { class: 'machine' }, pull, el('div', { class: 'stack' }, balance, roll, daily,
      el('section', { class: 'panel' }, el('h2', {}, 'Odds per roll'),
        el('ul', { class: 'list' }, data.odds.map((o) => el('li', { class: 'spread' }, rarity(o.rarity), el('span', { class: 'num' }, `${o.percent}%`)))))))];
}

// --- index ---

async function indexPage() {
  const data = await loadIndex(true);
  return ['Index', el('h1', {}, 'Skidmon index'), el('p', { class: 'sub' }, 'Pick a creature to see who owns it. Value is the shop price, RAP is the typical trade price'),
    el('div', { class: 'vault' }, data.skidmons.map((s) => el('button', { type: 'button', class: `creature${flagClass(s)}`, onclick: () => ownersDialog(s) },
      sprite(s), el('h3', {}, s.name), rarity(s.rarity), tagRow(s), priceList(s), el('span', { class: 'meta' }, `${fmt(s.existing)} in circulation`))))];
}

const tagRow = (s) => (flagClass(s) ? el('span', { class: 'tags' }, tags(s)) : null);
const priceList = (s) => el('dl', {}, el('dt', {}, 'Value'), el('dd', { class: 'value' }, fmt(s.base_value)), el('dt', {}, 'RAP'), el('dd', { class: 'rap' }, fmt(s.rap_value)));

async function ownersDialog(s) {
  const list = el('div', {}, el('p', { class: 'sub' }, 'Loading owners'));
  const box = dialog(s.name, [
    el('div', { class: 'showcase', tint: s.color }, sprite(s)),
    el('p', {}, s.description),
    tagRow(s),
    priceList(s),
    s.base_value < 1 ? el('p', { class: 'sub' }, 'Not for sale right now') : el('button', { type: 'button', onclick: action(async () => {
      if (needLogin(`Log in to buy ${s.name}`)) return;
      const r = await api('/buy', { skidmon_id: s.id });
      setMe(r.me); box.close(); toast(`${s.name} #${r.serial} is in your vault`); route();
    }) }, `Buy a new copy for ${fmt(s.base_value)} shards`),
    el('h3', {}, 'Owners'), list,
  ]);
  try {
    const owners = await api(`/index/${s.id}/owners`);
    list.replaceChildren(owners.length
      ? el('ul', { class: 'list' }, owners.map((o) => el('li', {}, el('span', { class: 'grow' }, userLink(o.id, o.username, o.is_verified)), el('span', { class: 'meta num' }, o.copies === 1 ? '1 copy' : `${fmt(o.copies)} copies`), el('span', { class: 'serial' }, `#${o.lowest_serial}`))))
      : el('p', { class: 'sub' }, 'Nobody owns one yet'));
  } catch (err) { list.replaceChildren(el('p', { class: 'error' }, err.message)); }
}

// --- player lookup ---

function playerCard(u) {
  return el('a', { class: 'player-card', href: `/player/${u.id}` },
    el('span', { class: 'player-name' }, u.username, u.is_verified ? verifiedMark() : null),
    el('span', { class: 'showcase' }, showcaseImage(u.image_url)));
}

function lookupPage() {
  const status = el('p', { class: 'sub center', role: 'status' });
  const grid = el('div', { class: 'players' });
  const input = el('input', { type: 'text', class: 'search-input', 'aria-label': 'Search collectors', placeholder: 'Search collectors...', maxlength: 20, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'search' });
  const clear = el('button', { type: 'button', class: 'search-clear', 'aria-label': 'Clear search', onclick: () => { input.value = ''; run(); input.focus(); } }, icon('close'));
  let timer = 0;
  let latest = 0;

  async function run() {
    clearTimeout(timer);
    const mine = ++latest; // answers can arrive out of order; only the newest search may draw
    const q = input.value.trim();
    clear.hidden = !input.value;
    history.replaceState(null, '', location.pathname + (q ? `?q=${encodeURIComponent(q)}` : '')); // so Back returns to these results
    if (!q) { status.textContent = 'Type a username to find a collector'; return grid.replaceChildren(); }
    status.textContent = 'Searching';
    let found = [];
    let message;
    try {
      found = await api(`/users/search?q=${encodeURIComponent(q)}`);
      message = found.length === 24 ? 'Showing the first 24. Type more to narrow it down' : found.length ? `${count(found.length, 'collector')} found` : `No collector matches "${q}"`;
    } catch (err) { message = err.message; }
    if (mine !== latest) return;
    status.textContent = message;
    grid.replaceChildren(...found.map(playerCard));
  }
  input.addEventListener('input', () => {
    clear.hidden = !input.value;
    clearTimeout(timer);
    timer = setTimeout(() => input.isConnected && run(), 200);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  input.value = new URLSearchParams(location.search).get('q') ?? '';
  run();
  if (matchMedia('(hover: hover)').matches) requestAnimationFrame(() => input.focus()); // not on phones: the keyboard would cover the page

  return ['Player search', el('h1', { class: 'sr-only' }, 'Player search'), el('div', { class: 'search' }, input, clear), status, grid,
    el('div', { class: 'missing' }, el('p', { class: 'meta' }, "Can't find your player?"), el('button', { type: 'button', class: 'quiet pill', onclick: () => addPlayerDialog(input.value.trim()) }, 'Add Player'))];
}

function addPlayerDialog(username) {
  if (needLogin('Log in to add a player')) return;
  const box = dialog('Add Player', form([
    el('p', { class: 'sub' }, 'Adds a page for a collector who has not joined yet. They can claim it by registering with that username'),
    field('Username', { name: 'username', value: username, pattern: '[A-Za-z0-9_]{3,20}', title: '3 to 20 letters, numbers or underscores', maxlength: 20, autocapitalize: 'none', autocomplete: 'off' }),
  ], 'Add Player', async (f) => {
    const { id, created } = await api('/players/add', { username: f.username.value });
    go(`/player/${id}`);
    toast(created ? 'Player added' : 'That player is already here');
  }));
}

// --- leaderboard and feed ---

async function leaderboardPage() {
  const byRap = new URLSearchParams(location.search).get('sort') === 'rap';
  const rows = await api(`/leaderboard/value${byRap ? '?sort=rap' : ''}`);
  const sort = (label, rap) => el('button', { type: 'button', 'aria-pressed': String(rap === byRap), onclick: () => go(rap ? '/leaderboard?sort=rap' : '/leaderboard') }, label);
  return ['Players', el('div', { class: 'spread' }, el('h1', {}, 'Top players'), el('div', { class: 'toggles', role: 'group', 'aria-label': 'Rank by' }, sort('Value', false), sort('RAP', true))),
    el('section', { class: 'panel' }, rows.length ? boardTable(rows) : el('p', { class: 'empty' }, 'No collectors yet'))];
}

function boardTable(rows) {
  return el('div', { class: 'scroll' }, el('table', { class: 'board' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Rank'), el('th', {}, 'Collector'), el('th', { class: 'right' }, 'Value'), el('th', { class: 'right' }, 'RAP'), el('th', { class: 'right wide-only' }, 'Skidmons'))),
    el('tbody', {}, rows.map((r) => el('tr', {}, el('td', { class: 'num' }, `#${r.rank}`),
      el('td', {}, userLink(r.id, r.username, r.is_verified, r.image_url && svg(r.image_url, 'sprite small'))),
      el('td', { class: 'right value' }, fmt(r.value)), el('td', { class: 'right rap' }, fmt(r.rap)), el('td', { class: 'right wide-only' }, fmt(r.collectibles)))))));
}

async function feedPage() {
  const events = await api('/feed');
  const line = (e) => {
    const who = userLink(e.user_id, e.username, e.is_verified);
    if (e.kind === 'join') return [who, ' joined'];
    if (e.kind === 'trade') return [who, ' traded with ', userLink(e.other_id, e.other_username, e.other_verified)];
    return [who, ` rolled ${e.name} `, rarity(e.rarity)];
  };
  return ['Feed', el('h1', {}, 'Feed'), el('p', { class: 'sub' }, 'Trades, new collectors and every roll above Common'),
    el('section', { class: 'panel' }, events.length
      ? el('ul', { class: 'list' }, events.map((e) => el('li', {}, e.image_url && sprite(e, 'small'), el('div', { class: 'grow' }, line(e)), el('span', { class: 'meta' }, ago(e.created_at)))))
      : el('p', { class: 'empty' }, 'Nothing has happened yet'))];
}

// --- trades ---

const itemChips = (items) => el('div', { class: 'items' }, items.map((i) => el('span', { class: `item${flagClass(i)}` }, sprite(i, 'small'), i.name, tags(i), i.serial && el('span', { class: 'serial' }, `#${i.serial}`))));
const total = (items) => items.reduce((sum, i) => sum + i.base_value, 0);

function offerCard(t) {
  const incoming = t.receiver_id === me.id;
  const [get, give] = incoming ? [t.sender_items, t.receiver_items] : [t.receiver_items, t.sender_items];
  const act = (label, name, props = {}) => el('button', { type: 'button', ...props, onclick: action(async () => {
    await api(`/trades/${t.id}/${name}`, {});
    toast({ accept: 'Trade complete', decline: 'Offer declined', cancel: 'Offer cancelled' }[name]);
    setMe(await api('/me')); route();
  }) }, label);
  return el('article', { class: 'panel stack' },
    el('div', { class: 'spread' }, el('div', {}, incoming ? 'From ' : 'To ', incoming ? userLink(t.sender_id, t.sender_name, t.sender_verified) : userLink(t.receiver_id, t.receiver_name, t.receiver_verified)), el('span', { class: 'meta' }, ago(t.created_at))),
    el('div', { class: 'offer' },
      el('div', { class: 'stack' }, el('h3', {}, `You give, ${fmt(total(give))} value`), itemChips(give)),
      el('div', { class: 'stack' }, el('h3', {}, `You get, ${fmt(total(get))} value`), itemChips(get))),
    t.stale && el('p', { class: 'error' }, 'Something in this offer was sold or traded, so it can no longer go through'),
    el('div', { class: 'row' }, incoming ? [!t.stale && act('Accept trade', 'accept'), act('Decline', 'decline', { class: 'quiet' })] : act('Cancel offer', 'cancel', { class: 'quiet' })));
}

function adCard(ad) {
  const mine = ad.user_id === me?.id;
  return el('article', { class: 'panel stack' },
    el('div', { class: 'spread' }, userLink(ad.user_id, ad.username, ad.is_verified), el('span', { class: 'meta' }, ago(ad.created_at))),
    el('div', { class: 'offer' },
      el('div', { class: 'stack' }, el('h3', {}, `Offers, ${fmt(total(ad.offer_items))} value`), itemChips(ad.offer_items)),
      el('div', { class: 'stack' }, el('h3', {}, 'Wants any of'), itemChips(ad.want_skidmons))),
    el('div', { class: 'row' }, mine
      ? el('button', { type: 'button', class: 'quiet', onclick: action(async () => { await api(`/trade-ads/${ad.id}/close`, {}); toast('Ad closed'); closeDialogs(); route(); }) }, 'Close ad')
      : el('button', { type: 'button', onclick: action(() => tradeDialog(ad.user_id, ad.username, ad.offer_items.map((i) => i.id))) }, 'Make an offer')));
}

async function tradesPage() {
  if (!me) return ['Trading', el('div', { class: 'panel empty' }, el('h1', {}, 'Log in to see your trades'), el('button', { type: 'button', onclick: () => authDialog('login') }, 'Log in'))];
  const offers = await api('/trades');
  const incoming = offers.filter((t) => t.receiver_id === me.id);
  const outgoing = offers.filter((t) => t.sender_id === me.id);
  const group = (title, list, card, none) => el('section', { class: 'stack' }, el('h2', {}, title), list.length ? list.map(card) : el('p', { class: 'panel sub' }, none));
  return ['Trading', el('h1', {}, 'Your trades'),
    group('Offers for you', incoming, offerCard, 'No offers waiting for you'),
    group('Offers you sent', outgoing, offerCard, 'You have no open offers. Find a collector and press Send Trade on their profile')];
}

async function tradeAdsPage() {
  const ads = await api('/trade-ads');
  return ['Trade ads', el('div', { class: 'spread' }, el('h1', {}, 'Trade ads'), el('button', { type: 'button', onclick: action(newAdDialog) }, 'Post a trade ad')),
    ads.length ? ads.map(adCard) : el('p', { class: 'panel sub' }, 'No trade ads yet. Post one to say what you have and what you want')].flat();
}

// Pick copies per species. The highest serials go first, so low numbers are kept back.
function picker(vault, preselected = []) {
  const picked = new Map(vault.map((s) => [s.id, preselected.filter((id) => s.copies.some((c) => c.id === id))]));
  const sum = el('p', { class: 'meta num', 'aria-live': 'polite' });
  const all = () => [...picked.values()].flat();
  const update = () => { sum.textContent = `${names(all().length)} picked, ${fmt(vault.reduce((t, s) => t + s.base_value * picked.get(s.id).length, 0))} value`; };
  const rows = vault.map((s) => {
    const out = el('output', { 'aria-label': `${s.name} picked` });
    const show = () => { out.textContent = picked.get(s.id).length; update(); };
    const step = (label, fn) => el('button', { type: 'button', class: 'quiet icon-button', 'aria-label': `${label} ${s.name}`, onclick: () => { fn(picked.get(s.id)); show(); } }, label === 'Add' ? '+' : '\u2212');
    show();
    return el('li', {}, sprite(s, 'small'), el('span', { class: 'grow' }, el('span', { class: 'row' }, s.name, tags(s)), el('span', { class: 'meta num' }, `${fmt(s.base_value)} value, ${fmt(s.copies.length)} owned`)),
      el('span', { class: 'step' }, step('Remove', (p) => p.pop()), out, step('Add', (p) => {
        const next = s.copies.findLast((c) => !p.includes(c.id));
        if (all().length >= 10) toast('10 Skidmons is the limit per side'); else if (next) p.push(next.id);
      })));
  });
  update();
  return { node: vault.length ? el('div', {}, sum, el('ul', { class: 'list' }, rows)) : el('p', { class: 'sub' }, 'This vault is empty'), all };
}

async function tradeDialog(userId, username, wanted = []) {
  if (needLogin(`Log in to trade with ${username}`)) return;
  const [mine, theirs] = await Promise.all([api(`/user/${me.id}/inventory`), api(`/user/${userId}/inventory`)]);
  closeDialogs();
  const [give, get] = [picker(mine), picker(theirs, wanted)];
  const box = dialog(`Trade with ${username}`, form([
    el('div', { class: 'pickers' }, el('section', {}, el('h3', {}, 'You give'), give.node), el('section', {}, el('h3', {}, `You get from ${username}`), get.node)),
  ], 'Send trade', async () => {
    if (!give.all().length || !get.all().length) throw new Error('Pick at least one Skidmon on each side');
    await api('/trades', { receiver_id: userId, sender_items: give.all(), receiver_items: get.all() });
    box.close(); toast(`Offer sent to ${username}`); if (location.pathname === '/trades') route();
  }), true);
}

async function newAdDialog() {
  if (needLogin('Log in to post a trade ad')) return;
  const [mine, data] = await Promise.all([api(`/user/${me.id}/inventory`), loadIndex()]);
  const give = picker(mine);
  const box = dialog('Post a trade ad', form([
    el('div', { class: 'pickers' }, el('section', {}, el('h3', {}, 'You offer'), give.node),
      el('section', {}, el('h3', {}, 'You want any of, up to 5'), data.skidmons.map((s) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'want', value: s.id }), sprite(s, 'small'), s.name, tags(s))))),
  ], 'Post ad', async (f) => {
    await api('/trade-ads', { offer_items: give.all(), want_skidmons: [...f.want].filter((c) => c.checked).map((c) => Number(c.value)) });
    box.close(); toast('Trade ad posted'); route();
  }), true);
}

// --- collector profile ---

const RANGES = { '1w': 7, '1m': 30, '3m': 90, All: null };

function historyPanel(history, user) {
  const points = history.map((h) => ({ ...h, t: utc(h.recorded_at).getTime() }));
  if (!points.length) return el('section', { class: 'panel graph empty', 'aria-label': 'Value history' }, el('p', {}, 'No history yet'), el('p', { class: 'meta' }, `The graph starts once ${user.username} joins and rolls a Skidmon`));
  const chart = historyChart(points);
  const label = el('span', { class: 'meta' });
  const buttons = Object.entries(RANGES).map(([name, days]) => el('button', { type: 'button', onclick: (e) => pick(e.currentTarget, days) }, name));
  function pick(button, days) {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    const now = Date.now();
    const from = days ? now - days * 864e5 : points[0].t;
    label.textContent = `${day(new Date(from))} \u2013 ${day(new Date(now))}`;
    chart.setRange(from, now);
  }
  pick(buttons.at(-1), null);
  return el('section', { class: 'panel graph', 'aria-label': 'Value history' },
    el('div', { class: 'spread' }, el('div', { class: 'toggles', role: 'group', 'aria-label': 'Time range' }, buttons), label), chart.plot, chart.legend);
}

function historyDialog(username, history) {
  const newest = [...history].reverse();
  const change = (i, key) => {
    const diff = newest[i][key] - (newest[i + 1]?.[key] ?? 0);
    return diff ? el('span', { class: diff > 0 ? 'up' : 'down' }, ` ${diff > 0 ? '+' : '\u2212'}${fmt(Math.abs(diff))}`) : null;
  };
  dialog(`${username}'s history`, el('div', { class: 'scroll' }, el('table', { class: 'board' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Date'), el('th', { class: 'right' }, 'Value'), el('th', { class: 'right' }, 'RAP'), el('th', { class: 'right' }, 'Skidmons'))),
    el('tbody', {}, newest.slice(0, 200).map((h, i) => el('tr', {}, el('td', { class: 'num' }, utc(h.recorded_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })),
      el('td', { class: 'right' }, fmt(h.value), change(i, 'value')), el('td', { class: 'right' }, fmt(h.rap), change(i, 'rap')), el('td', { class: 'right' }, fmt(h.collectibles))))))), true);
}

async function adsDialog(user) {
  const ads = await api(`/trade-ads?user=${user.id}`);
  dialog(`${user.username}'s trade ads`, ads.length ? ads.map(adCard) : el('p', { class: 'sub' }, 'No open trade ads'), true);
}

function badgesDialog(user, all) {
  const list = (title, items, locked) => items.length > 0 && el('section', {}, el('h3', {}, `${title}, ${items.length}`),
    el('ul', { class: 'badge-list' }, items.map((b) => el('li', {}, badge(b, locked), el('span', {}, b.requirement)))));
  dialog(`${user.username}'s badges`, [list('Earned', all.filter((b) => b.earned), false), list('Locked', all.filter((b) => !b.earned), true)]);
}

function copiesDialog(s, sellRate) {
  const price = Math.floor(s.base_value * sellRate);
  const box = dialog(`Your ${s.name}s`, [el('p', { class: 'sub' }, `Selling pays ${fmt(price)} shards a copy and cannot be undone`),
    el('ul', { class: 'list' }, s.copies.map((c) => el('li', {}, el('span', { class: 'serial' }, `#${c.serial}`), el('span', { class: 'grow meta' }, `Got it ${ago(c.obtained_at).toLowerCase()}`),
      el('button', { type: 'button', class: 'quiet', onclick: action(async () => { setMe(await api('/sell', { inventory_id: c.id })); box.close(); toast(`Sold ${s.name} #${c.serial}`); route(); }) }, `Sell for ${fmt(price)}`))))]);
}

function vaultCard(s, own) {
  const serials = s.copies.slice(0, 2).map((c) => `#${c.serial}`).join(', ');
  const more = s.copies.length > 2 ? ` and ${fmt(s.copies.length - 2)} more` : '';
  const body = [sprite(s), el('h3', {}, s.name), rarity(s.rarity), tagRow(s), priceList(s), el('span', { class: 'meta num' }, `${s.copies.length > 1 ? `${fmt(s.copies.length)} copies, ` : ''}${serials}${more}`)];
  return own
    ? el('button', { type: 'button', class: `creature${flagClass(s)}`, 'aria-label': `${[s.name, s.is_rare && 'rare', s.is_projected && 'projected'].filter(Boolean).join(', ')}, see your copies`, onclick: action(async () => copiesDialog(s, (await loadIndex()).sell_rate)) }, body)
    : el('article', { class: `creature${flagClass(s)}` }, body);
}

async function profilePage(id) {
  const { user, showcase, owner_of: rarest, badges, all_badges: all, history, inventory } = await api(`/user/${id}/profile-full`);
  const own = user.id === me?.id;
  const stat = (label, ...value) => el('div', {}, el('dt', {}, label), el('dd', {}, value));
  const adsButton = () => el('button', { type: 'button', onclick: action(() => adsDialog(user)) }, 'Trade Ads');

  return [user.username,
    el('header', { class: 'spread' },
      el('div', {}, el('div', { class: 'row' }, el('h1', {}, user.username), user.is_verified ? verifiedMark() : null,
        el('a', { class: 'button icon-button', href: `/player/${user.id}`, target: '_blank', 'aria-label': 'Open this profile in a new tab' }, icon('link'))),
      el('p', { class: 'sub' }, 'Skidmons Player Profile'), user.bio && el('p', {}, user.bio),
        user.is_tracked && el('p', { class: 'meta' }, 'Added by another collector. Is this you? Join with this username to claim the page')),
      el('div', { class: 'row' }, adsButton(), el('button', { type: 'button', onclick: () => historyDialog(user.username, history) }, 'History'))),

    el('div', { class: 'profile' },
      el('section', { class: 'panel', 'aria-label': 'Collector card' },
        el('div', { class: `showcase${showcase ? flagClass(showcase) : ''}`, tint: showcase?.color }, showcase
          ? [sprite(showcase), tagRow(showcase), el('span', { class: 'serial' }, `#${showcase.serial}`), el('span', { class: 'showcase-name' }, showcase.name)]
          : [showcaseImage(null), el('span', { class: 'showcase-name sub' }, 'No Skidmons yet')]),
        el('dl', { class: 'stats' },
          stat('Value', fmt(user.value)), stat('Rank', `#${fmt(user.rank)}`),
          stat('RAP', fmt(user.rap)), stat('Status', el('span', { class: `dot ${user.status.toLowerCase()}` }, user.status)),
          stat('Collectibles', fmt(user.collectibles)),
          el('div', {}, el('dt', {}, 'Previous Names'), el('dd', { class: 'names' }, user.previous_names || 'None')))),
      historyPanel(history, user)),
    el('p', { class: 'meta' }, 'Value adds up the shop price of everything in the vault. RAP adds up each Skidmon\'s typical trade price, set by the Skidmons team. The team can also adjust a player\'s totals by hand'),

    el('section', { class: 'panel' }, el('dl', { class: 'facts' },
      el('div', {}, el('dt', {}, 'Last Seen Online'), el('dd', {}, user.last_seen_at ? ago(user.last_seen_at) : 'Never')),
      el('div', {}, el('dt', {}, 'Location/Server'), el('dd', {}, '-')),
      el('div', {}, el('dt', {}, 'Trade Ads Created'), el('dd', {}, fmt(user.trade_ads_count))),
      el('div', { class: 'row' }, adsButton(), own
        ? el('button', { type: 'button', onclick: () => editProfile(user) }, 'Edit profile')
        : !user.is_tracked && el('button', { type: 'button', onclick: action(() => tradeDialog(user.id, user.username)) }, 'Send Trade')))),

    rarest && el('section', { class: 'panel callout' }, sprite(rarest), el('div', {}, el('h2', {}, `${rarest.name} Owner`),
      el('p', { class: 'sub' }, `This player currently owns the ${rarest.name}! Look for the ${rarest.name} icon in their collectibles below.`))),

    el('section', { class: 'panel stack' }, el('div', { class: 'spread' }, el('h2', {}, 'Badges'), el('button', { type: 'button', 'aria-label': 'See all badges and how to earn them', onclick: () => badgesDialog(user, all) }, 'Badges')),
      badges.length ? el('div', { class: 'badges', tabindex: 0, role: 'group', 'aria-label': 'Earned badges' }, badges.map((b) => badge(b))) : el('p', { class: 'sub' }, 'No badges earned yet')),

    el('section', { class: 'stack' }, el('h2', {}, `Vault, ${names(user.collectibles)}`), inventory.length
      ? el('div', { class: 'vault' }, inventory.map((s) => vaultCard(s, own)))
      : el('div', { class: 'panel empty' }, own ? ['Your vault is empty', el('a', { class: 'button', href: '/' }, 'Roll a Skidmon')] : 'This vault is empty'))];
}

// --- routing ---

const PAGES = { '/': rollPage, '/search': lookupPage, '/players': lookupPage, '/trade-ads': tradeAdsPage, '/index': indexPage, '/leaderboard': leaderboardPage, '/trades': tradesPage, '/feed': feedPage };
const closeDialogs = () => document.querySelectorAll('dialog[open]').forEach((d) => d.close());
let turn = 0;

async function route() {
  const mine = ++turn; // a slow page must not replace the one opened after it
  const profileId = /^\/(?:player|users)\/(\d+)$/.exec(location.pathname)?.[1];
  const current = location.pathname === '/players' ? '/search' : location.pathname;
  document.querySelectorAll('.nav a, .menu a').forEach((a) => (a.getAttribute('href') === current ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  view.setAttribute('aria-busy', 'true');
  let content;
  try {
    const page = profileId ? () => profilePage(profileId) : PAGES[location.pathname];
    content = page ? await page() : ['Page not found', el('h1', {}, 'Page not found'), el('p', {}, el('a', { href: '/' }, 'Go to the roll page'))];
  } catch (err) {
    content = err.status === 401
      ? ['Log in', el('div', { class: 'panel empty' }, el('h1', {}, 'Log in to see this collector'), el('button', { type: 'button', onclick: () => authDialog('login') }, 'Log in'))]
      : ['Something went wrong', el('div', { class: 'panel empty' }, el('p', {}, err.message), err.status !== 404 && el('button', { type: 'button', onclick: route }, 'Try again'))];
    if (err.status === 401) { setMe(null); if (mine === turn) authDialog('login', 'Collector profiles are for members'); }
  }
  if (mine !== turn) return;
  const [title, ...nodes] = content;
  document.title = `${title} | Skidmons`;
  view.replaceChildren(...nodes.filter(Boolean));
  view.removeAttribute('aria-busy');
}

function go(url) {
  history.pushState(null, '', url);
  closeDialogs();
  view.replaceChildren(el('p', { class: 'empty', role: 'status' }, 'Loading'));
  scrollTo(0, 0);
  route();
}

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href^="/"]');
  if (!link || link.target || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  const { pathname, search } = new URL(link.href);
  if (!PAGES[pathname] && !/^\/(player|users)\//.test(pathname)) return; // privacy, terms and admin are real pages
  e.preventDefault();
  go(pathname + search);
});
addEventListener('popstate', () => { closeDialogs(); route(); });

try { setMe(await api('/me')); } catch { setMe(null); }
route();
