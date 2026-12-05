// Origem de cada número: Confirmado (veio do banco), Em aberto (estimado) ou
// Previsto (parcela/recorrente). Puro, sem React.
import { monthShort } from "../../src/domain/future-months.ts";
import type { CardPart, FutureResult } from "../../src/domain/future-months.ts";
import type { CalcLine } from "../ds/types.ts";
import type { Goal } from "../copilot/model.ts";
import { toReais } from "../lib/cents.ts";

function tagPart(cardId: string, p: CardPart): CalcLine {
  const line: CalcLine = {
    key: `${cardId}:${p.key}`,
    label: p.label,
    value: toReais(p.cents),
    badge: { label: "Previsto", tone: "neutral" },
  };
  if (p.kind === "fatura" || p.cents < 0n) line.badge = { label: "Confirmado", tone: "ok" };
  if (p.kind === "estimado") {
    line.badge = { label: "Em aberto", tone: "warn" };
    line.note = "compras já lançadas nesta fatura";
    line.estimate = true;
  }
  if (p.kind === "parcela" && p.k !== undefined && p.n !== undefined && p.lastMonth)
    line.note = `parcela ${p.k}/${p.n} · última em ${monthShort(p.lastMonth)}`;
  return line;
}

/** Mesmas linhas de cardMonthLines, com o selo de origem de cada uma. */
export function tagCardLines(result: FutureResult, index: number): CalcLine[] {
  const row = result.rows[index];
  if (!row) return [];
  return row.cardParts.flatMap((c) => c.parts.map((p) => tagPart(c.card, p)));
}

export type PendingReconciliation = {
  count: number;
  depositsCents: bigint;
  withdrawalsCents: bigint;
  totalCents: bigint;
};

/** Movimentos de reserva informados que ainda não casaram com uma linha do extrato. */
export function pendingReconciliationSummary(
  goals: readonly Goal[],
): PendingReconciliation {
  let count = 0;
  let depositsCents = 0n;
  let withdrawalsCents = 0n;
  for (const g of goals)
    for (const m of g.movements) {
      if (m.verified) continue;
      count += 1;
      if (m.kind === "deposit") depositsCents += BigInt(m.cents);
      else withdrawalsCents += BigInt(m.cents);
    }
  return {
    count,
    depositsCents,
    withdrawalsCents,
    totalCents: depositsCents + withdrawalsCents,
  };
}
