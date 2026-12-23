// Shared by the game and the admin page. el() only ever creates text nodes, so user content cannot become markup.
export function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'tint') node.style.setProperty('--c', value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return node;
}

export function svg(href, className, label) {
  const ns = 'http://www.w3.org/2000/svg';
  const node = document.createElementNS(ns, 'svg');
  node.setAttribute('class', className);
  if (label) { node.setAttribute('role', 'img'); node.setAttribute('aria-label', label); } else node.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', href);
  node.append(use);
  return node;
}
export const icon = (name) => svg(`/sprites.svg#i-${name}`, 'icon');
export const sprite = (s, size = '') => svg(s.image_url, `sprite ${size}`, s.name);
export const showcaseImage = (url) => svg(url ?? '/sprites.svg#emblem', 'sprite'); // the grey emblem means an empty vault

export const fmt = (n) => Number(n).toLocaleString('en-US');
export const utc = (s) => new Date(`${s.replace(' ', 'T')}Z`); // SQLite stores UTC without a zone
export const day = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const count = (n, word) => `${fmt(n)} ${word}${n === 1 ? '' : 's'}`;
export const names = (n) => count(n, 'Skidmon');

export function ago(s) {
  const seconds = Math.max(0, (Date.now() - utc(s)) / 1000);
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (seconds >= size) return `${count(Math.floor(seconds / size), unit)} ago`;
  }
  return 'Just now';
}

export async function api(path, body, method = body ? 'POST' : 'GET') {
  let res, data;
  try {
    res = await fetch(`/api${path}`, method === 'GET' ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    data = await res.json();
  } catch {
    throw new Error('No connection to Skidmons. Check your internet and try again');
  }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

export function toast(message) {
  document.querySelector('.toast')?.remove();
  const node = el('p', { class: 'toast', role: 'status' }, message);
  (document.querySelector('dialog[open]:last-of-type') ?? document.body).append(node);
  setTimeout(() => node.remove(), 4000);
}

// Runs a button's action once at a time and shows what went wrong.
export const action = (fn) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try { await fn(); } catch (err) { toast(err.message); } finally { button.disabled = false; }
};

export function dialog(title, body, wide = false) {
  const node = el('dialog', { class: wide && 'wide', 'aria-label': title, onclose: () => node.remove() },
    el('div', { class: 'dialog-head' }, el('h2', {}, title),
      el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => node.close() }, icon('close'))),
    el('div', { class: 'dialog-body' }, body));
  document.body.append(node);
  node.showModal();
  return node;
}

// A form that disables its button while sending and keeps the error next to it.
export function form(fields, submitLabel, onSubmit) {
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const submit = el('button', { type: 'submit' }, submitLabel);
  const node = el('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      error.hidden = true;
      submit.disabled = true;
      try { await onSubmit(node.elements); } catch (err) { error.textContent = err.message; error.hidden = false; } finally { submit.disabled = false; }
    },
  }, fields, error, submit);
  return node;
}

export const verifiedMark = () => el('span', { class: 'row', title: 'Verified collector' }, svg('/sprites.svg#i-check', 'verified', 'Verified'));
export const userLink = (id, username, isVerified, ...before) =>
  el('a', { class: 'user', href: `/player/${id}` }, before, username, isVerified ? verifiedMark() : null);
export const rarity = (name) => el('span', { class: `rarity ${name}` }, name);
// Skidmon flags set by the team. Text plus color, so they do not rely on color alone.
export const tags = (s) => [
  s.is_rare ? el('span', { class: 'tag rare', title: 'Marked rare by the Skidmons team' }, 'RARE') : null,
  s.is_projected ? el('span', { class: 'tag projected', title: 'The price looks pushed up. Check it before you trade' }, 'PROJECTED') : null,
];
export const flagClass = (s) => (s.is_projected ? ' is-projected' : s.is_rare ? ' is-rare' : '');
export const badge = (b, locked = false) => el('span', { class: `badge${locked ? ' locked' : ''}`, tint: b.color, title: b.requirement }, icon(b.icon), b.label);
