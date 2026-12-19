import { Check } from "lucide-react";

import { Button } from "@/components/ui/button";

export type Decision = "pending" | "approved" | "declined";

const states = {
  pending: { label: "Needs your approval", color: "bg-warn-soft text-warn-text" },
  approved: { label: "Approved", color: "bg-up-soft text-up-text" },
  declined: { label: "Declined", color: "bg-secondary text-muted-foreground" },
};

// A self-contained demonstration. No account, signing or order APIs.
export function OrderPreview({ decision, decide }: {
  decision: Decision;
  decide: (decision: Decision) => void;
}) {
  const status = states[decision];
  return (
    <section aria-label="Sample paper order" className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-subheading">Buy <span data-num>2</span> NVDA</h2>
        <span role="status" className={`rounded-full px-2 py-0.5 text-caption ${status.color}`}>{status.label}</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 [&_dt]:text-caption [&_dt]:text-muted-foreground">
        <div><dt>Side</dt><dd className="text-up-text">Buy</dd></div>
        <div><dt>Type</dt><dd>Limit · Day</dd></div>
        <div><dt>Limit price</dt><dd className="text-[13px]" data-num>$120.00</dd></div>
        <div><dt>Est. cost</dt><dd className="text-[13px]" data-num>$240.00</dd></div>
      </dl>
      <p className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
        <span className="rounded-full border border-border px-2 py-0.5 text-foreground">Paper</span>
        paper-1 · Account seat · est. cost at the limit price
      </p>
      {decision === "pending" ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => decide("declined")}>Decline</Button>
          <Button onClick={() => decide("approved")}><Check />Approve</Button>
        </div>
      ) : (
        <div className={`flex flex-wrap items-center gap-2 rounded-md px-3 py-2.5 ${status.color}`}>
          {decision === "approved" ? <><Check size={16} />Sample approved. No order was sent.</> : "Not placed. Nothing was sent to the Account."}
          <button type="button" className="ml-auto text-caption underline" onClick={() => decide("pending")}>Reset</button>
        </div>
      )}
    </section>
  );
}
