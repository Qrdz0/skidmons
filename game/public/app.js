import { el, api, svg, icon, sprite, fmt, utc, day, ago, count, names, toast, action, dialog, form, verifiedMark, userLink, rarity, badge } from './common.js';
import { historyChart } from './chart.js';

const view = document.getElementById('view');
const account = document.getElementById('account');
let me = null;
let indexData = null;
const loadIndex = async (fresh = false) => (indexData = (!fresh && indexData) || await api('/index'));

// --- account ---

function setMe(user) {
  me = user;
  account.replaceChildren(...(me
    ? [me.is_admin ? el('a', { class: 'button quiet', href: '/admin' }, 'Admin') : '', el('span', { class: 'meta num' }, `${fmt(me.shards)} shards`), userLink(me.id, me.username, me.is_verified),
      el('button', { class: 'quiet', type: 'button', onclick: action(async () => { await api('/logout', {}); setMe(null); route(); }) }, 'Log out')]
    : [el('button', { class: 'quiet', type: 'button', onclick: () => authDialog('login') }, 'Log in'),
      el('button', { type: 'button', onclick: () => authDialog('register') }, 'Join')]));
}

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
    toast(`${fmt(data.daily_shards)} shards added`);
    daily.hidden = true;
  }) }, `Claim ${fmt(data.daily_shards)} daily shards`);
  daily.hidden = !me?.daily_ready;

  const roll = el('button', { type: 'button', onclick: action(async () => {
    if (needLogin('Log in or join to roll. New accounts start with 1,000 shards')) return;
    const r = await api('/roll', {});
    setMe(r.me);
    pull.style.setProperty('--c', r.skidmon.color);
    pull.replaceChildren(sprite(r.skidmon), el('h2', {}, r.skidmon.name), el('p', { class: 'row' }, rarity(r.skidmon.rarity), el('span', { class: 'serial' }, `#${r.serial}`)),
      el('p', { class: 'sub' }, r.skidmon.description), el('p', { class: 'num' }, `Value ${fmt(r.skidmon.base_value)}, RAP ${fmt(r.skidmon.rap_value)}`));
  }) }, `Roll for ${data.roll_cost} shards`);

  return ['Roll', el('h1', {}, 'Roll a Skidmon'),
    el('div', { class: 'machine' }, pull, el('div', { class: 'stack' }, roll, daily,
      el('section', { class: 'panel' }, el('h2', {}, 'Odds per roll'),
        el('ul', { class: 'list' }, data.odds.map((o) => el('li', { class: 'spread' }, rarity(o.rarity), el('span', { class: 'num' }, `${o.percent}%`)))))))];
}

// --- index ---

async function indexPage() {
  const data = await loadIndex(true);
  return ['Index', el('h1', {}, 'Skidmon index'), el('p', { class: 'sub' }, 'Pick a creature to see who owns it. Value is the shop price, RAP is the typical trade price'),
    el('div', { class: 'vault' }, data.skidmons.map((s) => el('button', { type: 'button', class: 'creature', onclick: () => ownersDialog(s) },
      sprite(s), el('h3', {}, s.name), rarity(s.rarity), priceList(s), el('span', { class: 'meta' }, `${fmt(s.existing)} in circulation`))))];
}

const priceList = (s) => el('dl', {}, el('dt', {}, 'Value'), el('dd', { class: 'value' }, fmt(s.base_value)), el('dt', {}, 'RAP'), el('dd', { class: 'rap' }, fmt(s.rap_value)));

