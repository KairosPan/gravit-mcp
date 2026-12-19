import { sessions } from "./depth-data.ts";
import type { Quote } from "./fixtures";
import { isEvent, previous } from "./model.ts";

export type Bar = {
  open: number; high: number; low: number; close: number;
  volume: number; label: string; tick: string; startTick?: string;
};

const day = 86_400_000;
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
const months: Record<string, number> = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "5Y": 60 };
const stride: Record<string, number> = { "6M": 2, YTD: 4, "1Y": 4, "5Y": 20, MAX: 40 };

// Local wall-clock spans for the sample cash sessions, omitting the midday breaks.
const hours: Record<string, { zone: string; spans: [number, number][] }> = {
  US: { zone: "ET", spans: [[570, 960]] },
  "China A": { zone: "Beijing", spans: [[570, 690], [780, 900]] },
  "Hong Kong": { zone: "HKT", spans: [[570, 720], [780, 960]] },
  Korea: { zone: "KST", spans: [[540, 930]] },
  Taiwan: { zone: "Taipei", spans: [[540, 810]] },
};
const cashHours = (q: Quote) => q.tab === "stocks" && q.form === "Spot & shares" ? hours[q.region ?? "US"] : undefined;

function sessionValues(q: Quote) {
  const local = sessions[q.id];
  if (q.session || !local) return q.session;
  return [local.open, local.high, local.low].map(value => Number(value.replace(/[^\d.]/g, "")));
}

export function interval(q: Quote, range: string) {
  if (q.settle) return "1D";
  if (range === "1D") return cashHours(q) ? "5m" : "15m";
  return `${stride[range] ?? 1}D`;
}

// Keep the same sample path when changing theme, zoom or chart type.
function randomFor(id: string) {
  let seed = 1;
  for (const c of id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function series(q: Quote, range: string): Bar[] {
  const random = randomFor(q.id);
  const event = isEvent(q);
  const price = (n: number) => Math.max(0, Math.min(event ? 100 : Infinity, +n.toFixed(q.digits)));
  const wick = (open: number, close: number, size: number) => {
    const top = Math.max(open, close), bottom = Math.min(open, close);
    return {
      high: Math.max(top, price(top + random() * size)),
      low: Math.min(bottom, price(bottom - random() * size)),
    };
  };
  const turnover = q.volume * 1e9;
  // Use UTC fields as a wall clock for this December fixture (ET = UTC−5).
  const end = q.settle ? Date.parse(q.settle) :
    q.tag && q.end ? q.end - 5 * 3_600_000 : Date.UTC(2026, 11, 11, 16);
  const prior = previous(q);
  const session = sessionValues(q);
  const bars: Bar[] = [];

  if (range === "1D" && !q.settle) {
    // Pin both ends of a random walk to the quoted day change.
    const cash = cashHours(q);
    const minutes = cash ? 5 : 15;
    const ends = cash ? cash.spans.flatMap(([from, to]) =>
      Array.from({ length: (to - from) / minutes }, (_, i) => Date.UTC(2026, 11, 11, 0, from + (i + 1) * minutes))
    ) : Array.from({ length: 96 }, (_, i) => end - (95 - i) * minutes * 60_000);
    const count = ends.length;
    const scale = event ? 0.45 : Math.max(10 ** -q.digits, q.close * (q.tab === "fx" ? 0.00045 : 0.0014));
    let walk = 0;
    const path = Array.from({ length: count }, () => {
      walk += random() + random() - 1;
      return walk;
    });
    const first = session?.[0] ?? prior;
    const extremes = session && (q.close >= first ? [session[2], session[1]] : [session[1], session[2]]);
    const anchors = [first, ...(extremes ?? []), q.close];
    let open = first;
    let total = 0;
    for (const [i, point] of path.entries()) {
      const t = (i + 1) / count;
      const movement = scale * (point - walk * t);
      // Each cash session has a multiple of three bars. Match both quoted extremes.
      const phase = t * (anchors.length - 1);
      const j = Math.min(anchors.length - 2, Math.floor(phase)), fraction = phase - j;
      const level = anchors[j] + (anchors[j + 1] - anchors[j]) * fraction;
      const noise = session ? movement * Math.sin(fraction * Math.PI) * 0.6 : movement;
      const bounded = session ? Math.min(session[1], Math.max(session[2], level + noise)) : level + noise;
      const close = t === 1 ? q.close : price(bounded);
      let { high, low } = wick(open, close, scale * 0.6);
      if (session) {
        high = Math.min(high, session[1]);
        low = Math.max(low, session[2]);
      }
      const volume = 0.25 + random() + Math.abs(open - close) / scale;
      const at = new Date(ends[i]);
      const startTick = new Date(ends[i] - minutes * 60_000).toISOString().slice(11, 16);
      const tick = at.toISOString().slice(11, 16);
      const label = `${monthDay.format(at)} · ${tick} ${cash?.zone ?? "ET"}`;
      bars.push({ open, high, low, close, volume, tick, startTick, label });
      total += volume;
      open = close;
    }
    for (const bar of bars) bar.volume = turnover * bar.volume / total;
    return bars;
  }

  const start = new Date(end);
  if (range === "YTD") start.setUTCMonth(0, 1);
  else if (months[range]) start.setUTCMonth(start.getUTCMonth() - months[range]);
  else start.setUTCDate(start.getUTCDate() - (range === "MAX" ? 3099 : range === "5D" ? 4 : 0));

  const weekdays = q.tab === "indices" || q.tab === "stocks";
  const limit = q.settle ? (range === "1M" ? 30 : q.history?.length) : undefined;
  const step = q.settle ? 1 : stride[range] ?? 1;
  let close = q.close;
  // Work backwards so shorter ranges always use the same closes as longer ones.
  let i = 0;
  for (let at = end; at >= +start && i < (limit ?? Infinity); at -= day) {
    const date = new Date(at);
    if (weekdays && [0, 6].includes(date.getUTCDay())) continue;
    const scale = event ? 3 : close * (q.tab === "fx" ? 0.008 : 0.024);
    // Synthetic event prices drift towards the fixture instead of sticking at 0¢ or 100¢.
    const center = event ? close + (q.close - close) * 0.07 : close;
    const previousClose = q.history?.[i + 1] ?? (i === 0 ? prior : price(center + (random() + random() - 1) * scale));
    const snapshot = i === 0 ? session : undefined;
    const open = q.settle ? close : snapshot?.[0] ?? previousClose;
    const { high, low } = snapshot ? { high: snapshot[1], low: snapshot[2] } :
      q.settle ? { high: close, low: close } : wick(open, close, scale * 0.45);
    const volume = turnover * (i === 0 ? 1 : 0.6 + random());
    if (i % step === 0) {
      const tick = step >= 20 ? monthYear.format(date) : monthDay.format(date);
      const label = `${monthDay.format(date)}, ${date.getUTCFullYear()}${q.settle ? " UTC" : ""}`;
      bars.push({ open, high, low, close, volume, tick, label });
    } else {
      const bar = bars[bars.length - 1];
      bar.open = open;
      bar.high = Math.max(bar.high, high);
      bar.low = Math.min(bar.low, low);
      bar.volume += volume;
    }
    close = previousClose;
    i++;
  }
  return bars.reverse();
}
