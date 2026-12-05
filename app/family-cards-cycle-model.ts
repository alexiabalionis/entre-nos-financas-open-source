import { brDate } from "../src/domain/format.ts";
import type { Card } from "./family-cards-model.ts";

export function minusDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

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
