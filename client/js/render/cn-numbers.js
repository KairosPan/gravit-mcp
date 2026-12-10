// face/client/js/render/cn-numbers.js — a China market's numbers as the face draws them: an amount in yuan and the
// digest's two-decimal and signed-percentage grammar (Markets' A-share page and its 1D chart).

// an amount in yuan, in plan 1's digest grammar (lib/view.mjs turnoverText) with one tier more: X.XX万亿 from 1e12, X.XX亿
// from 1e8, then the face's own X.XX万 from 1e4 (the digest has no 万 tier), else whole yuan. gravit's number rule checks
// gravit's own text, not the face's tiles, so this tier changes nothing gravit may write.
export function yuan(v) {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e12) return `¥${(n / 1e12).toFixed(2)}万亿`;
  if (Math.abs(n) >= 1e8) return `¥${(n / 1e8).toFixed(2)}亿`;
  if (Math.abs(n) >= 1e4) return `¥${(n / 1e4).toFixed(2)}万`;
  return `¥${Math.round(n)}`;
}
// two decimals in the digest's grammar (lib/view.mjs fix2): U+2212 for a negative, 0.00 for a value that rounds to zero
// (never −0.00), a dash for none
export function fix2(v) {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n)) return '—';
  const text = (Math.round(n * 100) === 0 ? 0 : n).toFixed(2);
  return text.startsWith('-') ? `−${text.slice(1)}` : text;
}
// the digest's grammar: "−" for a negative, "+" on a positive percentage, "0.00%" for none (never a negative zero)
export const signedPct = v => { const s = Math.abs(v).toFixed(2); return s === '0.00' ? '0.00%' : v < 0 ? `−${s}%` : `+${s}%`; };
