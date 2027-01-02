import { el, fmt, day } from './common.js';

const SERIES = [
  { key: 'value', label: 'Value', color: '#e05658' },
  { key: 'rap', label: 'RAP', color: '#45c463' },
  { key: 'collectibles', label: 'Collectibles', color: '#9aa3b2', right: true }, // a count, so it gets its own axis
];
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

// Round axis steps (1, 2, 5 x 10^n) covering min..max.
export function ticks(min, max, target = 4) {
  if (min === max) { if (min) min -= 1; max += 1; }
  const raw = Math.max(1, (max - min) / target); // whole numbers only: nobody owns half a Skidmon
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((m) => m * power >= raw) * power;
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step; v += step) out.push(v);
  return out;
}

// units: axis titles, icon: an 860x860 SVG path drawn instead of the left title, plus overlap: true when Value and RAP are the same numbers, so both lines stay visible.
// points: [{ t, value, rap, collectibles }] oldest first. Lines are stepped because a value holds until the next change.
export function historyChart(points, units = { left: 'Shards', right: 'Skidmons' }) {
  const canvas = el('canvas', { role: 'img', 'aria-label': 'Value, RAP and collectibles over time. Open History for the same numbers as a table' });
  const tip = el('div', { class: 'tip', hidden: true });
  const plot = el('div', { class: 'plot' }, canvas, tip);
  const shown = new Set(['value', 'rap', 'collectibles']);
  let range = [points[0].t, Date.now()];
  let hover = null;

  const legend = el('div', { class: 'legend' }, SERIES.map((s) => el('button', {
    type: 'button', tint: s.color, 'aria-pressed': 'true',
    onclick: (e) => {
      if (!shown.delete(s.key)) shown.add(s.key);
      e.currentTarget.setAttribute('aria-pressed', shown.has(s.key));
      draw();
    },
  }, s.label)));

  function visible() {
    const [from, to] = range;
    const inside = points.filter((p) => p.t >= from && p.t <= to);
    const before = points.findLast((p) => p.t < from); // carry the last known numbers into the window
    const list = before ? [{ ...before, t: from }, ...inside] : inside;
    return list.length ? [...list, { ...list.at(-1), t: to }] : [];
  }

  function draw() {
    const { width, height } = plot.getBoundingClientRect();
    if (!width) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    g.font = '12px Inter, sans-serif';
    const data = visible();
    const box = { left: 50, right: width - (shown.has('collectibles') ? 36 : 8), top: 28, bottom: height - 28 };
    const span = Math.max(1, range[1] - range[0]);
    const x = (t) => box.left + (t - range[0]) / span * (box.right - box.left);

    const scale = (list) => {
      const values = list.flatMap((s) => data.map((p) => p[s.key])).filter((v) => v !== null);
      const marks = ticks(Math.min(...values), Math.max(...values));
      const lo = marks[0], hi = marks.at(-1);
      return { marks, y: (v) => box.bottom - (v - lo) / (hi - lo) * (box.bottom - box.top) };
    };
    const on = SERIES.filter((s) => shown.has(s.key) && data.some((p) => p[s.key] !== null)); // null = not recorded that day
    const [left, right] = [on.filter((s) => !s.right), on.filter((s) => s.right)].map((list) => (list.length ? scale(list) : null));

    g.lineWidth = 1;
    g.textBaseline = 'middle';
    for (const [axis, edge, align] of [[left ?? right, box.left - 8, 'right'], [left && right, box.right + 8, 'left']]) {
      if (!axis) continue;
      g.textAlign = align;
      for (const mark of axis.marks) {
        const y = Math.round(axis.y(mark)) + 0.5;
        if (align === 'right') { g.strokeStyle = '#353c48'; g.beginPath(); g.moveTo(box.left, y); g.lineTo(box.right, y); g.stroke(); }
        g.fillStyle = '#9aa3b2';
        g.fillText(compact.format(mark), edge, y);
      }
    }

    g.textAlign = 'left';
    if (left && units.icon) { g.save(); g.scale(0.0165, 0.0165); g.fill(new Path2D(units.icon), 'evenodd'); g.restore(); } else g.fillText(left ? units.left : units.right, 0, 8);
    if (left && right) { g.textAlign = 'right'; g.fillText(units.right, width, 8); }

    const steps = Math.max(1, Math.min(5, Math.floor((box.right - box.left) / 110), span < 2 * 864e5 ? 5 : Math.floor(span / 864e5))); // never the same day twice
    const short = span < 2 * 864e5 ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' };
    for (let i = 0; i <= steps; i++) {
      g.textAlign = i === 0 ? 'left' : i === steps ? 'right' : 'center';
      const t = range[0] + span * i / steps;
      g.fillText(new Date(t).toLocaleString('en-US', short), x(t), height - 10);
    }

    for (const s of [...on].reverse()) { // Value last, so it stays on top
      const { y } = s.right ? right : left;
      g.strokeStyle = s.color;
      g.lineWidth = s.right ? 1 : 2;
      g.lineJoin = 'round';
      g.beginPath();
      g.setLineDash(units.overlap && s.key === 'value' ? [6, 6] : []);
      data.filter((p) => p[s.key] !== null).forEach((p, i, list) => {
        if (!i) return g.moveTo(x(p.t), y(p[s.key]));
        g.lineTo(x(p.t), y(list[i - 1][s.key]));
        g.lineTo(x(p.t), y(p[s.key]));
      });
      g.stroke();
    }

    g.setLineDash([]);

    tip.hidden = hover === null || !data.length || !on.length;
    if (tip.hidden) return;
    const at = Math.min(Math.max(hover, box.left), box.right);
    const t = range[0] + (at - box.left) / (box.right - box.left) * span;
    const p = data.findLast((d) => d.t <= t) ?? data[0];
    g.strokeStyle = '#9aa3b2';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(at, box.top); g.lineTo(at, box.bottom); g.stroke();
    for (const s of on) {
      if (p[s.key] === null) continue;
      g.fillStyle = s.color;
      g.beginPath(); g.arc(at, (s.right ? right : left).y(p[s.key]), 4, 0, 7); g.fill();
    }
    tip.replaceChildren(el('div', { class: 'meta' }, day(new Date(t))), ...on.map((s) => el('div', { class: 'num' }, `${s.label}: `, el('span', { class: units.icon && !s.right && p[s.key] !== null && 'rbx' }, p[s.key] === null ? 'not recorded' : fmt(p[s.key])))));
    tip.style.transform = `translate(${at + tip.offsetWidth + 16 > width ? at - tip.offsetWidth - 12 : at + 12}px, 16px)`;
  }

  canvas.addEventListener('pointermove', (e) => { hover = e.offsetX; draw(); });
  canvas.addEventListener('pointerdown', (e) => { hover = e.offsetX; draw(); });
  canvas.addEventListener('pointerleave', () => { hover = null; draw(); });
  new ResizeObserver(draw).observe(plot);
  document.fonts.ready.then(draw);

  return { plot, legend, setRange(from, to) { range = [from, to]; draw(); } };
}
