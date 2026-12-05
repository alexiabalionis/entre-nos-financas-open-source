import type { paymentReminders } from "./reminders.ts";

type AgendaCard = {
  id: string;
  local_account_id: string;
  name: string;
  manual_bill: { amount_cents: string; due_date: string; paid: boolean; remaining_cents?: string | null } | null;
  bills: readonly { id?: string; needs_review: boolean; due_date: string; remaining_cents?: string | null }[];
  projection: { total_cents: string; due_date: string; needs_review: boolean } | null;
};

type AgendaEntry = {
  source: "plan" | "manual" | "cycle" | "bank" | "bank-review";
  id: string;
  target: string;
  title: string;
  due_date: string;
  amount_cents: string | null;
};

export function paymentAgenda(
  cards: readonly AgendaCard[],
  planned: ReturnType<typeof paymentReminders>["dated"],
): AgendaEntry[] {
  const rows: AgendaEntry[] = planned.map((item) => ({
    source: "plan",
    id: item.id,
    target: item.id,
    title: item.label,
    due_date: item.due_date!,
    amount_cents: item.planned_cents === null ? null : item.remaining_cents,
  }));

  for (const card of cards) {
    const base = { id: card.id, target: card.local_account_id, title: card.name };
    const { bills, manual_bill: manual, projection } = card;
    if (bills.length) {
      const due = bills.filter((bill) => bill.needs_review).map((bill) => bill.due_date).sort()[0];
      if (due)
        rows.push({ ...base, source: "bank-review", due_date: due, amount_cents: null });
      for (const bill of bills) {
        if (bill.needs_review || BigInt(bill.remaining_cents ?? "0") <= 0n) continue;
        rows.push({ ...base, id: bill.id ?? `${card.id}:${bill.due_date}`, source: "bank",
          due_date: bill.due_date, amount_cents: bill.remaining_cents! });
      }
    } else if (manual) {
      const remaining = manual.remaining_cents ?? manual.amount_cents;
      if (!manual.paid && BigInt(remaining) > 0n)
        rows.push({
          ...base, source: "manual", due_date: manual.due_date,
          amount_cents: remaining,
        });
    } else if (projection && !projection.needs_review && BigInt(projection.total_cents) > 0n) {
      rows.push({
        ...base, source: "cycle", due_date: projection.due_date,
        amount_cents: projection.total_cents,
      });
    }
  }

  return rows.sort((a, b) =>
    a.due_date.localeCompare(b.due_date) || a.title.localeCompare(b.title, "pt-BR"),
  );
}