async function ownersDialog(s) {
  const list = el('div', {}, el('p', { class: 'sub' }, 'Loading owners'));
  const box = dialog(s.name, [
    el('div', { class: 'showcase', tint: s.color }, sprite(s)),
    el('p', {}, s.description),
    priceList(s),
    el('button', { type: 'button', onclick: action(async () => {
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

// --- leaderboard and feed ---

async function leaderboardPage() {
  const byRap = new URLSearchParams(location.search).get('sort') === 'rap';
  const rows = await api(`/leaderboard/value${byRap ? '?sort=rap' : ''}`);
  const sort = (label, rap) => el('button', { type: 'button', 'aria-pressed': String(rap === byRap), onclick: () => go(rap ? '/leaderboard?sort=rap' : '/leaderboard') }, label);
  return ['Leaderboard', el('div', { class: 'spread' }, el('h1', {}, 'Leaderboard'), el('div', { class: 'toggles', role: 'group', 'aria-label': 'Rank by' }, sort('Value', false), sort('RAP', true))),
    el('section', { class: 'panel' }, rows.length ? boardTable(rows) : el('p', { class: 'empty' }, 'No collectors yet'))];
}

function boardTable(rows) {
  return el('table', { class: 'board' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Rank'), el('th', {}, 'Collector'), el('th', { class: 'right' }, 'Value'), el('th', { class: 'right' }, 'RAP'), el('th', { class: 'right wide-only' }, 'Skidmons'))),
    el('tbody', {}, rows.map((r) => el('tr', {}, el('td', { class: 'num' }, `#${r.rank}`),
      el('td', {}, userLink(r.id, r.username, r.is_verified, r.image_url && svg(r.image_url, 'sprite small'))),
      el('td', { class: 'right value' }, fmt(r.value)), el('td', { class: 'right rap' }, fmt(r.rap)), el('td', { class: 'right wide-only' }, fmt(r.collectibles))))));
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

const itemChips = (items) => el('div', { class: 'items' }, items.map((i) => el('span', { class: 'item' }, sprite(i, 'small'), i.name, i.serial && el('span', { class: 'serial' }, `#${i.serial}`))));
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
  const [ads, offers] = await Promise.all([api('/trade-ads'), me ? api('/trades') : []]);
  const incoming = offers.filter((t) => t.receiver_id === me.id);
  const outgoing = offers.filter((t) => t.sender_id === me.id);
  const group = (title, list, card, none) => el('section', { class: 'stack' }, el('h2', {}, title), list.length ? list.map(card) : el('p', { class: 'panel sub' }, none));
  return ['Trades', el('div', { class: 'spread' }, el('h1', {}, 'Trade hub'), el('button', { type: 'button', onclick: action(newAdDialog) }, 'Post a trade ad')),
    me && group('Offers for you', incoming, offerCard, 'No offers waiting for you'),
    outgoing.length > 0 && group('Offers you sent', outgoing, offerCard),
    group('Trade ads', ads, adCard, 'No trade ads yet. Post one to say what you have and what you want')];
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
    return el('li', {}, sprite(s, 'small'), el('span', { class: 'grow' }, s.name, el('br'), el('span', { class: 'meta num' }, `${fmt(s.base_value)} value, ${fmt(s.copies.length)} owned`)),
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
      el('section', {}, el('h3', {}, 'You want any of, up to 5'), data.skidmons.map((s) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'want', value: s.id }), sprite(s, 'small'), s.name)))),
  ], 'Post ad', async (f) => {
    await api('/trade-ads', { offer_items: give.all(), want_skidmons: [...f.want].filter((c) => c.checked).map((c) => Number(c.value)) });
    box.close(); toast('Trade ad posted'); route();
  }), true);
}

// --- collector profile ---

const RANGES = { '1w': 7, '1m': 30, '3m': 90, All: null };

function historyPanel(history, user) {
  const points = history.map((h) => ({ ...h, t: utc(h.recorded_at).getTime() }));
  if (!points.length) points.push({ t: Date.now() - 1000, value: user.value, rap: user.rap, collectibles: user.collectibles });
  const chart = historyChart(points);
  const label = el('span', { class: 'meta' });
  const buttons = Object.entries(RANGES).map(([name, days]) => el('button', { type: 'button', onclick: (e) => pick(e.currentTarget, days) }, name));
  function pick(button, days) {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    const now = Date.now();
    const from = days ? now - days * 864e5 : points[0].t;
    label.textContent = `${day(new Date(from))} - ${day(new Date(now))}`;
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
  const body = [sprite(s), el('h3', {}, s.name), rarity(s.rarity), priceList(s), el('span', { class: 'meta num' }, `${s.copies.length > 1 ? `${fmt(s.copies.length)} copies, ` : ''}${serials}${more}`)];
  return own
    ? el('button', { type: 'button', class: 'creature', 'aria-label': `${s.name}, see your copies`, onclick: action(async () => copiesDialog(s, (await loadIndex()).sell_rate)) }, body)
    : el('article', { class: 'creature' }, body);
}

async function profilePage(id) {
  const { user, showcase, badges, all_badges: all, history, inventory } = await api(`/user/${id}/profile-full`);
  const own = user.id === me?.id;
  const stat = (label, ...value) => el('div', {}, el('dt', {}, label), el('dd', {}, value));
  const adsButton = () => el('button', { type: 'button', onclick: action(() => adsDialog(user)) }, 'Trade Ads');

  return [user.username,
    el('header', { class: 'spread' },
      el('div', {}, el('div', { class: 'row' }, el('h1', {}, user.username), user.is_verified ? verifiedMark() : null,
        el('a', { class: 'button icon-button', href: `/users/${user.id}`, target: '_blank', 'aria-label': 'Open this profile in a new tab' }, icon('link'))),
      el('p', { class: 'sub' }, 'Skidmons Collector Profile'), user.bio && el('p', {}, user.bio)),
      el('div', { class: 'row' }, adsButton(), el('button', { type: 'button', onclick: () => historyDialog(user.username, history) }, 'History'))),

    el('div', { class: 'profile' },
      el('section', { class: 'panel', 'aria-label': 'Collector card' },
        el('div', { class: 'showcase', tint: showcase?.color }, showcase
          ? [sprite(showcase), el('span', { class: 'serial' }, `#${showcase.serial}`), el('span', { class: 'showcase-name' }, showcase.name)]
          : el('p', { class: 'sub' }, 'No Skidmons yet')),
        el('dl', { class: 'stats' },
          stat('Value', fmt(user.value)), stat('Rank', `#${fmt(user.rank)}`),
          stat('RAP', fmt(user.rap)), stat('Status', el('span', { class: `dot ${user.status.toLowerCase()}` }, user.status)),
          stat('Collectibles', names(user.collectibles)),
          el('div', {}, el('dt', {}, 'Previous names'), el('dd', { class: 'names' }, user.previous_names || 'None')))),
      historyPanel(history, user)),
    el('p', { class: 'meta' }, 'Value adds up the shop price of everything in the vault. RAP adds up each Skidmon\'s typical trade price, set by the Skidmons team'),

    el('section', { class: 'panel' }, el('dl', { class: 'facts' },
      el('div', {}, el('dt', {}, 'Last seen online'), el('dd', {}, user.last_seen_at ? ago(user.last_seen_at) : 'Never')),
      el('div', {}, el('dt', {}, 'Server region'), el('dd', {}, '-')),
      el('div', {}, el('dt', {}, 'Trade ads created'), el('dd', {}, fmt(user.trade_ads_count))),
      el('div', { class: 'row' }, adsButton(), own
        ? el('button', { type: 'button', onclick: () => editProfile(user) }, 'Edit profile')
        : el('button', { type: 'button', onclick: action(() => tradeDialog(user.id, user.username)) }, 'Send Trade')))),

    el('section', { class: 'panel stack' }, el('div', { class: 'spread' }, el('h2', {}, 'Badges'), el('button', { type: 'button', 'aria-label': 'See all badges and how to earn them', onclick: () => badgesDialog(user, all) }, 'Badges')),
      badges.length ? el('div', { class: 'badges', tabindex: 0, role: 'group', 'aria-label': 'Earned badges' }, badges.map((b) => badge(b))) : el('p', { class: 'sub' }, 'No badges earned yet')),

    el('section', { class: 'stack' }, el('h2', {}, `Vault, ${names(user.collectibles)}`), inventory.length
      ? el('div', { class: 'vault' }, inventory.map((s) => vaultCard(s, own)))
      : el('div', { class: 'panel empty' }, own ? ['Your vault is empty', el('a', { class: 'button', href: '/' }, 'Roll a Skidmon')] : 'This vault is empty'))];
}

// --- routing ---

const PAGES = { '/': rollPage, '/index': indexPage, '/leaderboard': leaderboardPage, '/trades': tradesPage, '/feed': feedPage };
const closeDialogs = () => document.querySelectorAll('dialog[open]').forEach((d) => d.close());
let turn = 0;

async function route() {
  const mine = ++turn; // a slow page must not replace the one opened after it
  const profileId = /^\/users\/(\d+)$/.exec(location.pathname)?.[1];
  document.querySelectorAll('.nav a').forEach((a) => (a.getAttribute('href') === location.pathname ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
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
  if (!PAGES[pathname] && !pathname.startsWith('/users/')) return; // privacy, terms and admin are real pages
  e.preventDefault();
  go(pathname + search);
});
addEventListener('popstate', () => { closeDialogs(); route(); });

try { setMe(await api('/me')); } catch { setMe(null); }
route();
