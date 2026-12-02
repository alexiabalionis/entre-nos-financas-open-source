import type { Transaction } from "@electric-sql/pglite";
import { asUser, type Database } from "./db.ts";
import type { Identity } from "./auth.ts";
import { UserError } from "./imports.ts";
import { shiftMonth } from "../domain/card-cycle.ts";
import { goalBalance } from "../domain/reserve.ts";
import { expectedDate, occurrencesBetween } from "../domain/recurrence.ts";
import {
  projectFuture,
  type FutureInput,
  type FutureResult,
  type GoalFuture,
  type Line,
  type MonthAmount,
} from "../domain/future-months.ts";
import { readCards, type CardRecurring } from "./future-plan-cards.ts";
import { readToday } from "./projection.ts";
import { readCashSnapshot } from "./projection-reads-cash.ts";
import {
  RECURRENCE_COLUMNS,
  generatedItem,
  loadDatesResolver,
  toRule,
  type RecurrenceRow,
} from "./recurrence-sync.ts";
import type { Wire } from "./copilot.ts";
import { readBankCover } from "./fixed-bank-cover.ts";
import { readRealizedSpend } from "./realized-spend.ts";
import { categoryPeriods, monthSummary } from "../domain/insights.ts";
import { readMonthFlows } from "./insights.ts";
import { addDays } from "../domain/day.ts";

// Copiloto "Futuro": monta, por família, a entrada de projectFuture a partir
// dos leitores que o app já tem (saldo, recorrências, faturas e parcelas,
// reservas, dia a dia) e roda a projeção. Só leitura, uma transação. Nenhuma
// regra de cálculo existente muda: aqui só se reúne o que os leitores devolvem.

const DEFAULT_MONTHS = 24;

type OccurrenceRow = {
  recurrence_id: string;
  occurrence_date: string;
  match_state: string;
  item_id: string;
  month: string;
  planned_cents: string | null;
  paid_cents: string | null;
  status: string;
  event_id: string | null;
  archived: boolean;
};

const monthKey = (m: string) => m.slice(0, 7);

function endOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function bucket(map: Map<string, Line[]>, month: string, line: Line) {
  map.set(month, [...(map.get(month) ?? []), line]);
}

function toAmounts(map: Map<string, Line[]>, months: string[]): MonthAmount[] {
  return months.flatMap((month) => {
    const items = map.get(month) ?? [];
    if (!items.length) return [];
    return [{ month, cents: items.reduce((s, i) => s + i.cents, 0n), items }];
  });
}

const left = (planned: string | null, paid: string | null): bigint => {
  const rest = BigInt(planned ?? "0") - BigInt(paid ?? "0");
  return rest > 0n ? rest : 0n;
};

type SeriesLines = {
  /** Meses da projeção: linha fora dele não entra. */
  horizon: Set<string>;
  income: Map<string, Line[]>;
  fixed: Map<string, Line[]>;
  paid: Map<string, Line[]>;
  cardRecurring: CardRecurring[];
};
type Amounts = { month: string; cents: bigint; paidCents: bigint };
type ManualItem = {
  id: string;
  label: string;
  purpose: string;
  month: string;
  planned_cents: string;
  paid_cents: string | null;
  due_date: string | null;
  status: string;
  event_id: string | null;
};

// Valores de uma ocorrência que já virou item do plano. Item liquidado de
// entrada some; de conta fixa vira "pago" (nada a pagar, o pago aparece no mês).
function itemAmounts(r: RecurrenceRow, item: OccurrenceRow, leftAccount: boolean): Amounts | null {
  const planned = item.planned_cents ?? r.expected_cents;
  const settled =
    item.status === "done" || item.event_id !== null || item.match_state === "detected" || leftAccount;
  const month = monthKey(item.month);
  if (r.purpose === "income") return settled ? null : { month, cents: BigInt(planned), paidCents: 0n };
  const cents = settled ? 0n : left(planned, item.paid_cents);
  return { month, cents, paidCents: settled ? BigInt(item.paid_cents ?? planned) : BigInt(planned) - cents };
}

