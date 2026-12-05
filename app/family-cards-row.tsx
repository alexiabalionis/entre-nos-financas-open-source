"use client";
import { Button } from "./button";
import { LimitBar } from "./ds/limit-bar";
import { CardBill } from "./family-cards-bill.tsx";
import { CycleForm } from "./family-cards-cycle-form.tsx";
import { ManualCardForm } from "./family-cards-manual-form.tsx";
import {
  resolveLimit,
  type BillView,
  type Card,
  type Money,
} from "./family-cards-model.ts";

export function CardRow({
  card: c,
  colorIndex,
  summary,
  open,
  onToggle,
  bills,
  money,
  hidden,
  month,
  reader,
  onReview,
  onRefresh,
}: {
  card: Card;
  colorIndex: number;
  summary: { meta: string; amount: string };
  open: boolean;
  onToggle: () => void;
  bills: BillView[];
  money: Money;
  hidden: boolean;
  month: string;
  reader: boolean;
  onReview: (account: string) => void;
  onRefresh: () => Promise<void>;
}) {
  return (
    <details
      id={"card-" + c.local_account_id}
      className="credit-account border-t border-border first:border-t-0"
      open={open}
    >
      <summary
        className="credit-bank-summary flex cursor-pointer list-none items-center gap-3 py-3 after:opacity-60 after:content-['⌄'] [&::-webkit-details-marker]:hidden"
        onClick={(event) => {
          event.preventDefault();
          onToggle();
        }}
      >
        <span
          className={"size-3 shrink-0 rounded-full card-color-" + (colorIndex % 5)}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <strong className="block text-sm font-medium">
            {c.name}
            {c.last_four ? " · " + c.last_four : ""}
          </strong>
          <small className="block text-xs opacity-60">{summary.meta}</small>
        </span>
        <strong className="text-sm font-medium whitespace-nowrap tabular-nums">
          {summary.amount}
        </strong>
      </summary>
      <div className="credit-bank-detail flex flex-col gap-3 pb-3">
        {bills.map((bill) => (
          <CardBill key={bill.key} bill={bill} />
        ))}
        <CardLimit card={c} money={money} hidden={hidden} />
        {c.credit_limits_review && (
          <p className="ds-caption text-xs text-warn">
            Os limites retornados precisam de conferência no banco.
          </p>
        )}
        {c.bills_read_ok === false && (
          <p className="ds-caption text-xs text-muted">
            A consulta detalhada de faturas não ficou disponível nesta
            leitura. Os dados anteriores foram preservados.
          </p>
        )}
        {!c.connected && (
          <ManualCardForm
            key={c.id + month}
            card={c}
            month={month}
            reader={reader}
            onRefresh={onRefresh}
          />
        )}
        {c.connected && (
          <CycleForm
            accountId={c.local_account_id}
            cycle={c.cycle}
            cycleSchedule={c.cycle_schedule}
            creditDue={c.credit_due_date}
            creditClose={c.credit_close_date}
            reader={reader}
            onRefresh={onRefresh}
          />
        )}
        {c.connected && (
          <Button type="button" onClick={() => onReview(c.local_account_id)}>
            Ver compras no Extrato
          </Button>
        )}
      </div>
    </details>
  );
}

function CardLimit({
  card,
  money,
  hidden,
}: {
  card: Card;
  money: Money;
  hidden: boolean;
}) {
  const limit = resolveLimit(card);
  if (!limit) return null;
  return (
    <LimitBar
      usedLabel="Limite usado"
      usedValue={money(card.committed_credit_cents)}
      availableLabel="Disponível"
      availableValue={
        card.available_credit_cents !== null
          ? money(card.available_credit_cents)
          : undefined
      }
      totalLabel="Limite total"
      totalValue={money(limit.total)}
      ratio={hidden ? 0 : limit.ratio}
      tone={hidden ? "accent" : limit.tone}
    />
  );
}
