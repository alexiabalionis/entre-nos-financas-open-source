"use client";
import { useState, type FormEvent } from "react";
import { Button } from "./button";
import { Collapsible } from "./collapsible";
import { Field } from "./field";
import {
  FormStatusMessage,
  RemoveBillControl,
} from "./family-cards-form-parts.tsx";
import { useManualCardUpdate } from "./family-cards-hooks.ts";
import type { Cards } from "./family-cards-model.ts";

export function ManualCardForm({
  card,
  month,
  reader,
  onRefresh,
}: {
  card: Cards[number];
  month: string;
  reader: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [removing, setRemoving] = useState(false);
  const { busy, message, setMessage, update } = useManualCardUpdate(
    card.local_account_id,
    month,
    onRefresh,
    () => setRemoving(false),
  );
  const value = (v: string | null | undefined) =>
    v == null
      ? ""
      : (BigInt(v) / 100n).toString() +
        "," +
        (BigInt(v) % 100n).toString().padStart(2, "0");
  const existing = card.manual_bill;
  const expectedBill = existing && { amount_cents: existing.amount_cents, due_date: existing.due_date, paid: existing.paid };
  const source = {
    limit: value(card.manual_limit_cents),
    amount: value(existing?.amount_cents),
    due_date: existing?.due_date ?? "",
    paid: existing?.paid ?? false,
  };
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const limit = String(data.get("limit") ?? "").trim();
    const amount = String(data.get("amount") ?? "").trim();
    const due_date = String(data.get("due_date") ?? "");
    const paid = data.get("paid") === "on";
    const changedBill = amount !== source.amount || due_date !== source.due_date || paid !== source.paid;
    const changedLimit = limit !== source.limit;
    if (!changedLimit && !changedBill) {
      setMessage("Nenhuma alteração para salvar.");
      return;
    }
    void update({
      ...(changedLimit ? { limit, expected_limit: card.manual_limit_cents } : {}),
      ...(changedBill ? { amount, due_date, paid, expected_bill: expectedBill } : {}),
    }, "Dados do cartão salvos.");
  }
  if (reader) return null;
  return (
    <Collapsible
      summary={
        card.manual_bill ? "Editar limite e fatura" : "Informar limite e fatura"
      }
    >
      <form className="card-cycle-form" key={JSON.stringify([month, source])} onSubmit={save}>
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
      </form>
      {existing && (
        <RemoveBillControl
          removing={removing}
          busy={busy}
          onAskRemove={() => setRemoving(true)}
          onCancel={() => setRemoving(false)}
          onConfirm={() => void update({ remove_bill: true, expected_bill: expectedBill }, "Fatura informada removida.")}
        />
      )}
      {message && (
        <FormStatusMessage>
          {message}
          {message.startsWith("Outra pessoa alterou") && (
            <Button type="button" onClick={() => void onRefresh()} disabled={busy}>Atualizar dados</Button>
          )}
        </FormStatusMessage>
      )}
    </Collapsible>
  );
}
