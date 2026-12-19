import { ArrowRight, ChartNoAxesColumn, ChartNoAxesCombined, ChartCandlestick, X } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { Quote } from "./fixtures";
import { cents, isAsia, numeric, previous, priceAt, sign } from "./model";
import { interval, series, type Bar } from "./series";

type Props = { quote: Quote; range: string; change: (range: string) => void; ask: (question: string) => void };
const ranges = ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "MAX"];
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const color = (n: number) => n > 0 ? "var(--up)" : n < 0 ? "var(--down)" : "var(--muted-foreground)";
const clamp = (n: number, last: number) => Math.max(0, Math.min(n, last));

function scale(bars: Bar[], candles: boolean, height: number) {
  const high = Math.max(...bars.map(b => candles ? b.high : b.close));
  const low = Math.min(...bars.map(b => candles ? b.low : b.close));
  const step = (high - low || 1) / 6;
  const unit = 10 ** Math.floor(Math.log10(step));
  const stride = Math.ceil(step / unit * 2) * unit / 2;
  const bottom = Math.floor(low / stride) * stride;
  const count = Math.ceil((high - bottom) / stride) || 1;
  return {
    y: (value: number) => height + 16 - (value - bottom) * height / (count * stride),
    ticks: Array.from({ length: count + 1 }, (_, i) => bottom + stride * i), low, high,
  };
}

