// face/client/js/render/intraday.js — an A share's day minute by minute, as Markets' 1D chart draws it: the chart's
// geometry over the session's 242-point grid and the intraday SVG (the previous close dashed, the price line and the minute's
// amount in the minute's colour, the high and the low, the cursor at the last minute). The `lh-` class names are the
// stylesheet's.
//
// Every time drawn comes from the grid (minuteLabel), never from a Date in the browser's zone: 09:30–11:30 are points 0–120,
// 13:00–15:00 are 121–241, China time.
import { fix2 } from './cn-numbers.js';
import { th } from '../i18n/words.js';

const LAST = 241;
const W = 760, H = 236, LEFT = 56, PLOT = 652, MID = 118, HALF = 108;
const TOP = MID - HALF, BOTTOM = MID + HALF;
const BARS = 36;   // the tallest minute's amount bar, from the bottom edge up

// a grid index to its "HH:MM" label (China time)
function minuteLabel(index) {
  if (!Number.isSafeInteger(index) || index < 0 || index > LAST) return '—';
  const mins = index <= 120 ? 570 + index : 780 + index - 121;
  const pad = n => String(n).padStart(2, '0');
  return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
}

const prices = minutes => (Array.isArray(minutes?.price) ? minutes.price.map(Number) : []);
// one decimal in the markup, no trailing zero ("56", "545.7")
const n1 = v => Number(Number(v).toFixed(1));

// the chart's geometry: X over the grid's 242 points, Y symmetric about the previous close, the day's farthest move plus 8%,
// the close on the midline
function chartGeometry(minutes) {
  const prec = Number(minutes?.prec);
  const X = i => LEFT + i / LAST * PLOT;
  const far = Math.max(0, ...prices(minutes).filter(Number.isFinite).map(p => Math.abs(p - prec)));
  // a flat day still needs a span: a thousandth of the close, or 1
  const span = far > 0 ? far * 1.08 : (Math.abs(prec) > 0 ? Math.abs(prec) * 0.001 : 1);
  return { X, Y: p => MID - (p - prec) / span * HALF, mid: MID };
}

// each minute's direction against the one before it (the first against the previous close)
const directions = (price, prec) => price.map((p, i) => (p >= (i === 0 ? prec : price[i - 1]) ? 'up' : 'down'));

// the price line, cut where its direction turns; each run starts at the point the last one ended
function paths(price, dir, g) {
  const out = [];
  let start = 0;
  for (let i = 1; i <= price.length; i++) {
    if (i < price.length && dir[i] === dir[start]) continue;
    const from = Math.max(0, start - 1);
    const pts = price.slice(from, i).map((p, k) => `${n1(g.X(from + k))},${n1(g.Y(p))}`).join(' ');
    out.push(`<polyline class="lh-path ${dir[start]}" points="${pts}" fill="none" vector-effect="non-scaling-stroke"/>`);
    start = i;
  }
  return out.join('');
}

// each minute's bar, scaled to the busiest minute by amount
function bars(minutes, dir, g) {
  const amount = Array.isArray(minutes.amount) ? minutes.amount.map(Number) : [];
  const max = Math.max(0, ...amount.filter(Number.isFinite));
  const w = n1(PLOT / LAST * 0.7);
  return dir.map((d, i) => {
    const h = max > 0 && Number.isFinite(amount[i]) ? amount[i] / max * BARS : 0;
    return `<rect class="lh-bar ${d}" x="${n1(g.X(i) - w / 2)}" y="${n1(BOTTOM - h)}" width="${w}" height="${n1(h)}"/>`;
  }).join('');
}

function extreme(price, g, which) {
  let at = 0;
  for (let i = 1; i < price.length; i++) if (which === 'H' ? price[i] > price[at] : price[i] < price[at]) at = i;
  const x = n1(g.X(at)), y = n1(g.Y(price[at]));
  const anchor = at > LAST / 2 ? 'end' : 'start';
  const ty = which === 'H' ? n1(Math.max(TOP + 8, y - 6)) : n1(Math.min(BOTTOM - 2, y + 14));
  return `<circle class="lh-mark-dot" cx="${x}" cy="${y}" r="2.5"/>` +
    `<text class="lh-mark" x="${x}" y="${ty}" text-anchor="${anchor}">${which} ${fix2(price[at])} · ${minuteLabel(at)}</text>`;
}

const GRID = [[0], [60], [120, 121], [181], [241]];

/** The intraday chart: viewBox 0 0 760 236, the cursor's line and dot at the last minute (their ids as the chart has always
 *  drawn them, cur- and dot-). */
export function intradaySvg(minutes) {
  const price = prices(minutes);
  const prec = Number(minutes?.prec);
  const g = chartGeometry(minutes);
  const at = price.length - 1;
  const dir = directions(price, prec);
  const grid = GRID.map(ix => {
    const x = n1(g.X(ix[0]));
    const anchor = ix[0] === 0 ? 'start' : ix[0] === LAST ? 'end' : 'middle';
    return `<line class="lh-tick" x1="${x}" y1="${TOP}" x2="${x}" y2="${BOTTOM}"/>` +
      `<text class="lh-grid" x="${x}" y="${H - 1}" text-anchor="${anchor}">${ix.map(minuteLabel).join('/')}</text>`;
  }).join('');
  const cx = n1(g.X(at)), cy = n1(g.Y(price[at]));
  return `<svg class="lh-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${th('intraday.dayChart')}">` +
    grid +
    `<line class="lh-mid" x1="${LEFT}" y1="${n1(g.mid)}" x2="${LEFT + PLOT}" y2="${n1(g.mid)}" stroke-dasharray="4 4"/>` +
    `<text class="lh-axis" x="${LEFT - 4}" y="${n1(g.mid + 4)}" text-anchor="end">${fix2(prec)}</text>` +
    bars(minutes, dir, g) + paths(price, dir, g) + extreme(price, g, 'H') + extreme(price, g, 'L') +
    `<line id="cur-" class="lh-cur" x1="${cx}" y1="${TOP}" x2="${cx}" y2="${BOTTOM}"/>` +
    `<circle id="dot-" class="lh-dot" cx="${cx}" cy="${cy}" r="3.5"/>` +
    `</svg>`;
}
