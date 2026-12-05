// Modelo puro da "Base desta projeção": as 6 fontes que alimentam a conta,
// com selo de frescor e atalho para conferir. Sem React.
import { monthShort } from "../../src/domain/future-months.ts";
import type { FutureInput, FutureResult } from "../../src/domain/future-months.ts";
import { formatCents } from "../lib/cents.ts";
import { ddmm } from "../month/format.ts";

export type BasisTone = "ok" | "warn" | "danger" | "neutral" | "accent";

export type BasisRow = {
  key: string;
  label: string;
  value: string;
  detail: string;
  badge: { label: string; tone: BasisTone };
  action?: { label: string; href: string };
};

const sumBy = <T>(list: readonly T[], pick: (t: T) => bigint) =>
  list.reduce((s, x) => s + pick(x), 0n);

function bankRow(input: FutureInput, separated: bigint, hidden: boolean): BasisRow {
  const snap = input.snapshotDate;
  const badge: BasisRow["badge"] =
    snap === null
      ? { label: "Sem leitura", tone: "danger" }
      : snap < input.today
        ? { label: "Desatualizado", tone: "warn" }
        : { label: "Atualizado", tone: "ok" };
  const detail =
    snap === null
      ? "Nenhum saldo confirmado no banco: a projeção parte de zero."
      : snap < input.today
        ? `Lido em ${ddmm(snap)}. Movimentos depois dessa data podem faltar.`
        : `Leitura confirmada em ${ddmm(snap)}.`;
  return {
    key: "bank-balance",
    label: "Saldo lido no banco",
    value: formatCents(input.startBalance + separated, hidden),
    detail,
    badge,
    action: { label: "Conferir no Extrato", href: "/extrato" },
  };
}

function reservesRow(input: FutureInput, hidden: boolean): BasisRow {
  const withSaved = input.goals.filter((g) => g.saved > 0n);
  const same = withSaved.filter((g) => g.location === "same_account");
  const outside = withSaved.filter((g) => g.location === "elsewhere");
  const unknown = withSaved.filter((g) => g.location === null);
  const separated = sumBy(same, (g) => g.saved);
  const badge: BasisRow["badge"] =
    unknown.length > 0
      ? { label: "Sem local definido", tone: "warn" }
      : same.length > 0
        ? { label: `${same.length} na conta`, tone: "accent" }
        : { label: "Fora da conta", tone: "neutral" };
  const parts: string[] = [];
  parts.push(
    same.length > 0
      ? `Já tirado do saldo: ${same.map((g) => g.name).join(", ")}.`
      : "Nenhuma reserva guardada na própria conta.",
  );
  if (outside.length > 0) parts.push(`${outside.length} guardada(s) fora da conta.`);
  if (unknown.length > 0) parts.push(`${unknown.length} sem local definido: diga onde está o dinheiro.`);
  return {
    key: "reserves",
    label: "Reservas descontadas da conta",
    value: formatCents(separated, hidden),
    detail: parts.join(" "),
    badge,
    action: { label: "Ver reservas", href: "#reservas" },
  };
}

function everydayRow(input: FutureInput, hidden: boolean): BasisRow {
  const weekly = input.everyday.weekly;
  if (weekly === null)
    return {
      key: "everyday",
      label: "Dia a dia considerado",
      value: "Não fixado",
      detail: "A projeção não fixa um gasto de dia a dia: a folga do mês mostra o que sobra para ele.",
      badge: { label: "Livre", tone: "neutral" },
    };
  const monthly = (weekly * 52n) / 12n;
  return {
    key: "everyday",
    label: "Dia a dia considerado",
    value: `~${formatCents(monthly, hidden)}/mês`,
    detail: `Ritmo semanal de ${formatCents(weekly, hidden)}/sem.`,
    badge:
      input.everyday.source === "medido"
        ? { label: "Medido", tone: "ok" }
        : { label: "Declarado", tone: "accent" },
  };
}

export function projectionBasisRows(
  input: FutureInput,
  result: FutureResult,
  hidden = false,
): BasisRow[] {
  const separated = sumBy(
    input.goals.filter((g) => g.location === "same_account" && g.saved > 0n),
    (g) => g.saved,
  );
  // Mês 0 pode ser um resto pós-pagamento (renda zerada): usa o primeiro mês cheio.
  const refMonth = result.rows[1]?.month ?? input.startMonth;
  const incomeCents = sumBy(
    input.income.filter((a) => a.month === refMonth),
    (a) => a.cents,
  );
  const fixedCents = sumBy(
    input.fixed.filter((a) => a.month === refMonth),
    (a) => a.cents,
  );
  const mesHref = `/?month=${input.startMonth}`;
  const cardCount = input.cards.length;

  return [
    bankRow(input, separated, hidden),
    reservesRow(input, hidden),
    {
      key: "income",
      label: "Renda mensal considerada",
      value: formatCents(incomeCents, hidden),
      detail: `Base de ${monthShort(refMonth)} a partir das séries ativas de entrada.`,
      badge: incomeCents > 0n ? { label: "Previsto", tone: "neutral" } : { label: "Sem entrada", tone: "warn" },
      action: { label: "Ajustar no Mês", href: mesHref },
    },
    {
      key: "fixed",
      label: "Contas fixas mensais",
      value: formatCents(fixedCents, hidden),
      detail: `Contas recorrentes previstas em ${monthShort(refMonth)} (itens já pagos ficam de fora).`,
      badge: { label: "Previsto", tone: "neutral" },
      action: { label: "Ver contas no Mês", href: mesHref },
    },
    everydayRow(input, hidden),
    {
      key: "cards",
      label: "Cartões incluídos",
      value: cardCount === 0 ? "Nenhum" : `${cardCount} ${cardCount === 1 ? "cartão" : "cartões"}`,
      detail:
        cardCount > 0
          ? `${input.cards.map((c) => c.name).join(", ")}: faturas do banco e parcelas.`
          : "Nenhum cartão configurado na projeção.",
      badge: cardCount > 0 ? { label: "Ativo", tone: "ok" } : { label: "Sem cartão", tone: "neutral" },
      ...(cardCount > 0 ? { action: { label: "Ver faturas", href: "/extrato" } } : {}),
    },
  ];
}
