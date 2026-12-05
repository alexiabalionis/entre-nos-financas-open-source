"use client";
import type { FormEvent } from "react";
import { Button } from "./button";
import { Collapsible } from "./collapsible";
import { Field } from "./field";
import {
  FormStatusMessage,
  ScheduledCycleNotice,
} from "./family-cards-form-parts.tsx";
import { useCycleSave } from "./family-cards-hooks.ts";
import { cycleDefaults, cycleSummary } from "./family-cards-cycle-model.ts";
import type { Cards } from "./family-cards-model.ts";

export function CycleForm({
  accountId,
  cycle,
  cycleSchedule,
  creditDue,
  creditClose,
  reader,
  onRefresh,
}: {
  accountId: string;
  cycle: Cards[number]["cycle"];
  cycleSchedule: Cards[number]["cycle_schedule"];
  creditDue: string | null;
  creditClose: string | null;
  reader: boolean;
  onRefresh: () => Promise<void>;
}) {
  const { busy, message, submit } = useCycleSave(accountId, onRefresh);
  const scheduled = cycleSchedule?.scheduled ?? null;
  const { dueDefault, closeDefault, closeEstimated } = cycleDefaults(
    cycle,
    cycleSchedule,
    creditDue,
    creditClose,
  );
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await submit(String(data.get("close_date")), String(data.get("due_date")));
  }
  async function cancelScheduled() {
    if (!cycleSchedule) return;
    await submit(cycleSchedule.open_close_date, cycleSchedule.open_due_date);
  }
  if (reader && !cycle)
    return (
      <p className="ds-caption text-xs opacity-60">Fechamento e vencimento ainda não informados.</p>
    );
  return (
    <Collapsible
      defaultOpen={!cycle && creditDue !== null && !reader}
      summary={cycleSummary(cycle, creditDue)}
    >
      {scheduled && (
        <ScheduledCycleNotice
          scheduled={scheduled}
          reader={reader}
          busy={busy}
          onCancel={cancelScheduled}
        />
      )}
      {!reader && (
        <form
          key={`${scheduled?.valid_from ?? ""}|${closeDefault}|${dueDefault}`}
          onSubmit={save}
          className="card-cycle-form"
        >
          {!cycle && creditDue !== null && (
            <p className="ds-caption text-xs opacity-60">
              Preenchemos com as datas do banco; confira e salve para ativar a
              projeção.
            </p>
          )}
          <Field label="Próximo fechamento">
            <input
              type="date"
              name="close_date"
              required
              defaultValue={closeDefault}
            />
          </Field>
          {closeEstimated && (
            <p className="ds-caption text-xs opacity-60">
              Sugerimos 10 dias antes do vencimento; ajuste se fechar em outro
              dia.
            </p>
          )}
          <Field label="Vencimento dessa fatura">
            <input
              type="date"
              name="due_date"
              required
              defaultValue={dueDefault}
            />
          </Field>
          <p className="ds-caption text-xs opacity-60">
            Usamos esses dias para os próximos meses; alterações passam a valer
            após o fechamento atual.
          </p>
          <Button type="submit" busy={busy} busyLabel="Salvando…">
            Salvar ciclo do cartão
          </Button>
        </form>
      )}
      {message && <FormStatusMessage>{message}</FormStatusMessage>}
    </Collapsible>
  );
}