export function Chart({ quote: q, range, change, ask }: Props) {
  const compute = !!q.settle, index = q.tab === "indices", macro = q.tab === "macro";
  const tabs = compute ? ["1M", "3M"] : index ? ranges.slice(2) : macro ? ranges.slice(0, 4) : ranges;
  const [candles, setCandles] = useState(!compute);
  const [volume, setVolume] = useState(!index && !compute);
  const [width, setWidth] = useState(900);
  const [focus, setFocus] = useState<number>();
  const [selection, setSelection] = useState<[number, number]>();
  const anchor = useRef<number>(null);
  const plot = useRef<SVGSVGElement>(null);
  const gradient = useId();
  const bars = useMemo(() => series(q, range), [q, range]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, entry.contentRect.width)));
    observer.observe(plot.current!);
    return () => observer.disconnect();
  }, []);
  const count = bars.length, end = count - 1;
  const right = width - (width < 500 ? 64 : 82);
  const height = Math.round(Math.max(210, Math.min(390, width * .38)));
  const chartHeight = height - (volume ? 68 : 0);
  const volMax = Math.max(...bars.map(b => b.volume), 1);
  const slot = right / count;
  const x = (i: number) => (i + .5) * slot;
  const { y, ticks, low, high } = scale(bars, candles, chartHeight);
  const axis = (n: number) => macro ? cents(n) : numeric(n, q.digits);
  const hovered = bars[focus ?? end];
  const points = bars.map((b, i) => `${x(i)},${y(b.close)}`).join(" ");
  const trend = q.close - (range === "1D" ? previous(q) : bars[0].close);
  const prevY = y(previous(q));
  const steps = Math.max(2, Math.min(6, Math.floor(right / 94)));
  const body = Math.max(.8, Math.min(13, slot * .65));
  const start = selection && bars[selection[0]], finish = selection && bars[selection[1]];

  function position(e: PointerEvent<SVGSVGElement>) {
    return clamp(Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / slot), end);
  }
  function select(i: number) {
    if (anchor.current != null) setSelection([Math.min(i, anchor.current), Math.max(i, anchor.current)]);
    setFocus(i);
  }
  function reset() {
    setSelection(undefined);
    setFocus(undefined);
    anchor.current = null;
  }
  const asset = macro ? "the Yes price for “" + q.name + "”" : q.name + (q.per ? " " + q.per : "");
  return (
    <section aria-label="Price history" className="market-chart">
      <div className="plot-tools">
        <div role="group" aria-label="Chart period" className="plot-periods">
          {tabs.map(t => <button key={t} data-num aria-pressed={t === range} onClick={() => { reset(); change(t); }}>{t}</button>)}
        </div>
        {compute ? <span className="text-muted-foreground">Daily settles · UTC</span> :
          <div className="plot-choices">
            {macro && <span className="text-muted-foreground">Yes price</span>}
            <div className="market-segment" role="group" aria-label="Chart type">
              <button aria-pressed={!candles} onClick={() => setCandles(false)}><ChartNoAxesCombined size={13} />Line</button>
              <button aria-pressed={candles} onClick={() => setCandles(true)}><ChartCandlestick size={14} />Candles</button>
            </div>
            {!index && <button className="plot-volume" aria-pressed={volume} onClick={() => setVolume(!volume)}>
              <ChartNoAxesColumn size={14} />{isAsia(q) ? "Turnover" : "Vol"}
            </button>}
          </div>}
      </div>
      <div className="plot-status" aria-live={selection ? "polite" : "off"}>
        {start && finish ? <>
          <time>{start.label} – {finish.label}</time>
          <span data-num>{priceAt(q, start.close)} → {priceAt(q, finish.close)}</span>
          <span data-num className={finish.close >= start.close ? "text-up-text" : "text-down-text"}>
            {sign(finish.close - start.close)}{priceAt(q, Math.abs(finish.close - start.close))}
          </span>
          <button className="ml-auto flex items-center gap-1 text-brand-ink"
            onClick={() => ask(`What explains the move in ${asset} from ${priceAt(q, start.close)} at ${start.label} to ${priceAt(q, finish.close)} at ${finish.label}?`)}>
            Ask gravit <ArrowRight size={14} />
          </button>
          <button aria-label="Clear selection" onClick={reset}><X size={14} /></button>
        </> : <>
          <time>{hovered.label}</time>
          {candles && <>{[["O", hovered.open], ["H", hovered.high], ["L", hovered.low]].map(([label, n]) =>
            <span key={label}>{label} <span data-num>{axis(Number(n))}</span></span>)}</>}
          <span>{candles && "C "}<span data-num className={hovered.close >= hovered.open ? "text-up-text" : "text-down-text"}>
            {candles ? axis(hovered.close) : priceAt(q, hovered.close)}
          </span></span>
          {volume && <span>Vol <span data-num>{compact.format(hovered.volume)}</span></span>}
          <span>· {compute ? "Drag to select a range" : interval(q, range)}</span>
        </>}
      </div>
      <svg ref={plot} className="price-plot" width="100%" height={height + 47} role="group" tabIndex={0}
        aria-label={`${q.name} ${range} chart. Drag or use Shift and arrow keys to select. Escape clears.`}
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          anchor.current = position(e);
          setSelection(undefined);
          setFocus(anchor.current);
        }}
        onPointerMove={e => select(position(e))}
        onPointerLeave={() => { if (anchor.current == null) setFocus(undefined); }}
        onPointerCancel={reset}
        onPointerUp={e => {
          if (anchor.current === position(e)) setSelection(undefined);
          else select(position(e));
          anchor.current = null;
        }}
        onKeyDown={e => {
          if (e.key === "Escape") reset();
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const from = focus ?? end;
          const next = clamp(from + (e.key === "ArrowLeft" ? -1 : 1), end);
          if (!e.shiftKey) reset();
          else anchor.current ??= from;
          select(next);
        }}
        onKeyUp={e => { if (e.key === "Shift") anchor.current = null; }}>
        <defs>
          <linearGradient id={gradient} x2="0" y2="1">
            <stop offset="0%" stopColor={color(trend)} stopOpacity=".16" />
            <stop offset="100%" stopColor={color(trend)} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map(n => <g key={n}>
          <path d={`M0 ${y(n)}H${right}`} stroke="var(--border)" strokeDasharray="3 4" />
          {Math.abs(y(q.close) - y(n)) > 15 && <text textAnchor="end" x={width - 4} y={y(n) + 4}>{axis(n)}</text>}
        </g>)}
        {!compute && prevY > 15 && prevY <= chartHeight + 16 &&
          <path d={`M0 ${prevY}H${right}`} stroke="var(--dim)" opacity=".6" strokeDasharray="4 4" />}
        {!candles && <>
          <polygon points={`${x(0)},${chartHeight + 16} ${points} ${x(end)},${chartHeight + 16}`} fill={`url(#${gradient})`} />
          <polyline points={points} fill="none" stroke={color(trend)} strokeWidth={1.6} strokeLinejoin="round" />
          <circle cx={x(end)} cy={y(q.close)} r={4} fill={color(trend)} stroke="var(--background)" />
        </>}
        {bars.map((b, i) => {
          const volumeHeight = 52 * b.volume / volMax;
          return <g key={i} fill={color(b.close - b.open)}>
            {candles && <g className="candle">
              <line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)} stroke={color(b.close - b.open)} />
              <rect x={x(i) - body / 2} y={y(Math.max(b.open, b.close))} width={body} height={Math.max(1, Math.abs(y(b.open) - y(b.close)))} />
            </g>}
            {volume && <rect opacity=".45" x={x(i) - body / 2} y={height + 16 - volumeHeight} width={body} height={volumeHeight} />}
          </g>;
        })}
        <rect x={right + 4} y={y(q.close) - 10} width={width - right - 4} height={20} rx={5}
          fill={trend >= 0 ? "var(--up-soft)" : "var(--down-soft)"} />
        <text x={right + 2 + (width - right) / 2} y={y(q.close) + 4} textAnchor="middle"
          style={{ fill: trend >= 0 ? "var(--up-text)" : "var(--down-text)" }}>{axis(q.close)}</text>
        {volume && <text x={width - 4} y={height - 30} textAnchor="end">{compact.format(volMax)}</text>}
        {Array.from({ length: steps + 1 }, (_, i) => {
          const n = i === steps ? end : Math.max(0, Math.round(i / steps * count) - 1);
          return <text key={i} x={x(n)} y={height + 40} textAnchor={i === 0 ? "start" : i === steps ? "end" : "middle"}>{i === 0 ? bars[n].startTick ?? bars[n].tick : bars[n].tick}</text>;
        })}
        {selection && <rect x={selection[0] * slot} y={15} width={(selection[1] - selection[0] + 1) * slot} height={height}
          fill="var(--brand-ink)" fillOpacity=".1" stroke="var(--brand-ink)" strokeDasharray="4 3" />}
        {focus != null && !selection && <>
          <path d={`M${x(focus)} 15v${height}`} stroke="var(--muted-foreground)" strokeDasharray="3 3" />
          <circle cx={x(focus)} cy={y(hovered.close)} r={4} fill="var(--brand-ink)" stroke="var(--background)" />
        </>}
      </svg>
      <div className="plot-foot">
        {compute ? <><span>Ornn · {range === "1M" ? "1 month" : "3 months"} of history</span><span>Sample data</span></> :
          index || isAsia(q) ? <><span>Previous close <span data-num>{priceAt(q, previous(q))}</span></span>
            <span>{index ? "Index points" : q.source}</span><span>Sample data</span></> :
          <>
            <span>Low <span data-num>{priceAt(q, low)}</span></span><span>High <span data-num>{priceAt(q, high)}</span></span>
            <span>24h volume <span data-num>{q.vol}</span></span>
            <span>Venues <span data-num>{q.legs?.length ?? (q.id === "BTC" ? 5 : q.id === "BTC-PERP" ? 2 : 1)}</span></span>
          </>}
      </div>
    </section>
  );
}