function generatedAmounts(r: RecurrenceRow, date: string, dates: Parameters<typeof generatedItem>[2]): Amounts {
  return { month: monthKey(generatedItem(r, date, dates).month), cents: BigInt(r.expected_cents), paidCents: 0n };
}

// O Futuro é caixa: entrada e conta fixa fora do cartão contam no mês em que o
// dinheiro entra ou sai (data esperada), não no mês de planejamento (o salário
// do dia 25 que a aba Mês planeja para o mês seguinte entra aqui no próprio
// mês). Recorrente no cartão segue a competência da fatura.
function placeOccurrence(
  lines: SeriesLines,
  occ: { rule: RecurrenceRow; date: string; onCard: boolean; category: string | undefined },
  amounts: Amounts,
) {
  const { rule: r, date, onCard, category } = occ;
  const { cents, paidCents } = amounts;
  const cashDate = expectedDate(toRule(r), date);
  const month = r.purpose === "income" || !onCard ? cashDate.slice(0, 7) : amounts.month;
  if (!lines.horizon.has(month)) return;
  const key = `rec:${r.id}:${date}`;
  const line = { key, label: r.label, source: "recorrencia" as const, date: cashDate };
  if (paidCents > 0n && r.purpose !== "income" && !onCard) bucket(lines.paid, month, { ...line, cents: paidCents });
  if (cents <= 0n) return;
  if (r.purpose === "income") bucket(lines.income, month, { ...line, cents });
  else if (onCard && r.account_id)
    lines.cardRecurring.push({
      card: r.account_id, month, key, label: r.label, cents, match: r.match_text ?? r.label, ...(category ? { category } : {}),
    });
  else bucket(lines.fixed, month, { ...line, cents });
}

// Item manual do plano: despesa e entrada ainda em aberto; o já pago vai para "paid".
function placeManualItem(lines: SeriesLines, i: ManualItem) {
  const month = monthKey(i.month);
  const settled = i.status === "done" || i.event_id !== null;
  if (!lines.horizon.has(month) || (settled && i.purpose === "income")) return;
  const cents = settled ? 0n : i.purpose === "income" ? BigInt(i.planned_cents) : left(i.planned_cents, i.paid_cents);
  const line = { key: `item:${i.id}`, label: i.label, source: "plano" as const, ...(i.due_date ? { date: i.due_date } : {}) };
  if (i.purpose === "expense") {
    const paidCents = settled ? BigInt(i.paid_cents ?? i.planned_cents) : BigInt(i.planned_cents) - cents;
    if (paidCents > 0n) bucket(lines.paid, month, { ...line, cents: paidCents });
  }
  if (cents <= 0n) return;
  bucket(i.purpose === "income" ? lines.income : lines.fixed, month, { ...line, cents });
}

