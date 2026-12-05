import { plainMoney } from "../src/domain/format.ts";
import type { Card } from "./family-cards-model.ts";

export type ManualCardSource = {
  limit: string;
  amount: string;
  due_date: string;
  paid: boolean;
};
type ExpectedBill =
  | { amount_cents: string; due_date: string; paid: boolean }
  | null
  | undefined;

export function centsText(v: string | null | undefined): string {
  return v == null ? "" : plainMoney(v);
}

export function manualCardSource(card: Card): {
  source: ManualCardSource;
  expectedBill: ExpectedBill;
} {
  const existing = card.manual_bill;
  return {
    source: {
      limit: centsText(card.manual_limit_cents),
      amount: centsText(existing?.amount_cents),
      due_date: existing?.due_date ?? "",
      paid: existing?.paid ?? false,
    },
    expectedBill: existing && {
      amount_cents: existing.amount_cents,
      due_date: existing.due_date,
      paid: existing.paid,
    },
  };
}

export function manualCardChanges(
  source: ManualCardSource,
  form: ManualCardSource,
  expected: {
    manual_limit_cents: Card["manual_limit_cents"];
    expectedBill: ExpectedBill;
  },
) {
  const changedBill =
    form.amount !== source.amount ||
    form.due_date !== source.due_date ||
    form.paid !== source.paid;
  const changedLimit = form.limit !== source.limit;
  if (!changedLimit && !changedBill) return null;
  return {
    ...(changedLimit
      ? { limit: form.limit, expected_limit: expected.manual_limit_cents }
      : {}),
    ...(changedBill
      ? {
          amount: form.amount,
          due_date: form.due_date,
          paid: form.paid,
          expected_bill: expected.expectedBill,
        }
      : {}),
  };
}
