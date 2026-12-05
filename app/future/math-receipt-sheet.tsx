"use client";
import { useState, type ReactNode } from "react";
import { Button, ReceiptList, Sheet } from "../ds/index.ts";
import { api } from "../lib/api.ts";
import { useFutureContext } from "./future-context.tsx";
import {
  balanceBridgeReceipt,
  goalsProgressReceipt,
  lowestCashReceipt,
  nextCardBillReceipt,
} from "./view-model.ts";

export type ReceiptKind = "balance" | "lowestCash" | "nextCardBill" | "goals" | null;

/**
 * Folha lateral de comprovante ("De onde vem esse número?"): mostra a conta
 * exata linha a linha com origem (Confirmado, Previsto, Estimado).
 */
export function MathReceiptSheet({
  kind,
  onClose,
  onInspectMonth,
  onPlanGoal,
  onReservesChanged,
}: {
  kind: ReceiptKind;
  onClose: () => void;
  onInspectMonth?: (monthIndex: number) => void;
  onPlanGoal?: (goalId: string) => void;
  onReservesChanged?: () => void;
}) {
  const f = useFutureContext();
  const result = f.draft ?? f.base;
  const input = f.draftInput ?? f.input;
  const [busyGoalId, setBusyGoalId] = useState<string | null>(null);
  const [locError, setLocError] = useState("");

  if (!kind || !result || !input) {
    return (
      <Sheet open={false} onClose={onClose} title="Comprovante">
        {null}
      </Sheet>
    );
  }

  const markElsewhere = async (goalId: string) => {
    setBusyGoalId(goalId);
    setLocError("");
    try {
      const list = await api<{ id: string; version: number }[]>("reserves");
      const current = list.find((x) => x.id === goalId);
      if (!current) throw new Error("Objetivo não encontrado. Atualize a página.");
      await api("reserves/location", {
        goal_id: goalId,
        location: "elsewhere",
        version: current.version,
      });
      await f.reload();
      onReservesChanged?.();
    } catch (e) {
      setLocError(e instanceof Error ? e.message : "Não deu para atualizar agora.");
    } finally {
      setBusyGoalId(null);
    }
  };

  let title = "Comprovante";
  let subtitle = "";
  let note: string | undefined;
  let body: ReactNode = null;
  let primaryAction: { label: string; onClick: () => void } | null = null;

  if (kind === "balance") {
    const r = balanceBridgeReceipt(input, result, f.hidden);
    const sameAccountGoals = input.goals.filter(
      (g) => g.location === "same_account" && g.saved > 0n,
    );
    if (r) {
      title = r.title;
      subtitle = r.subtitle;
      note = r.note;
      body = (
        <div className="flex flex-col gap-4">
          <ReceiptList items={r.items} />
          {!f.reader && sameAccountGoals.length > 0 ? (
            <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface-2/50 p-3.5">
              <p className="m-0 text-xs leading-relaxed text-ink-2">
                Alguma dessas reservas fica fora desta conta (caixinha, investimento ou outro banco)?
              </p>
              <div className="flex flex-wrap gap-2">
                {sameAccountGoals.map((g) => (
                  <Button
                    key={g.id}
                    variant="secondary"
                    size="sm"
                    busy={busyGoalId === g.id}
                    disabled={busyGoalId !== null}
                    onClick={() => void markElsewhere(g.id)}
                  >
                    Marcar &ldquo;{g.name}&rdquo; fora desta conta
                  </Button>
                ))}
              </div>
              {locError ? (
                <p
                  className="m-0 rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-medium text-danger"
                  role="alert"
                >
                  {locError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      );
      if (onInspectMonth) {
        primaryAction = {
          label: "Ver mês a mês",
          onClick: () => {
            onClose();
            onInspectMonth(0);
          },
        };
      }
    }
  } else if (kind === "lowestCash") {
    const r = lowestCashReceipt(input, result, f.months, f.hidden);
    if (r) {
      title = r.title;
      subtitle = r.subtitle;
      note = r.note;
      body = <ReceiptList items={r.items} />;
      if (onInspectMonth) {
        const idx = r.monthIndex;
        primaryAction = {
          label: "Ver mês a mês",
          onClick: () => {
            onClose();
            onInspectMonth(idx);
          },
        };
      }
    }
  } else if (kind === "nextCardBill") {
    const r = nextCardBillReceipt(input, result, f.months, f.hidden);
    if (r) {
      title = r.title;
      subtitle = r.subtitle;
      body = (
        <div className="flex flex-col gap-5">
          <ReceiptList items={r.summaryItems} />
          {r.detailItems.length > 0 ? (
            <section className="flex flex-col gap-2 border-t border-border pt-4">
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-muted">
                Maiores lançamentos da fatura
              </h3>
              <ReceiptList items={r.detailItems} />
            </section>
          ) : null}
        </div>
      );
      if (onInspectMonth) {
        const idx = r.monthIndex;
        primaryAction = {
          label: "Ver fatura na projeção",
          onClick: () => {
            onClose();
            onInspectMonth(idx);
          },
        };
      }
    } else {
      title = "Próxima fatura";
      subtitle = `Nenhuma fatura prevista nos próximos ${f.months} meses.`;
      body = (
        <p className="m-0 text-sm text-muted">
          Sem parcelas, recorrentes ou compras lançadas no cartão neste período.
        </p>
      );
    }
  } else if (kind === "goals") {
    const r = goalsProgressReceipt(input, result, f.months, f.hidden);
    title = r.title;
    subtitle = r.subtitle;
    body =
      r.items.length > 0 ? (
        <ReceiptList items={r.items} />
      ) : (
        <p className="m-0 text-sm text-muted">
          Nenhum objetivo ativo com meta definida ainda.
        </p>
      );
    if (!f.reader && r.firstUnplannedGoalId && onPlanGoal) {
      const goalId = r.firstUnplannedGoalId;
      primaryAction = {
        label: "Planejar aporte",
        onClick: () => {
          onClose();
          onPlanGoal(goalId);
        },
      };
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          {primaryAction ? (
            <Button variant="secondary" size="sm" onClick={primaryAction.onClick}>
              {primaryAction.label}
            </Button>
          ) : null}
          <Button variant="primary" size="sm" onClick={onClose}>
            Fechar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {subtitle ? (
          <p className="m-0 text-sm leading-relaxed text-muted">{subtitle}</p>
        ) : null}
        {body}
        {note ? (
          <p className="m-0 rounded-xl border border-border bg-surface-2/60 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
            {note}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
