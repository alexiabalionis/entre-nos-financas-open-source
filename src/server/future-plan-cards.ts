import type { Transaction } from "@electric-sql/pglite";
import { shiftMonth } from "../domain/card-cycle.ts";
import { reconcileBill } from "../domain/projection-bills.ts";
import type { Quality } from "../domain/projection-reconcile-shared.ts";
import type { CardFuture, CardInstallment } from "../domain/future-months.ts";
import { normalize } from "../domain/finance.ts";
import { loadCardCompetence } from "./card-competence.ts";
import { readBillsDetailed } from "./projection-reads-bills.ts";
import { resolveCategory } from "./assisted.ts";
import { readable } from "./projection-reads-recurrences.ts";

// Cartões do copiloto "Futuro": faturas, parcelas e recorrentes por cartão.
// Só leitura; chamado por readFuture (future-plan.ts).

// Texto de cobrança para comparar série e extrato: sem o "05/12" que o banco
// muda a cada mês (seguro parcelado, assinatura anual em parcelas).
const chargeText = (t: string) => normalize(t.replace(/\d{1,2}\s*\/\s*\d{1,2}/g, " ")).replace(/\s+/g, " ").trim();

export type CardRecurring = {
  card: string;
  month: string;
  key: string;
  label: string;
  cents: bigint;
  category?: string;
  /** Texto do extrato da série: diz se a cobrança já está lançada na fatura. */
  match: string;
};

type BillsDetail = Awaited<ReturnType<typeof readBillsDetailed>>;
type CardBill = CardFuture["bills"][number];
type CardLabels = {
  nameOfLine: (l: BillsDetail["lines"][number]) => string;
  categoryOfLine: (l: BillsDetail["lines"][number]) => string;
  labelOf: (key: string) => string;
  categoryOf: (key: string) => string | undefined;
  /** Compras avulsas do "resto" da fatura, por categoria, em `cartão|mês`. */
  leftoverCategoriesByKey: Map<string, Map<string, bigint>>;
};

// Recorrente que é parcelamento (seguro em 12x): o extrato traz "06/12".
// A última cobrança é o mês dessa linha + (n − k); depois dela a série não cobra.
function lastCharge(estimateTexts: BillsDetail["estimateTexts"], card: string, match: string): string | null {
  const want = chargeText(match);
  let last: string | null = null;
  for (const [key, texts] of estimateTexts) {
    const [c, month] = key.split("|");
    if (c !== card) continue;
    for (const t of texts) {
      const end = installmentEnd(t, want, month);
      if (end !== null && (last === null || end > last)) last = end;
    }
  }
  return last;
}

// Mês da última parcela de um texto de extrato "k/n" que casa com a série.
function installmentEnd(text: string, want: string, month: string): string | null {
  if (!chargeText(text).includes(want)) return null;
  const m = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(text);
  if (!m) return null;
  const k = Number(m[1]);
  const n = Number(m[2]);
  if (k < 1 || n < 2 || k > n) return null;
  return shiftMonth(month, n - k);
}

// Parcelas do cartão: as derivadas (futuras) e as já lançadas, agrupadas pela série.
function cardInstallments(detail: BillsDetail, card: string, months: string[], labels: CardLabels): CardInstallment[] {
  const horizon = new Set(months);
  const rows: Omit<CardInstallment, "lastMonth">[] = [];
  const lastOf = new Map<string, string>();
  const track = (key: string, month: string) => {
    if (!lastOf.has(key) || lastOf.get(key)! < month) lastOf.set(key, month);
  };
  const seriesOf = (line: BillsDetail["lines"][number]) =>
    detail.series.find((s) => s.card === card && s.key.startsWith(`inst:${card}:${line.purchaseDate ?? line.id}:${line.n}:${line.merchant}:`));
  for (const s of detail.series.filter((x) => x.card === card)) {
    const n = Number(s.key.split(":")[3]);
    const label = labels.labelOf(s.key);
    const category = labels.categoryOf(s.key);
    for (const d of s.derived) {
      track(s.key, d.dueMonth);
      // Parcelas depois do horizonte entram: contam como compromisso futuro.
      if (d.dueMonth >= months[0])
        rows.push({ key: s.key, label, cents: d.cents, k: d.k, n, month: d.dueMonth, ...(category ? { category } : {}) });
    }
  }
  for (const l of detail.lines.filter((x) => x.card === card && x.month)) {
    const key = seriesOf(l)?.key ?? `obs:${l.id}`;
    track(key, l.month!);
    if (horizon.has(l.month!))
      rows.push({ key, label: labels.nameOfLine(l), cents: l.cents, k: l.k, n: l.n, month: l.month!, category: labels.categoryOfLine(l) });
  }
  return rows
    .map((r) => ({ ...r, lastMonth: lastOf.get(r.key) ?? r.month }))
    .sort((a, b) => a.month.localeCompare(b.month) || a.k - b.k || a.key.localeCompare(b.key));
}

