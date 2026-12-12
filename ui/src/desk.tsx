import { useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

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

const freshCount = alerts.filter((alert) => alert.fresh).length;
const counts = [
  { label: "All", count: alerts.length },
  { label: "Alerts", count: alerts.length },
  { label: "Reports", count: 0 },
  ...Array.from(new Set(alerts.map((alert) => alert.symbol)), (symbol) => ({
    label: symbol,
    count: alerts.filter((alert) => alert.symbol === symbol).length,
  })),
];

type DeskProps = { onAsk: (quote: string) => void };

function AlertCard({ alert, onAsk }: DeskProps & { alert: (typeof alerts)[number] }) {
  const { search } = useLocation();
  return (
    <article className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-4 shadow-xs sm:px-5">
      <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
        {alert.fresh && (
          <span className="size-2 rounded-full bg-brand-ink"><span className="sr-only">New</span></span>
        )}
        <span>Alert</span>
        <time dateTime={`2026-12-10T${alert.time}:00-05:00`}>{alert.time} ET</time>
        <span className="ml-auto">Sent to iMessage</span>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Link className="text-subheading text-brand-ink hover:underline" to={{ pathname: "/markets", search }}>
          {alert.symbol}
        </Link>
        <Badge variant="down" data-num className="border-0 text-[13px]/4">
          <span aria-hidden="true">▼</span><span className="sr-only">Down </span>{alert.move}
        </Badge>
        <span data-num className="text-[13px]">{alert.price}</span>
        {alert.readThrough && <Badge variant="outline">Read-through</Badge>}
      </div>
      <p lang="zh" className="text-[17px]/[27px]">{alert.headline}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span lang="zh" className="text-caption text-muted-foreground">{alert.basis}</span>
        <span className="min-w-0 flex-auto basis-full rounded-md bg-muted px-3 py-2 text-caption sm:flex-1 sm:basis-[200px]">
          <span className="text-muted-foreground">{alert.outlet} · </span>{alert.title}
        </span>
        <Button variant="outline" size="sm" className="text-sm" onClick={() => onAsk(`Desk · Feed · ${alert.symbol} ${alert.time} ET`)}>
          Ask gravit
        </Button>
      </div>
    </article>
  );
}

function Feed({ onAsk }: DeskProps) {
  const [filter, setFilter] = useState("All");
  const [atStart, setAtStart] = useState(false);
  const visible = alerts.filter(({ symbol }) => filter === "All" || filter === "Alerts" || filter === symbol);

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Show in the Feed" className="flex flex-wrap gap-2">
        {counts.map(({ label, count }) => (
          <button
            key={label}
            aria-pressed={filter === label}
            onClick={() => setFilter(label)}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border px-3 text-sm hover:border-input aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
          >
            {label} <span data-num className="text-[13px]">{count}</span>
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p role="status" className="text-muted-foreground">No reports yet.</p>
      ) : (
        <>
          <h2 className="mt-1 text-[17px]/6 text-muted-foreground">Thu Dec <span data-num>10</span></h2>
          {visible.map((alert) => <AlertCard key={alert.time} alert={alert} onAsk={onAsk} />)}
          {atStart ? (
            <p role="status" className="text-center text-caption text-muted-foreground">No earlier alerts.</p>
          ) : (
            <Button variant="outline" size="sm" className="self-center text-sm" onClick={() => setAtStart(true)}>
              Earlier
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function Routines() {
  const { search } = useLocation();
  return (
    <div className="flex flex-col gap-3">
      <p className="text-caption text-muted-foreground">
        <span data-num>0</span> of <span data-num>10,000,000</span> tokens today
      </p>
      <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-input px-6 py-8">
        <h2 className="text-subheading">No routines yet</h2>
        <p className="max-w-[520px] text-muted-foreground">
          Ask gravit in Messages for something on a schedule. It answers with a card, and one
          click adds the routine here. Each run’s report lands in the Feed.
        </p>
        <Button asChild variant="outline" size="sm" className="text-sm">
          <Link to={{ pathname: "/messages", search }}>Open Messages</Link>
        </Button>
      </div>
    </div>
  );
}

const memorySections = [
  { label: "Strategies", empty: "No strategies in the memory yet." },
  { label: "Lessons", empty: "No lessons yet." },
  { label: "Decisions", empty: "No decisions yet." },
  { label: "Waiting", empty: "Nothing waits for you." },
  { label: "Health", empty: "No health checks yet." },
];

function Memory() {
  return (
    <Tabs defaultValue="Strategies" className="gap-3">
      <p className="text-muted-foreground">
        What gravit keeps: its strategies, your lessons, and the decisions with what followed them.
      </p>
      <TabsList
        aria-label="Memory"
        variant="line"
        className="w-full flex-wrap justify-start gap-x-6 gap-y-0 rounded-none border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto"
      >
        {memorySections.map(({ label }) => (
          <TabsTrigger
            key={label}
            value={label}
            className="h-auto flex-none rounded-none border-0 border-b-2 px-0 py-2.5 text-[15px]/[22px] text-muted-foreground data-[state=active]:border-brand-ink data-[state=active]:bg-transparent data-[state=active]:shadow-none"
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {memorySections.map(({ label, empty }) => (
        <TabsContent key={label} value={label}>
          {label === "Strategies" && (
            <p className="mb-3 text-caption text-muted-foreground">
              One record per strategy, newest work first. Nothing here is a conversation.
            </p>
          )}
          <p className="rounded-lg border border-dashed border-input px-6 py-8 text-muted-foreground">{empty}</p>
        </TabsContent>
      ))}
    </Tabs>
  );
}

export function Desk({ onAsk }: DeskProps) {
  return (
    <main className="relative min-w-0 flex-1 overflow-y-auto px-4 pt-5 pb-24 sm:px-6">
      <h1 className="sr-only">Desk</h1>
      <Tabs defaultValue="Feed" className="mx-auto max-w-[900px] gap-4">
        <TabsList
          aria-label="Desk"
          className="max-w-full gap-1 self-start rounded-full bg-secondary p-1 group-data-[orientation=horizontal]/tabs:h-11"
        >
          {["Feed", "Routines", "Memory"].map((tab) => (
            <TabsTrigger
              key={tab}
              value={tab}
              className="h-9 flex-none gap-2 rounded-full border-0 px-3 py-0 text-[15px]/[22px] text-muted-foreground data-[state=active]:bg-card sm:px-4"
            >
              {tab}
              {tab === "Feed" && <Badge data-num className="border-0">{freshCount}</Badge>}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="Feed"><Feed onAsk={onAsk} /></TabsContent>
        <TabsContent value="Routines"><Routines /></TabsContent>
        <TabsContent value="Memory"><Memory /></TabsContent>
      </Tabs>
    </main>
  );
}
