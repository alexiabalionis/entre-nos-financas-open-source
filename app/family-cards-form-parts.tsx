"use client";
import type { ReactNode } from "react";
import { brDate } from "../src/domain/format.ts";
import { Button } from "./button";
import type { Cards } from "./family-cards-model.ts";

export function FormStatusMessage({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-xl border border-info/25 bg-info-bg px-3.5 py-2.5 text-sm text-ink"
    >
      {children}
    </p>
  );
}

type Scheduled = NonNullable<
  NonNullable<Cards[number]["cycle_schedule"]>["scheduled"]
>;

export function ScheduledCycleNotice({
  scheduled,
  reader,
  busy,
  onCancel,
}: {
  scheduled: Scheduled;
  reader: boolean;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="ds-caption text-xs opacity-60 flex flex-col gap-2" role="status">
      <p>
        Mudança agendada: a partir de {brDate(scheduled.valid_from)} o
        cartão passa a fechar dia {scheduled.closing_day} e vencer dia{" "}
        {scheduled.due_day}.
        {scheduled.first_close_date && scheduled.first_due_date
          ? ` A primeira fatura no novo ciclo fecha em ${brDate(scheduled.first_close_date)} e vence em ${brDate(scheduled.first_due_date)}.`
          : ""}
      </p>
      {!reader && (
        <Button type="button" onClick={onCancel} disabled={busy}>
          Cancelar mudança
        </Button>
      )}
    </div>
  );
}

export function RemoveBillControl({
  removing,
  busy,
  onAskRemove,
  onCancel,
  onConfirm,
}: {
  removing: boolean;
  busy: boolean;
  onAskRemove: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return removing ? (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <p className="m-0 w-full text-sm text-muted">Remover a fatura informada deste mês e seu lembrete? Os movimentos do cartão ficam no Extrato.</p>
      <Button type="button" onClick={onCancel} disabled={busy}>Cancelar</Button>
      <Button type="button" onClick={onConfirm} disabled={busy}>
        Confirmar remoção
      </Button>
    </div>
  ) : (
    <Button type="button" onClick={onAskRemove} disabled={busy}>Remover fatura informada</Button>
  );
}
