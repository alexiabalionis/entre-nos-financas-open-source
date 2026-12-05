"use client";
import { useState, type FormEvent } from "react";
import { Button } from "../ds/button";
import { Select } from "../ds/select";
import { Field } from "../field";
import { api } from "../lib/api.ts";
import { formValues } from "../lib/form.ts";
import { monthCache } from "../hooks/use-month-data.ts";

export function ManualAccountForm({ onSaved }: { onSaved: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    const values = formValues(event);
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("accounts", {
        name: String(values.name ?? "").trim(),
        institution: String(values.institution ?? "").trim() || "Cadastro manual",
        kind: values.kind,
        currency: "BRL",
      });
      monthCache.markStale();
      await onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Não foi possível cadastrar. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={save}>
      <Field label="Nome da conta ou do cartão">
        <input name="name" required maxLength={120} placeholder="Ex.: Corrente da Ana" />
      </Field>
      <Field label="Tipo">
        <Select name="kind" defaultValue="checking">
          <option value="checking">Conta corrente ou carteira</option>
          <option value="card">Cartão de crédito</option>
          <option value="investment">Conta de investimento</option>
          <option value="benefit">Vale ou benefício</option>
        </Select>
      </Field>
      <Field label="Banco ou instituição (opcional)">
        <input name="institution" maxLength={120} />
      </Field>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <Button type="submit" variant="primary" busy={busy} busyLabel="Cadastrando…">Cadastrar manualmente</Button>
    </form>
  );
}