// Total de uma fatura no mês: o valor do banco ou manual, ou a estimativa pelas
// compras lançadas mais o recorrente que ainda não apareceu no ciclo.
function billTotal(
  b: BillsDetail["bills"][number],
  total: bigint,
  ofMonth: CardRecurring[],
  pendingRecurring: CardRecurring[],
): bigint {
  if (b.bankTotal !== null || b.manual !== null) {
    // Valor da fatura informado (banco ou manual): os recorrentes já estão
    // dentro; só o que passa dele entra.
    const recurringSum = ofMonth.reduce((s, r) => s + r.cents, 0n);
    return recurringSum > total ? recurringSum : total;
  }
  return total + pendingRecurring.reduce((s, r) => s + r.cents, 0n);
}

// Recorrente que ainda não apareceu no ciclo (o que já foi cobrado está nas
// compras). No mês atual, só vale o que já foi lançado (decisão da pessoa).
function pendingOf(ofMonth: CardRecurring[], postedTexts: string[], isCurrentMonth: boolean): CardRecurring[] {
  if (isCurrentMonth) return [];
  return ofMonth.filter((r) => !postedTexts.some((t) => t.includes(chargeText(r.match))));
}

function cardBills(
  detail: BillsDetail,
  ctx: {
    card: string;
    months: string[];
    today: string;
    recurring: CardRecurring[];
    leftoverCategoriesByKey: Map<string, Map<string, bigint>>;
  },
): CardBill[] {
  const { card, months, today, recurring, leftoverCategoriesByKey } = ctx;
  const horizon = new Set(months);
  const bills: CardBill[] = detail.bills
    .filter((b) => b.card === card && horizon.has(b.dueMonth))
    .map((b) => {
      const flows = reconcileBill(b, today);
      const total = flows.reduce((s, f) => s + f.cons.cents, 0n);
      const texts = (detail.estimateTexts.get(`${card}|${b.dueMonth}`) ?? []).map(chargeText);
      const ofMonth = recurring.filter((r) => r.month === b.dueMonth);
      const quality: Quality = flows[0]?.quality ?? "estimated";
      const leftover = leftoverCategoriesByKey.get(`${card}|${b.dueMonth}`);
      return {
        month: b.dueMonth,
        total: billTotal(b, total, ofMonth, pendingOf(ofMonth, texts, b.dueMonth === months[0])),
        quality,
        source: b.bankTotal !== null ? ("banco" as const) : b.manual !== null ? ("manual" as const) : ("estimado" as const),
        ...(b.bankTotal === null && b.manual === null && leftover
          ? { leftoverCategories: [...leftover].map(([name, cents]) => ({ name, cents })) }
          : {}),
      };
    });
  // Mês só com recorrente no cartão (sem fatura nenhuma): entra como estimativa.
  for (const m of new Set(recurring.map((r) => r.month)))
    if (horizon.has(m) && m !== months[0] && !bills.some((b) => b.month === m))
      bills.push({
        month: m,
        total: recurring.filter((r) => r.month === m).reduce((s, r) => s + r.cents, 0n),
        quality: "estimated",
        source: "estimado",
      });
  return bills;
}

type ApprovedRow = { id: string; name: string; display_name: string | null; description: string };

