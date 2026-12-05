import type { Transaction } from "@electric-sql/pglite";
import { billForDueMonth } from "../domain/card-competence.ts";
import { shiftMonth } from "../domain/card-cycle.ts";
import type { BillPayment } from "../domain/projection-bills.ts";
import type { CardCompetenceContext } from "./card-competence.ts";

export type BankBill = {
  id: string;
  bank_account_id: string;
  local_account_id: string;
  remote_id: string;
  due_date: string;
  close_date: string | null;
  total_cents: string | null;
  raw_total: string;
  needs_review: boolean;
  read_at: string;
  payments: { id?: string; cents?: string | null; date?: string; covered?: boolean }[];
};

export type ManualBill = {
  account_id: string;
  month: string;
  amount_cents: string;
  due_date: string;
  paid: boolean;
};

export const statementKey = (account: string, due: string) => `${account}|${due}`;

// Leituras de fatura da família. O ciclo seguinte também é necessário porque
// o Open Finance pode reportar nele um pagamento da fatura anterior.
export async function readStatementPayments(
  tx: Transaction,
  family: string,
  competence: CardCompetenceContext,
  months: string[],
  today: string,
) {
  const empty = { bank: [] as BankBill[], manual: [] as ManualBill[], payments: new Map<string, BillPayment[]>() };
  if (!months.length) return empty;
  const ordered = [...months].sort();
  const lower = `${shiftMonth(ordered[0], -1)}-01`;
  const upper = `${shiftMonth(ordered.at(-1)!, 2)}-01`;
  const [bankResult, manualResult] = await Promise.all([
    tx.query<BankBill>(
      `SELECT DISTINCT ON (ba.local_account_id,b.due_date) b.id,ba.local_account_id,b.bank_account_id,b.remote_id::text,b.due_date::text,
         b.close_date::text,b.total_cents::text,b.raw_total,b.needs_review,b.read_at::text,b.payments
       FROM bank_card_bills b JOIN bank_accounts ba ON ba.id=b.bank_account_id AND ba.household_id=b.household_id
       WHERE b.household_id=$1 AND ba.local_account_id IS NOT NULL AND b.due_date>=$2 AND b.due_date<$3
       ORDER BY ba.local_account_id,b.due_date,ba.active DESC,b.read_at DESC,b.id`, [family, lower, upper]),
    tx.query<ManualBill>(
      `SELECT account_id,to_char(month,'YYYY-MM') AS month,amount_cents::text,due_date::text,paid
       FROM manual_card_bills WHERE household_id=$1 AND month>=$2 AND month<$3`, [family, lower, upper]),
  ]);
  const bank = bankResult.rows;
  const manual = manualResult.rows.filter((b) => !bank.some((r) =>
    r.local_account_id === b.account_id && r.due_date.startsWith(b.month),
  ));
  const wanted = new Set(months);
  const eligible = new Map<string, { key: string; start: string; due: string }[]>();
  function addStatement(card: string, due: string, close: string | null, manual: boolean) {
    const knownClose = close ?? billForDueMonth(competence.versions.get(card) ?? [], due.slice(0, 7))?.closeDate;
    const start = knownClose ?? (manual ? `${due.slice(0, 7)}-01` : null);
    if (!start || start > due) return;
    const list = eligible.get(card) ?? [];
    list.push({ key: statementKey(card, due), start, due });
    eligible.set(card, list);
  }
  for (const b of bank) addStatement(b.local_account_id, b.due_date, b.close_date, false);
  for (const b of manual) addStatement(b.account_id, b.due_date, null, true);

  const payments = new Map<string, BillPayment[]>();
  if (!eligible.size) return { bank, manual, payments };
  const ledger = (await tx.query<{ id: string; card: string; date: string; cents: string }>(
    `SELECT e.id,e.counter_account_id AS card,e.transaction_date::text AS date,(-e.amount_cents)::text AS cents
     FROM economic_events e
     WHERE e.household_id=$1 AND e.kind='card_payment' AND e.cancelled_at IS NULL
       AND e.currency='BRL' AND e.amount_cents<0
       AND e.counter_account_id=ANY($2::uuid[]) AND e.transaction_date BETWEEN $3 AND $4
       AND NOT EXISTS (SELECT 1 FROM bank_transactions b WHERE b.household_id=e.household_id AND b.event_id=e.id
         AND (b.changed OR b.missing OR (b.provider_status<>'POSTED' AND b.transaction_date>=$4::date)))`,
    [family, [...eligible.keys()], lower, today],
  )).rows;

  const keyForPayment = (card: string, date: string) => {
    const matches = (eligible.get(card) ?? []).filter((b) => b.start <= date && date <= b.due);
    return matches.length === 1 && wanted.has(matches[0].due.slice(0, 7)) ? matches[0].key : null;
  };
  const ledgerCount = new Map<string, number>();
  function save(key: string, id: string, cents: bigint, date: string) {
    const list = payments.get(key) ?? [];
    list.push({ id, cents, date, covered: true });
    payments.set(key, list);
  }
  for (const p of ledger) {
    const key = keyForPayment(p.card, p.date);
    if (!key) continue;
    const match = `${key}|${BigInt(p.cents)}`;
    ledgerCount.set(match, (ledgerCount.get(match) ?? 0) + 1);
    save(key, p.id, BigInt(p.cents), p.date);
  }
  const seen = new Set<string>();
  for (const bill of bank) {
    for (const [i, p] of (bill.payments ?? []).entries()) {
      if (p.cents == null || !p.date || p.date > today || BigInt(p.cents) <= 0n) continue;
      const pid = `${bill.local_account_id}:${p.id ?? `${bill.id}:${i}`}`;
      if (seen.has(pid)) continue;
      seen.add(pid);
      const key = keyForPayment(bill.local_account_id, p.date);
      if (!key) continue;
      // A data que o banco exibe para o pagamento pode diferir da data no
      // extrato. Na mesma fatura, evidências do mesmo valor são conciliadas
      // uma a uma antes de somar novos pagamentos.
      const match = `${key}|${BigInt(p.cents)}`;
      const alreadyCovered = ledgerCount.get(match) ?? 0;
      if (alreadyCovered > 0) ledgerCount.set(match, alreadyCovered - 1);
      else save(key, `bank:${pid}`, BigInt(p.cents), p.date);
    }
  }
  return { bank, manual, payments };
}
