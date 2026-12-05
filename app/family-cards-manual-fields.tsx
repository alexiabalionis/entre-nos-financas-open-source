import { Button } from "./button";
import { Field } from "./field";
import type { ManualCardSource } from "./family-cards-manual-model.ts";

export function ManualCardFields({
  month,
  source,
  busy,
}: {
  month: string;
  source: ManualCardSource;
  busy: boolean;
}) {
  return (
    <>
      <p className="ds-caption text-xs opacity-60">
        Fatura com vencimento em {month.slice(5)}/{month.slice(0, 4)}.
      </p>
      <Field label="Limite total (R$)">
        <input
          name="limit"
          inputMode="decimal"
          placeholder="Ex.: 5.000,00"
          defaultValue={source.limit}
        />
      </Field>
      <Field label="Valor da fatura (R$)">
        <input
          name="amount"
          inputMode="decimal"
          placeholder="Ex.: 850,00"
          defaultValue={source.amount}
        />
      </Field>
      <Field label="Vencimento da fatura">
        <input
          name="due_date"
          type="date"
          min={month + "-01"}
          max={new Date(
            Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
          )
            .toISOString()
            .slice(0, 10)}
          defaultValue={source.due_date}
        />
      </Field>
      <label className="manual-card-paid">
        <input
          name="paid"
          type="checkbox"
          defaultChecked={source.paid}
        />
        Esta fatura já foi paga
      </label>
      <p className="ds-caption text-xs opacity-60">
        Marcar como paga apenas encerra o lembrete deste mês, sem criar nova
        despesa.
      </p>
      <Button type="submit" busy={busy} busyLabel="Salvando…">
        Salvar limite e fatura
      </Button>
    </>
  );
}
