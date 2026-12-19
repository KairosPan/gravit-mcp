import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { panel, pill, type DeskProps } from "./ui";

const alerts = [
  {
    symbol: "NVDA",
    time: "15:55",
    move: "5.12%",
    price: "126.02",
    fresh: true,
    readThrough: true,
    headline: "迟交的 10-Q 补齐（风险因子 3→11、出口罚单“可能重大”）叠在 Fed 加息后的板块杀估值里",
    basis: "公司公布 · 确定",
    outlet: "DigitalToday",
    title: "Nvidia expands business risk warnings in quarterly SEC filing",
  },
  {
    symbol: "NVDA",
    time: "14:59",
    move: "5.01%",
    price: "126.17",
    fresh: true,
    headline: "AI 融资忧虑＋美联储加息路径压科技股，半导体领跌",
    basis: "媒体解读 · 公司没发公告",
    outlet: "财联社",
    title: "美国CPI主要指标全部符合预期 道指、纳指期货均跌超1%",
  },
  {
    symbol: "NVDA",
    time: "13:05",
    move: "5.13%",
    price: "126.00",
    headline: "CPI 没能压住加息预期，Nscale 停建 Anthropic 数据中心，AI 算力链同步回落",
    basis: "媒体解读 · 公司没发公告",
    outlet: "RTE (AFP/Reuters)",
    title: "Nvidia cuts Jensen Huang’s pay to $1 and warns of fines",
  },
  {
    symbol: "INTC",
    time: "11:24",
    move: "5.07%",
    price: "54.63",
    headline: "美联储加息后风险偏好降温、AI硬件与半导体普跌，花旗同日下调目标价",
    basis: "媒体解读 · 公司没发公告",
    outlet: "第一财经",
    title: "美股开盘｜道指跌1.13% 英特尔跌超3%",
  },
  {
    symbol: "SPY",
    time: "10:34",
    move: "1.64%",
    price: "712.86",
    headline: "11月核心CPI偏热叠加美联储鹰派点阵图，加息预期再起，AI算力融资受挫压低科技股",
    basis: "媒体解读 · 公司没发公告",
    outlet: "财联社",
    title: "汽油价格大跌拉低美国11月整体CPI 核心通胀却持续升温",
  },
];

const filters = ["All", "Alerts", "News", "Reports", ...new Set(alerts.map((alert) => alert.symbol))];

function AlertCard({ alert, onAsk }: DeskProps & { alert: (typeof alerts)[number] }) {
  const { search } = useLocation();
  const [open, setOpen] = useState(false);
  const symbol = alert.symbol === "NVDA" ? (
    <Link to={{ pathname: "/markets/NVDA", search }} className="text-brand-ink hover:underline">NVDA</Link>
  ) : alert.symbol;
  return (
    <article className={panel + " flex flex-col gap-2.5 px-3 pt-4 pb-[13px] @lg:px-5"}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <h3 className="text-subheading">{symbol}</h3>
        <Badge variant="down" data-num className="border-0 text-[13px]/4">
          <span aria-hidden="true">▼</span><span className="sr-only">Down </span>{alert.move}
        </Badge>
        <span data-num className="text-[13px]">{alert.price}</span>
        {alert.readThrough && <span className="rounded-[6px] bg-secondary px-2 py-[3px] text-caption text-muted-foreground">Read-through · AMD, AVGO</span>}
        <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground @2xl:ml-auto">
          {alert.fresh && <span className="size-2 rounded-full bg-brand-ink"><span className="sr-only">New</span></span>}
          Alert <time dateTime={`2026-12-10T${alert.time}:00-05:00`}>{alert.time} ET</time>
          <span className="ml-1 border-l border-border pl-3">Sent to iMessage</span>
        </div>
      </div>
      <p lang="zh" className="text-[16px]/[25px]">{alert.headline}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]/[18px] text-muted-foreground">
        <span>{alert.basis}</span>
        <span className="order-last w-full truncate @2xl:order-none @2xl:flex-1 @2xl:border-l @2xl:border-border @2xl:pl-3">
          <span className="text-foreground">{alert.outlet} · </span>{alert.title}
        </span>
        <button aria-expanded={open} onClick={() => setOpen(!open)}
          className="ml-auto flex min-h-8 items-center gap-1 px-1 text-[13px] hover:text-foreground">
          {open ? "Less" : "More"} <ChevronDown size={14} className={open ? "rotate-180" : ""} />
        </button>
        <button className={pill + " min-h-8 text-foreground shadow-xs"} onClick={() => onAsk(`Desk · Feed · ${alert.symbol} ${alert.time} ET`)}>Ask gravit</button>
      </div>
      {open && (
        <div className="border-t border-border pt-3 text-sm">
          <p className="mb-2 text-muted-foreground">
            At <time>{alert.time} ET</time>, {alert.symbol} fell <span data-num>{alert.move}</span> to <span data-num>${alert.price}</span>.
          </p>
          <p>{alert.title}</p>
          <p className="mt-1 text-muted-foreground">{alert.outlet} · {alert.basis}</p>
          {alert.readThrough && <p className="mt-2">Related symbols · AMD, AVGO</p>}
        </div>
      )}
    </article>
  );
}

const updates = [
  { category: "Reports", type: "Report", title: "Idea screening", time: "09:30", body: "Two watchlist updates in the morning report.", lang: "en" },
  { category: "News", type: "News", title: "OpenAI", time: "09:14", body: "开发者大会公布新一轮 API 更新计划", lang: "zh" },
];

type FeedProps = DeskProps & {
  filter: string;
  setFilter: (filter: string) => void;
};

export function Feed({ onAsk, filter, setFilter }: FeedProps) {
  const [atStart, setAtStart] = useState(false);
  const visible = alerts.filter(({ symbol }) => filter === "All" || filter === "Alerts" || filter === symbol);
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Show in the Feed" className="flex flex-wrap gap-2">
        {filters.map((name) => (
          <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}
            className="min-h-8 rounded-full border border-border px-3 text-sm hover:border-input aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background">
            {name}
          </button>
        ))}
      </div>
      <h2 className="mt-1 text-[15px]/6 text-muted-foreground">Thu Dec <span data-num>10</span></h2>
      {visible.map((alert) => <AlertCard key={alert.time} alert={alert} onAsk={onAsk} />)}
      {updates.filter(item => filter === "All" || filter === item.category).map(item => (
        <article key={item.type} className={panel + " grid gap-2 p-4 @lg:px-5"}>
          <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
            <h3 className="mr-auto text-subheading text-foreground">{item.title}</h3>
            {item.type} <time>{item.time} ET</time>
          </div>
          <p lang={item.lang} className="text-body-lg">{item.body}</p>
          <button className={pill + " justify-self-end"} onClick={() => onAsk(`Desk · ${item.type} · ${item.title} ${item.time} ET`)}>Ask gravit</button>
        </article>
      ))}
      {atStart ? (
        <p role="status" className="text-center text-caption text-muted-foreground">No earlier items.</p>
      ) : (
        <button className={pill + " self-center"} onClick={() => setAtStart(true)}>Earlier</button>
      )}
    </div>
  );
}
