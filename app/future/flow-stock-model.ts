// Modelo puro das duas equações do mês: fluxo (entra x sai) e saldo em conta
// (abre + movimento = fecha). Mesma matemática de monthCalc, só reorganizada.
import type { FutureInput, FutureResult } from "../../src/domain/future-months.ts";
import { formatCents } from "../lib/cents.ts";
import type { EquationTerm } from "../ds/equation-bar.tsx";

export type FlowAndStock = {
  flow: EquationTerm[];
  stock: EquationTerm[];
};

const sumBy = <T>(list: readonly T[], pick: (t: T) => bigint) =>
  list.reduce((s, x) => s + pick(x), 0n);

export function monthFlowAndStock(
  input: FutureInput,
  result: FutureResult,
  index: number,
  hidden = false,
): FlowAndStock | null {
  const row = result.rows[index];
  if (!row) return null;
  const income = sumBy(
    input.income.filter((a) => a.month === row.month),
    (a) => a.cents,
  );
  const fixed = sumBy(
    input.fixed.filter((a) => a.month === row.month),
    (a) => a.cents,
  );
  const everyday = income - fixed - row.preCard;
  const goals = Object.values(row.goalIn).reduce((s, v) => s + v, 0n);
  const outflows = fixed + everyday + row.card + row.shocks + goals;

  const netMove = row.cash.closing - row.cash.opening;
  const absMove = netMove < 0n ? -netMove : netMove;

  return {
    flow: [
      { key: "in", label: "Entradas", value: formatCents(income, hidden), tone: "ink" },
      { key: "out", op: "−", label: "Saídas", value: formatCents(outflows, hidden), tone: "ink" },
      {
        key: "free",
        op: "=",
        label: "Folga",
        value: formatCents(row.free, hidden),
        tone: row.free < 0n ? "danger" : "ok",
      },
    ],
    stock: [
      {
        key: "open",
        label: "Abre com",
        value: formatCents(row.cash.opening, hidden),
        tone: row.cash.opening < 0n ? "danger" : "ink",
      },
      {
        key: "move",
        op: netMove >= 0n ? "+" : "−",
        label: "Movimento",
        value: formatCents(absMove, hidden),
        tone: netMove < 0n ? "muted" : "ok",
      },
      {
        key: "close",
        op: "=",
        label: "Fecha com",
        value: formatCents(row.cash.closing, hidden),
        tone: row.cash.closing < 0n ? "danger" : "ink",
      },
    ],
  };
}
