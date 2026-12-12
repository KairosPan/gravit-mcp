import { lazy, Suspense, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { GravitBox, type Draft } from "@/components/composer";
import { Navigation } from "@/components/navigation";
import { Desk } from "./desk";
import { Markets } from "./markets";
import { Messages } from "./messages";
import type { Decision } from "./order-preview";
import { Theme } from "./theme";

// Keep the charting library out of the workspace routes.
const KitchenSink = lazy(() => import("./kitchen-sink"));

function ResearchPage({ page, onSend }: { page: "Desk" | "Markets"; onSend: (message: Draft) => void }) {
  const [quote, setQuote] = useState<string>();
  return (
    <>
      {page === "Desk" ? <Desk onAsk={setQuote} /> : <Markets />}
      <GravitBox context={quote} setContext={setQuote} page={page} onSend={onSend} />
    </>
  );
}

export default function App() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [decision, decide] = useState<Decision>("pending");
  const [messages, setMessages] = useState<Draft[]>([]);
  function send(message: Draft) {
    setMessages((prior) => [...prior, message]);
    if (pathname !== "/messages") navigate({ pathname: "/messages", search });
  }

  return (
    <>
      <Theme />
      <Routes>
        <Route path="/kitchen-sink" element={
          <Suspense fallback={<p className="p-6">Loading kitchen sink…</p>}><KitchenSink /></Suspense>
        } />
        <Route path="/" element={<Navigate to={{ pathname: "/kitchen-sink", search }} replace />} />
        <Route element={
          <div className="flex h-dvh min-w-0 flex-col overflow-hidden md:flex-row">
            <Navigation pending={decision === "pending"} />
            <Outlet />
          </div>
        }>
          <Route path="/messages" element={<Messages decision={decision} decide={decide} messages={messages} onSend={send} />} />
          <Route path="/desk" element={<ResearchPage key="desk" page="Desk" onSend={send} />} />
          <Route path="/markets" element={<ResearchPage key="markets" page="Markets" onSend={send} />} />
          <Route path="*" element={<Navigate to={{ pathname: "/messages", search }} replace />} />
        </Route>
      </Routes>
    </>
  );
}