// Entradas e contas fixas: ocorrências das séries ativas e itens manuais do plano.
async function readSeriesAndItems(
  tx: Transaction,
  familyId: string,
  months: string[],
  today: string,
) {
  const horizon = new Set(months);
  const resolver = await loadDatesResolver(tx, familyId);
  // Conta fixa cujo Pix/débito já saiu da conta (linha do banco ainda sem
  // lançamento): já está fora do saldo de partida, então conta como paga.
  // Agendado (data futura) segue a pagar; cartão segue pela fatura (match).
  const cover = await readBankCover(tx, familyId, months.slice(0, 1));
  const leftAccount = (itemId: string) => {
    const c = cover.get(itemId);
    return c !== undefined && c.source === "checking" && c.transaction_date <= today;
  };
  const rules = (
    await tx.query<RecurrenceRow>(
      `SELECT ${RECURRENCE_COLUMNS} FROM recurrences WHERE household_id=$1 AND NOT paused`,
      [familyId],
    )
  ).rows;
  const occurrences = (
    await tx.query<OccurrenceRow>(
      `SELECT o.recurrence_id,o.occurrence_date::text,o.match_state,i.id AS item_id,i.month::text AS month,
         i.planned_cents::text,i.paid_cents::text,i.status,i.event_id,i.archived
       FROM recurrence_occurrences o
       JOIN monthly_items i ON i.household_id=o.household_id AND i.id=o.monthly_item_id
       WHERE o.household_id=$1`,
      [familyId],
    )
  ).rows;
  const materialized = new Map(occurrences.map((o) => [`${o.recurrence_id}|${o.occurrence_date}`, o]));
  const categoryNames = new Map(
    (await tx.query<{ id: string; name: string }>("SELECT id::text,name FROM categories WHERE household_id=$1", [familyId])).rows.map(
      (c) => [c.id, c.name],
    ),
  );
  const from = shiftMonth(months[0], -1) + "-01";
  const through = endOfMonth(shiftMonth(months[months.length - 1], 1));

  const lines: SeriesLines = {
    horizon,
    income: new Map(),
    fixed: new Map(),
    // Contas fixas já pagas (no todo ou em parte): só para mostrar o mês inteiro.
    // Já saíram do saldo de partida, então não entram de novo na conta.
    paid: new Map(),
    cardRecurring: [],
  };

  for (const r of rules) {
    const dates = resolver(r);
    for (const date of occurrencesBetween(toRule(r), from, through)) {
      const item = materialized.get(`${r.id}|${date}`);
      // O item gerado manda: respeita a edição de valor e o que já foi pago.
      // Ocorrência cancelada (item arquivado) não volta pela regra.
      if (item?.archived) continue;
      const amounts = item ? itemAmounts(r, item, leftAccount(item.item_id)) : generatedAmounts(r, date, dates);
      if (!amounts) continue;
      const category = r.category_id ? categoryNames.get(r.category_id) : undefined;
      placeOccurrence(lines, { rule: r, date, onCard: Boolean(dates && r.account_id), category }, amounts);
    }
  }
  const { income, fixed, paid, cardRecurring } = lines;

  // Itens manuais do plano (fora de série): despesa e entrada ainda em aberto.
  const manual = (
    await tx.query<ManualItem>(
      `SELECT i.id,i.label,i.purpose,i.month::text,i.planned_cents::text,i.paid_cents::text,i.due_date::text,i.status,i.event_id
       FROM monthly_items i
       WHERE i.household_id=$1 AND NOT i.archived AND NOT i.derived AND i.currency='BRL'
         AND i.purpose IN ('expense','income') AND i.planned_cents IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM recurrence_occurrences o WHERE o.household_id=i.household_id AND o.monthly_item_id=i.id)`,
      [familyId],
    )
  ).rows;
  for (const i of manual) placeManualItem(lines, i);
  return {
    income: toAmounts(income, months),
    fixed: toAmounts(fixed, months),
    paidFixed: toAmounts(paid, months),
    cardRecurring,
  };
}

