import type { readCards, readCardProjection } from "../src/server/cards.ts";
import type { cardOverview } from "../src/domain/card-overview.ts";
import { brDate } from "../src/domain/format.ts";

export type Cards = Awaited<ReturnType<typeof readCards>>;
export type Card = Cards[number];
export type CardProjection = Awaited<ReturnType<typeof readCardProjection>>;
type ProjectionMonth = CardProjection["cards"][number]["months"][number];
type OverviewRow = ReturnType<typeof cardOverview>["rows"][number];

export type Money = (v: string | null) => string;
export type ChipTone = "ok" | "warn" | "accent" | "neutral";
export type BillView = {
  key: string;
  title: string;
  amount: string;
  status: { tone: ChipTone; label: string } | null;
  payment: { paid: string | null; remaining: string | null } | null;
  sub: string;
  reviewNote: boolean;
  paidNote: string | null;
};

const REVIEW_STATUS = { tone: "warn", label: "A conferir" } as const;
const ESTIMATE_STATUS = { tone: "accent", label: "Estimativa" } as const;
const CLOSED_STATUS = { tone: "ok", label: "Fechada" } as const;

function projectionSourceLabel(source: ProjectionMonth["source"]): string {
  if (source === "bank") return "Informado pelo banco";
  if (source === "cycle") return "Estimado pelo ciclo";
  return "Banco e estimativa";
}

function hasPaid(paid: string | null): paid is string {
  return !!paid && paid !== "0";
}

function fromProjection(
  c: Card,
  p: ProjectionMonth,
  money: Money,
): BillView {
  const hasReviewBill = c.bills.some((b) => b.needs_review);
  const isClosedBank =
    p.source === "bank" && !p.provisional && !hasReviewBill;
  const status = isClosedBank
    ? CLOSED_STATUS
    : hasReviewBill && p.source === "bank"
      ? REVIEW_STATUS
      : ESTIMATE_STATUS;
  const dueLabel = c.projection ? brDate(c.projection.due_date) : null;
  const amount =
    hasReviewBill && p.bank_cents === "0" && p.cycle_cents === "0"
      ? "Conferir valor"
      : money(p.total_cents);
  return {
    key: "projection",
    title: "Fatura do mês",
    amount,
    status,
    payment: null,
    sub:
      projectionSourceLabel(p.source) +
      (dueLabel ? ` · vence ${dueLabel}` : "") +
      (p.provisional ? " · provisório" : "") +
      (p.purchase_count ? ` · ${p.purchase_count} compra(s)` : ""),
    reviewNote: hasReviewBill,
    paidNote: null,
  };
}

function fromBankBill(b: Card["bills"][number], money: Money): BillView {
  return {
    key: b.id,
    title: "Saldo da fatura",
    amount: b.needs_review ? "Conferir valor" : money(b.remaining_cents),
    status: b.needs_review ? REVIEW_STATUS : null,
    payment: b.needs_review
      ? null
      : { paid: b.paid_cents, remaining: b.remaining_cents },
    sub: "Vencimento: " + brDate(b.due_date),
    reviewNote: b.needs_review,
    paidNote: hasPaid(b.paid_cents)
      ? `Total ${money(b.total_cents)} · Pago ${money(b.paid_cents)}`
      : null,
  };
}

function fromEstimate(
  p: NonNullable<Card["projection"]>,
  money: Money,
): BillView {
  return {
    key: "estimate",
    title: "Estimativa para " + brDate(p.due_date),
    amount: money(p.total_cents),
    status: p.needs_review ? REVIEW_STATUS : ESTIMATE_STATUS,
    payment: null,
    sub: `Compras de ${brDate(p.start_date)} a ${brDate(p.close_date)} · ${p.purchase_count} compra(s)`,
    reviewNote: false,
    paidNote: null,
  };
}

function fromPosition(c: Card, money: Money): BillView {
  return {
    key: "position",
    title: "Posição atual do cartão",
    amount: money(c.balance_cents),
    status: { tone: "neutral", label: "Posição atual" },
    payment: null,
    sub: c.credit_due_date
      ? "Vencimento informado: " + brDate(c.credit_due_date)
      : "Sem fatura fechada neste mês",
    reviewNote: false,
    paidNote: null,
  };
}

