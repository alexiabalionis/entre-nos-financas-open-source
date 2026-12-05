"use client";
import type { ReactNode } from "react";
import { StatusChip } from "./ds/status-chip";
import type { BillView } from "./family-cards-model.ts";

export function CardBill({ bill }: { bill: BillView }) {
  return (
    <Bill
      title={bill.title}
      amount={bill.amount}
      status={
        bill.payment ? (
          <BillPaymentStatus
            paid={bill.payment.paid}
            remaining={bill.payment.remaining}
          />
        ) : (
          bill.status && (
            <StatusChip tone={bill.status.tone} label={bill.status.label} />
          )
        )
      }
      sub={bill.sub}
    >
      {bill.reviewNote && (
        <small className="block text-xs text-warn">
          O provedor retornou um valor que precisa de conferência no banco.
        </small>
      )}
      {bill.paidNote && (
        <small className="block text-xs text-muted">{bill.paidNote}</small>
      )}
    </Bill>
  );
}

function BillPaymentStatus({ paid, remaining }: { paid: string | null; remaining: string | null }) {
  if (!paid || paid === "0") return <StatusChip tone="neutral" label={remaining === "0" ? "Sem saldo" : "Em aberto"} />;
  return remaining === "0"
    ? <StatusChip tone="ok" label="Paga" />
    : <StatusChip tone="warn" label="Paga em parte" />;
}

function Bill({
  title,
  sub,
  amount,
  status,
  children,
}: {
  title: string;
  sub: ReactNode;
  amount: string;
  status?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border bg-surface-2/60 p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm font-medium text-ink">{title}</strong>
            {status}
          </div>
          <small className="mt-0.5 block text-xs text-muted">{sub}</small>
        </div>
        <strong className="font-numeric text-sm font-semibold whitespace-nowrap tabular-nums text-ink">{amount}</strong>
      </div>
      {children}
    </div>
  );
}
