"use client";
import { useState, type FormEvent } from "react";
import { brDate } from "../src/domain/format.ts";
import { Button } from "./button";
import { Collapsible } from "./collapsible";
import { Field } from "./field";
import {
  cycleDefaults,
  cycleSuccessMessage,
  cycleSummary,
  type Cards,
} from "./family-cards-model.ts";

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
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const scheduled = cycleSchedule?.scheduled ?? null;
  const { dueDefault, closeDefault, closeEstimated } = cycleDefaults(
    cycle,
    cycleSchedule,
    creditDue,
    creditClose,
  );
  async function submit(closeDate: string, dueDate: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/cards/cycle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          account_id: accountId,
          close_date: closeDate,
          due_date: dueDate,
        }),
      });
      const result = await r.json();
      if (!r.ok)
        throw new Error(result.error || "Não foi possível salvar o ciclo.");
      // Sucesso do POST é definitivo assim que o servidor responde ok. A
      // atualização da tela (onRefresh) é um passo separado: se falhar, o
      // ciclo já foi salvo, só a tela não recarregou.
      setMessage(cycleSuccessMessage(result));
      try {
        await onRefresh();
      } catch {
        setMessage(
          "Salvo, mas não foi possível atualizar a tela. Recarregue a página.",
        );
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Não foi possível salvar.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await submit(String(data.get("close_date")), String(data.get("due_date")));
  }
  // Cancelar a mudança agendada = reenviar o fechamento e o vencimento da
  // fatura aberta do ciclo vigente; o servidor devolve cancel_future.
  async function cancelScheduled() {
    if (!cycleSchedule) return;
    await submit(cycleSchedule.open_close_date, cycleSchedule.open_due_date);
  }
  // Leitor sem ciclo informado não tem nada a expandir: um <details> vazio
  // confundiria. Mostra uma frase estática curta.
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
            <Button type="button" onClick={cancelScheduled} disabled={busy}>
              Cancelar mudança
            </Button>
          )}
        </div>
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
      {message && (
        <p
          role="status"
          className="rounded-xl border border-info/25 bg-info-bg px-3.5 py-2.5 text-sm text-ink"
        >
          {message}
        </p>
      )}
    </Collapsible>
  );
}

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
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [removing, setRemoving] = useState(false);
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
  async function update(changes: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/cards/manual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          account_id: card.local_account_id,
          month,
          ...changes,
        }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || "Não foi possível salvar.");
      await onRefresh();
      setRemoving(false);
      setMessage(success);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }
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
      {existing && (removing ? (
        <div className="flex flex-wrap items-center gap-2 py-2">
          <p className="m-0 w-full text-sm text-muted">Remover a fatura informada deste mês e seu lembrete? Os movimentos do cartão ficam no Extrato.</p>
          <Button type="button" onClick={() => setRemoving(false)} disabled={busy}>Cancelar</Button>
          <Button type="button" onClick={() => void update({ remove_bill: true, expected_bill: expectedBill }, "Fatura informada removida.")} disabled={busy}>
            Confirmar remoção
          </Button>
        </div>
      ) : (
        <Button type="button" onClick={() => setRemoving(true)} disabled={busy}>Remover fatura informada</Button>
      ))}
      {message && (
        <p
          role="status"
          className="rounded-xl border border-info/25 bg-info-bg px-3.5 py-2.5 text-sm text-ink"
        >
          {message}
          {message.startsWith("Outra pessoa alterou") && (
            <Button type="button" onClick={() => void onRefresh()} disabled={busy}>Atualizar dados</Button>
          )}
        </p>
      )}
    </Collapsible>
  );
}