function fromManual(
  m: NonNullable<Card["manual_bill"]>,
  money: Money,
): BillView {
  return {
    key: "manual",
    title: "Saldo da fatura informada",
    amount: money(m.remaining_cents),
    status: null,
    payment: { paid: m.paid_cents, remaining: m.remaining_cents },
    sub: "Vencimento: " + brDate(m.due_date),
    reviewNote: false,
    paidNote: hasPaid(m.paid_cents)
      ? `Total ${money(m.amount_cents)} · Pago ${money(m.paid_cents)}`
      : null,
  };
}

/** Faturas que o cartão mostra: projeção do mês, faturas do banco, estimativa, posição ou fatura manual. */
export function resolveCardBills(
  c: Card,
  projection: CardProjection | null,
  month: string,
  money: Money,
): BillView[] {
  if (!c.connected) return c.manual_bill ? [fromManual(c.manual_bill, money)] : [];
  const projBill = projection?.cards
    .find((p) => p.account_id === c.local_account_id)
    ?.months.find((m) => m.due_month === month);
  if (projBill && !c.bills[0]) return [fromProjection(c, projBill, money)];
  if (c.bills[0]) return c.bills.map((b) => fromBankBill(b, money));
  if (c.projection) return [fromEstimate(c.projection, money)];
  return [fromPosition(c, money)];
}

export type LimitView = {
  total: string;
  ratio: number;
  tone: "danger" | "warn" | "accent";
};

/** Limite do cartão (do banco ou informado) com a porcentagem usada e o tom da barra. */
export function resolveLimit(c: Card): LimitView | null {
  const total = c.connected ? c.credit_limit_cents : c.manual_limit_cents;
  if (total === null) return null;
  const totalBig = BigInt(total);
  const usedBig =
    c.committed_credit_cents !== null ? BigInt(c.committed_credit_cents) : null;
  const ratio =
    totalBig > 0n && usedBig !== null
      ? Math.min(100, Math.max(0, Number((usedBig * 100n) / totalBig)))
      : 0;
  const tone = ratio >= 90 ? "danger" : ratio >= 75 ? "warn" : "accent";
  return { total, ratio, tone };
}

export function summaryView(
  row: OverviewRow,
  money: Money,
): { meta: string; amount: string } {
  return {
    meta: row.source + (row.due_date ? " · " + brDate(row.due_date) : ""),
    amount: row.amount_cents === null ? "—" : money(row.amount_cents),
  };
}

// Vencimento − N dias, em UTC puro (mesma convenção T12:00:00Z do app).
export function minusDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// Sem ciclo salvo, pré-preenche com o que o banco retornou e estima o fechamento
// em vencimento − 10 dias; a pessoa confirma, nada grava sozinho.
export function cycleDefaults(
  cycle: Card["cycle"],
  cycleSchedule: Card["cycle_schedule"],
  creditDue: string | null,
  creditClose: string | null,
) {
  return {
    dueDefault:
      cycleSchedule?.open_due_date ??
      cycle?.effective_due_date ??
      creditDue ??
      "",
    closeDefault:
      cycleSchedule?.open_close_date ??
      cycle?.effective_close_date ??
      creditClose ??
      (creditDue ? minusDays(creditDue, 10) : ""),
    closeEstimated: !cycle && !creditClose && creditDue !== null,
  };
}

export function cycleSummary(
  cycle: Card["cycle"],
  creditDue: string | null,
): string {
  if (cycle)
    return `Ciclo informado: fecha dia ${cycle.closing_day} · vence dia ${cycle.due_day}`;
  return creditDue !== null
    ? "Confirmar fechamento e vencimento sugeridos pelo banco"
    : "Informar fechamento e vencimento";
}

export function cycleSuccessMessage(result: {
  action?: string;
  valid_from?: string | null;
  first_close_date?: string | null;
  first_due_date?: string | null;
}): string {
  if (result.action === "schedule" || result.action === "replace_future")
    return `Mudança agendada a partir de ${brDate(result.valid_from ?? "")}. A primeira fatura no novo ciclo fecha em ${brDate(result.first_close_date ?? "")} e vence em ${brDate(result.first_due_date ?? "")}.`;
  if (result.action === "cancel_future")
    return "Mudança cancelada. O ciclo atual continua valendo.";
  if (result.action === "unchanged")
    return "Nada mudou: esse já é o ciclo do cartão.";
  return "Ciclo salvo.";
}