async function readGoals(tx: Transaction, familyId: string, today: string): Promise<GoalFuture[]> {
  const goals = (
    await tx.query<{
      id: string;
      name: string;
      status: "active" | "paused";
      location: "same_account" | "elsewhere" | null;
      target_cents: string;
      deadline_month: string | null;
      priority: number;
    }>(
      `SELECT id,name,status,location,target_cents::text,to_char(deadline_month,'YYYY-MM') AS deadline_month,priority
       FROM goals WHERE household_id=$1 AND status IN ('active','paused') ORDER BY priority,created_at`,
      [familyId],
    )
  ).rows;
  const movements = (
    await tx.query<{ goal_id: string; plan_id: string | null; kind: "deposit" | "withdrawal"; cents: string; bank_transaction_id: string | null; voided: boolean }>(
      `SELECT goal_id,plan_id,kind,cents::text,bank_transaction_id,voided_at IS NOT NULL AS voided
       FROM reserve_movements WHERE household_id=$1`,
      [familyId],
    )
  ).rows;
  const plans = (
    await tx.query<{ id: string; goal_id: string; month: string; planned_cents: string }>(
      `SELECT id,goal_id,to_char(month,'YYYY-MM') AS month,planned_cents::text FROM reserve_plans
       WHERE household_id=$1 AND superseded_by IS NULL ORDER BY month`,
      [familyId],
    )
  ).rows;
  const start = today.slice(0, 7);
  return goals.map((g) => {
    const mine = movements.filter((m) => m.goal_id === g.id);
    const saved = goalBalance(mine.map((m) => ({ kind: m.kind, cents: BigInt(m.cents), bank_transaction_id: m.bank_transaction_id, voided: m.voided }))).saved;
    const list = plans.filter((p) => p.goal_id === g.id).map((p) => ({ id: p.id, month: p.month, planned: BigInt(p.planned_cents) }));
    return {
      id: g.id,
      name: g.name,
      status: g.status,
      location: g.location,
      target: BigInt(g.target_cents),
      saved,
      deadlineMonth: g.deadline_month,
      priority: g.priority,
      plans: remainingPlans(list, mine, start),
    };
  });
}

type MonthAmountPlan = GoalFuture["plans"][number];
type PlanRow = { id: string; month: string; planned: bigint };
type GoalMovement = { plan_id: string | null; kind: "deposit" | "withdrawal"; cents: string; voided: boolean };

// Aportes planejados de uma meta. No mês corrente só falta o que ainda não foi
// separado para o plano.
function remainingPlans(list: PlanRow[], movements: GoalMovement[], start: string): MonthAmountPlan[] {
  const current = list.find((p) => p.month === start);
  const deposited = current
    ? movements.filter((m) => !m.voided && m.kind === "deposit" && m.plan_id === current.id).reduce((s, m) => s + BigInt(m.cents), 0n)
    : 0n;
  const out = list.map((p) => ({ month: p.month, planned: p.month === start && deposited > 0n ? (p.planned > deposited ? p.planned - deposited : 0n) : p.planned }));
  // Sem plano no mês seguinte, o aporte cheio volta (o restante vale só para este mês).
  if (current && deposited > 0n && !list.some((p) => p.month === shiftMonth(start, 1)))
    out.push({ month: shiftMonth(start, 1), planned: current.planned });
  return out;
}

// Sinais do mês corrente por categoria: gasto até hoje, mesmos dias do mês
// passado e teto planejado (BRL). Mesma fonte do Panorama.
async function readSignals(tx: Transaction, familyId: string, today: string) {
  const month = today.slice(0, 7);
  // Mesma janela do Panorama (12 meses até hoje): a sobra dos meses fechados
  // decide o que cabe no Simular; o mês por categoria sai do mesmo gasto.
  const scope = { familyId, from: `${shiftMonth(month, -11)}-01`, to: addDays(today, 1) };
  const spend = await readRealizedSpend(tx, scope);
  const rows = categoryPeriods(spend, today).month;
  const flows = await readMonthFlows(tx, scope, spend);
  const summary = monthSummary(flows, month);
  const closed = flows.filter((m) => m.month < month && (m.in > 0n || m.out > 0n));
  const budgets = await tx.query<{ name: string; planned: string }>(
    `SELECT c.name,b.planned_cents::text AS planned FROM budgets b
     JOIN categories c ON c.household_id=b.household_id AND c.id=b.category_id
     WHERE b.household_id=$1 AND b.month=$2::date AND b.currency='BRL' AND b.planned_cents IS NOT NULL`,
    [familyId, `${month}-01`],
  );
  const planned = new Map(budgets.rows.map((r) => [r.name, BigInt(r.planned)]));
  return {
    categories: rows.map((r) => ({
      name: r.name,
      cents: r.cents,
      prev: r.prev,
      budget: planned.get(r.name) ?? null,
    })),
    history: summary
      ? { avg: summary.keptAvg, kept: closed.map((m) => ({ month: m.month, cents: m.in - m.out })) }
      : null,
  };
}

