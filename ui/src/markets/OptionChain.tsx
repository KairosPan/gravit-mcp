import { useState } from "react";
import "./depth.css";

const expiries = ["Dec 18", "Dec 24", "Dec 31", "Jan 8", "Jan 15", "Feb 19"];
const strikes = [115, 117.5, 120, 122.5, 125, 127.5, 130, 132.5, 135, 137.5, 140];
const columns = ["Bid", "Ask", "Last", "Change", "Volume", "OI", "IV"];
const sides = ["Calls", "Puts"] as const;
type Side = typeof sides[number];

// Fixture premiums, daily change and volume (thousands) by strike.
const premiums = [0.15, 0.26, 0.48, 0.87, 1.56, 2.59, 1.6, 0.91, 0.51, 0.27, 0.16];
const changes = [1.83, 1.72, 1.62, 1.47, 1.26, 1.02, 0.72, 0.45, 0.23, 0.11, 0.07];
const volume = {
  Calls: [2.11, 4.27, 18.2, 15.3, 37.8, 48.6, 62.1, 19.3, 24.8, 6.73, 10.2],
  Puts: [9.29, 7.3, 23.5, 16.8, 52.3, 34.7, 14.2, 6.63, 4.2, 1.95, 2.24],
};

function thousands(n: number) {
  return n.toFixed(n < 10 ? 2 : 1) + "K";
}

function Leg({ row, side, expiry }: { row: number; side: Side; expiry: number }) {
  const calls = side === "Calls";
  const delta = (127.53 - strikes[row]) * (calls ? 1 : -1);
  const gap = Math.abs(row - 5);
  const premium = premiums[row] + [0, 0.89, 1.7, 2.23, 2.96, 5.42][expiry] * (1 - 0.11 * gap);
  const last = premium + Math.max(delta, 0);
  const half = (gap > 2 ? 0.04 : 0.02) + (expiry > 2 ? 0.03 : 0);
  const change = (changes[row] - (calls ? 0 : 1.96)) * (1 - 0.04 * expiry);
  const vol = volume[side][row] * [1, 0.65, 0.84, 0.31, 1.32, 0.73][expiry];
  const interest = vol * (1.4 + ((row + expiry + (calls ? 3 : 0)) % 5) * 0.47);
  const cls = delta > 0 ? "in-money" : "";
  return (
    <>
      <td data-leg={side} className={cls}>${(last - half).toFixed(2)}</td>
      <td data-leg={side} className={cls}>${(last + half).toFixed(2)}</td>
      <td data-leg={side} className={cls}>${last.toFixed(2)}</td>
      <td data-leg={side} className={cls + (change > 0 ? " text-up-text" : " text-down-text")}>
        {change > 0 ? "+" : "−"}${Math.abs(change).toFixed(2)}
      </td>
      <td data-leg={side} className={cls}>{thousands(vol)}</td>
      <td data-leg={side} className={cls}>{thousands(interest)}</td>
      <td data-leg={side} className={cls} aria-label="IV unavailable">—</td>
    </>
  );
}

export function OptionChain() {
  const [expiry, setExpiry] = useState(0);
  const [side, setSide] = useState<Side>("Calls");
  return (
    <section className="option-grid" aria-label="Option chain" data-selected={side}>
      <div className="option-controls">
        <h2 className="text-[17px]">Option chain</h2>
        <div role="group" className="option-sides" aria-label="Option side">
          {sides.map((leg) => (
            <button key={leg} aria-pressed={leg === side} onClick={() => setSide(leg)}>{leg}</button>
          ))}
        </div>
        <div role="group" data-num className="option-expiries" aria-label="Expiry">
          {expiries.map((date, i) => (
            <button key={date} aria-label={date + (i < 3 ? " 2026" : " 2027")}
              aria-pressed={i === expiry} onClick={() => setExpiry(i)}>{date}</button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5 text-muted-foreground text-xs">
          <span className="size-2 rounded-xs bg-brand" /> ATM
          <span className="ml-2 size-2 rounded-xs border border-border bg-secondary" /> In the money
        </div>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table aria-label={`NVDA option chain · ${expiries[expiry]}`}>
          <thead>
            <tr className="option-group">
              <th scope="colgroup" colSpan={7}>Calls</th>
              <th scope="col" rowSpan={2} className="strike">Strike</th>
              <th scope="colgroup" colSpan={7}>Puts</th>
            </tr>
            <tr>
              <th scope="col" className="strike small-strike">Strike</th>
              {sides.map((leg) => columns.map((label) => (
                <th key={leg + label} scope="col" data-leg={leg}>{label}</th>
              )))}
            </tr>
          </thead>
          <tbody>
            {strikes.map((strike, row) => (
              <tr key={strike}>
                <th className="strike small-strike" scope="row" data-atm={strike === 127.5}>{strike.toFixed(2)}</th>
                <Leg side="Calls" expiry={expiry} row={row} />
                <th className="strike center-strike" scope="row" data-atm={strike === 127.5}>{strike.toFixed(2)}</th>
                <Leg side="Puts" expiry={expiry} row={row} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap justify-between gap-2 py-2.5 text-muted-foreground text-[13px]">
        <span>OI · Open interest</span><span>IV unavailable from Nasdaq</span>
      </div>
    </section>
  );
}
