"use client";
import { useState, type FormEvent } from "react";
import { Button } from "./button";
import { Collapsible } from "./collapsible";
import {
  FormStatusMessage,
  RemoveBillControl,
} from "./family-cards-form-parts.tsx";
import { useManualCardUpdate } from "./family-cards-hooks.ts";
import { ManualCardFields } from "./family-cards-manual-fields.tsx";
import {
  manualCardChanges,
  manualCardSource,
} from "./family-cards-manual-model.ts";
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
  const existing = card.manual_bill;
  const { source, expectedBill } = manualCardSource(card);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const changes = manualCardChanges(
      source,
      {
        limit: String(data.get("limit") ?? "").trim(),
        amount: String(data.get("amount") ?? "").trim(),
        due_date: String(data.get("due_date") ?? ""),
        paid: data.get("paid") === "on",
      },
      { manual_limit_cents: card.manual_limit_cents, expectedBill },
    );
    if (!changes) {
      setMessage("Nenhuma alteração para salvar.");
      return;
    }
    void update(changes, "Dados do cartão salvos.");
  }
  if (reader) return null;
  return (
    <Collapsible
      summary={
        card.manual_bill ? "Editar limite e fatura" : "Informar limite e fatura"
      }
    >
      <form className="card-cycle-form" key={JSON.stringify([month, source])} onSubmit={save}>
        <ManualCardFields month={month} source={source} busy={busy} />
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