// Avisos que a tela mostra junto da projeção: o que ficou de fora ou é incerto.
function buildPremises(
  snapshot: Pick<Awaited<ReturnType<typeof readCashSnapshot>>, "snapshotDate" | "unbounded">,
  goals: GoalFuture[],
  today: string,
): string[] {
  const premises: string[] = [
    "Itens de cartão planejados à mão não entram: a fatura vem do banco e das parcelas.",
    "Contas fixas e entradas vêm das séries ativas; itens já pagos ou recebidos ficam de fora.",
  ];
  if (snapshot.snapshotDate === null)
    premises.push("Sem saldo confirmado: a projeção parte de zero.");
  else if (snapshot.snapshotDate < today)
    premises.push(`O saldo foi lido em ${snapshot.snapshotDate.split("-").reverse().join("/")}: movimentos desde então podem não estar refletidos.`);
  if (snapshot.unbounded.length)
    premises.push("Há conta no caixa sem saldo informado: ela não entra no ponto de partida.");
  for (const g of goals.filter((x) => x.location === null && x.saved > 0n))
    premises.push(`Não sabemos onde está "${g.name}": tratada como fora da conta. Se estiver na conta, o saldo livre é menor.`);
  return premises;
}

export async function readFuture(
  db: Database,
  user: Identity,
  opts: { months?: number; today?: string } = {},
): Promise<{ input: FutureInput; result: FutureResult }> {
  const months = opts.months ?? DEFAULT_MONTHS;
  if (!Number.isInteger(months) || months < 3 || months > 36)
    throw new UserError("Escolha entre 3 e 36 meses.");
  return asUser(db, user.userId, async (tx) => {
    const today = opts.today ?? (await readToday(tx));
    const startMonth = today.slice(0, 7);
    const list = Array.from({ length: months }, (_, i) => shiftMonth(startMonth, i));

    const snapshot = await readCashSnapshot(tx, user.familyId);
    const goals = await readGoals(tx, user.familyId, today);
    const series = await readSeriesAndItems(tx, user.familyId, list, today);
    const cards = await readCards(tx, user.familyId, today, list, series.cardRecurring);

    // Dia a dia: não é projetado (decisão da pessoa, 15/11/2026). A folga do
    // mês é o que sobra para ele depois das contas fixas e da fatura.
    const everyday = { weekly: null, source: "ausente" as const };

    const separated = goals
      .filter((g) => g.location === "same_account" && g.saved > 0n)
      .reduce((s, g) => s + g.saved, 0n);
    const fixedAvg =
      series.fixed.slice(0, 12).reduce((s, m) => s + m.cents, 0n) / BigInt(Math.max(1, Math.min(12, list.length)));
    const everydayMonthly = everyday.weekly === null ? 0n : (everyday.weekly * 52n) / 12n;

    const premises = buildPremises(snapshot, goals, today);
    const signals = await readSignals(tx, user.familyId, today);
    const input: FutureInput = {
      today,
      startMonth,
      months,
      startBalance: snapshot.sConf - separated,
      snapshotDate: snapshot.snapshotDate,
      income: series.income,
      fixed: series.fixed,
      paidFixed: series.paidFixed,
      everyday,
      cards,
      goals,
      essentialsMonthly: fixedAvg + everydayMonthly,
      premises,
      signals,
    };
    return { input, result: projectFuture(input) };
  });
}

export type FutureRead = Awaited<ReturnType<typeof readFuture>>;
export type FutureWire = Wire<FutureRead>;

function stringify(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(stringify);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stringify(v)]));
  return value;
}
export function toFutureWire(read: FutureRead): FutureWire {
  return stringify(read) as FutureWire;
}