// Nome e categoria de cada linha lida. Categoria: a do lançamento aprovado; sem
// ele, a regra do estabelecimento (a mesma que a média do dia a dia usa).
// Compras avulsas do "resto" da fatura (leftoverLines) entram pela mesma
// resolução, pra não cair tudo num "Outras compras" sem categoria.
async function loadCardLabels(tx: Transaction, familyId: string, detail: BillsDetail): Promise<CardLabels> {
  const ids = [...detail.lines.map((l) => l.id), ...detail.leftoverLines.map((l) => l.id)];
  const [approved, rules] = await Promise.all([
    ids.length
      ? tx.query<ApprovedRow>(
          `SELECT b.id::text,c.name,e.display_name,e.description FROM bank_transactions b
           JOIN economic_events e ON e.household_id=b.household_id AND e.id=b.event_id
           JOIN categories c ON c.household_id=e.household_id AND c.id=e.category_id
           WHERE b.household_id=$1 AND b.id::text=ANY($2::text[])`,
          [familyId, ids],
        )
      : Promise.resolve({ rows: [] as ApprovedRow[] }),
    tx.query<{ match_text: string; category_name: string }>(
      "SELECT match_text,category_name FROM merchant_rules WHERE household_id=$1",
      [familyId],
    ),
  ]);
  const approvedBy = new Map(approved.rows.map((r) => [r.id, r]));
  // O nome que a pessoa deu ao lançamento; sem ele, o texto do banco legível.
  const nameOfLine = (l: BillsDetail["lines"][number]) => {
    const e = approvedBy.get(l.id);
    if (e?.display_name) return e.display_name;
    if (e && e.description !== l.description) return e.description;
    return readable(l.description);
  };
  const categoryOfLine = (l: { id: string; description: string }) =>
    approvedBy.get(l.id)?.name ?? resolveCategory(rules.rows, l.description).name;
  const leftoverCategoriesByKey = new Map<string, Map<string, bigint>>();
  for (const l of detail.leftoverLines) {
    const key = `${l.card}|${l.month}`;
    const byName = leftoverCategoriesByKey.get(key) ?? new Map<string, bigint>();
    const name = categoryOfLine(l);
    byName.set(name, (byName.get(name) ?? 0n) + l.cents);
    leftoverCategoriesByKey.set(key, byName);
  }
  const lineOf = (key: string) =>
    detail.lines.find((l) => key.startsWith(`inst:${l.card}:${l.purchaseDate ?? l.id}:${l.n}:${l.merchant}:`));
  const labelOf = (key: string) => {
    const l = lineOf(key);
    return l ? nameOfLine(l) : "Parcelamento";
  };
  const categoryOf = (key: string) => {
    const l = lineOf(key);
    return l ? categoryOfLine(l) : undefined;
  };
  return { nameOfLine, categoryOfLine, labelOf, categoryOf, leftoverCategoriesByKey };
}

// Faturas por cartão: o mesmo total que o motor usa (reconcileBill, depois dos
// pagamentos já feitos), as parcelas por compra e os recorrentes do cartão.
export async function readCards(
  tx: Transaction,
  familyId: string,
  today: string,
  months: string[],
  cardRecurring: CardRecurring[],
): Promise<CardFuture[]> {
  const competence = await loadCardCompetence(tx, familyId);
  const detail = await readBillsDetailed(tx, familyId, competence, months);
  const names = new Map(
    (await tx.query<{ id: string; name: string }>("SELECT id,name FROM accounts WHERE household_id=$1 AND kind='card'", [familyId])).rows.map(
      (a) => [a.id, a.name],
    ),
  );
  const labels = await loadCardLabels(tx, familyId, detail);
  const cards = new Set<string>([
    ...detail.bills.map((b) => b.card),
    ...cardRecurring.map((r) => r.card),
    ...detail.series.map((s) => s.card),
  ]);

  return [...cards].sort().map((card) => {
    const installments = cardInstallments(detail, card, months, labels);

    // No mês atual só aparece o recorrente já lançado (o resto não soma na fatura).
    const postedNow = (detail.estimateTexts.get(`${card}|${months[0]}`) ?? []).map(chargeText);
    const recurring = cardRecurring.filter(
      (r) =>
        r.card === card &&
        r.month <= (lastCharge(detail.estimateTexts, card, r.match) ?? r.month) &&
        (r.month !== months[0] || postedNow.some((t) => t.includes(chargeText(r.match)))),
    );
    const bills = cardBills(detail, { card, months, today, recurring, leftoverCategoriesByKey: labels.leftoverCategoriesByKey });
    return {
      card,
      name: names.get(card) ?? "Cartão",
      cycles: competence.versions.get(card) ?? [],
      bills: bills.sort((a, b) => a.month.localeCompare(b.month)),
      installments,
      recurring: recurring.map((r) => ({
        key: r.key, label: r.label, cents: r.cents, month: r.month, ...(r.category ? { category: r.category } : {}),
      })),
    };
  });
}
