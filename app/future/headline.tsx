"use client";
import { monthShort } from "../../src/domain/future-months.ts";
import { ChangedText } from "../ds/index.ts";
import { cx } from "../ds/shared.ts";
import { useFutureContext } from "./future-context.tsx";
import { HorizonSwitch } from "./horizon-switch.tsx";
import type { ReceiptKind } from "./math-receipt-sheet.tsx";
import { heroHeadline, horizonSnapshot, type SnapshotItem, type SnapshotTone } from "./view-model.ts";

const toneValue: Record<SnapshotTone, string> = {
  danger: "text-danger",
  warn: "text-warn",
  ok: "text-ok",
  neutral: "text-ink",
};
const toneCard: Record<SnapshotTone, string> = {
  danger: "border-danger/25 bg-danger-bg",
  warn: "border-border bg-surface",
  ok: "border-ok/25 bg-ok-bg",
  neutral: "border-border bg-surface",
};

type ClickableReceipt = Exclude<ReceiptKind, null>;

/**
 * Manchete do Futuro: a frase principal, o horizonte e uma faixa com três
 * números que mudam com o horizonte (menor saldo, próxima fatura, metas),
 * cada um abrindo a conta exata ao toque.
 */
export function Headline({
  onInspectMonth,
  onOpenReceipt,
}: {
  onInspectMonth?: (monthIndex: number) => void;
  onOpenReceipt?: (kind: ClickableReceipt) => void;
} = {}) {
  const f = useFutureContext();
  const result = f.draft ?? f.base;
  const input = f.draftInput;
  const text =
    result && input
      ? heroHeadline(input, result, f.months, f.hidden)
      : { lead: f.status === "error" ? f.error : "Carregando o futuro…", detail: "", inspectIndex: null };

  const rows = result ? result.rows.slice(0, f.months) : [];
  const snapshot = result && input && rows.length ? horizonSnapshot(input, result, f.months, f.hidden) : null;
  const inspectMonthLabel =
    text.inspectIndex !== null && rows[text.inspectIndex] ? monthShort(rows[text.inspectIndex].month) : null;

  return (
    <header className="flex flex-col gap-4 border-b border-border pb-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid min-w-0 flex-1 basis-80 max-w-3xl gap-1.5">
          <p className="m-0 text-xs font-semibold uppercase tracking-wider text-muted">
            O futuro de vocês
          </p>
          <h2
            className="m-0 text-2xl font-semibold tracking-tight text-ink sm:text-3xl leading-[1.15]"
            aria-live="polite"
          >
            <ChangedText value={text.lead} />
          </h2>
          {text.detail ? (
            <p className="m-0 text-sm leading-relaxed text-muted">{text.detail}</p>
          ) : null}
          {text.inspectIndex !== null && inspectMonthLabel && onInspectMonth ? (
            <div>
              <button
                type="button"
                onClick={() => onInspectMonth(text.inspectIndex!)}
                className="cursor-pointer rounded-md border-0 bg-transparent p-0 text-sm font-medium text-accent-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Ver detalhes de {inspectMonthLabel}
              </button>
            </div>
          ) : null}
          {text.tailNote ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-relaxed text-muted">
              <span>{text.tailNote.text}</span>
              {onInspectMonth ? (
                <button
                  type="button"
                  onClick={() => onInspectMonth(text.tailNote!.index)}
                  className="cursor-pointer rounded-md border-0 bg-transparent p-0 text-xs font-medium text-accent-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Ver detalhes de {text.tailNote.monthLabel}
                </button>
              ) : null}
              {onOpenReceipt ? (
                <button
                  type="button"
                  onClick={() => onOpenReceipt("balance")}
                  className="cursor-pointer rounded-md border-0 bg-transparent p-0 text-xs font-medium text-accent-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Como chegamos no saldo?
                </button>
              ) : null}
            </div>
          ) : result && input && onOpenReceipt ? (
            <div>
              <button
                type="button"
                onClick={() => onOpenReceipt("balance")}
                className="cursor-pointer rounded-md border-0 bg-transparent p-0 text-xs font-medium text-accent-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Como chegamos no saldo?
              </button>
            </div>
          ) : null}
        </div>
        <div className="max-w-full overflow-x-auto">
          <HorizonSwitch />
        </div>
      </div>
      {snapshot ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" aria-live="polite">
          <SnapshotCell
            item={snapshot.lowestCash}
            onOpen={onOpenReceipt ? () => onOpenReceipt("lowestCash") : undefined}
          />
          <SnapshotCell
            item={snapshot.nextCardBill}
            onOpen={onOpenReceipt ? () => onOpenReceipt("nextCardBill") : undefined}
          />
          <SnapshotCell
            item={snapshot.goalsProgress}
            onOpen={onOpenReceipt ? () => onOpenReceipt("goals") : undefined}
          />
        </div>
      ) : null}
    </header>
  );
}

function SnapshotCell({
  item,
  onOpen,
}: {
  item: SnapshotItem;
  onOpen?: () => void;
}) {
  const baseClass = cx(
    "group flex min-w-0 flex-col gap-0.5 rounded-xl border px-3.5 py-3 text-left",
    toneCard[item.tone],
    onOpen &&
      "cursor-pointer transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  );
  const content = (
    <>
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{item.label}</span>
        {onOpen ? (
          <span className="shrink-0 text-[11px] font-medium text-muted transition-colors group-hover:text-accent-ink">
            Ver conta
          </span>
        ) : null}
      </span>
      <span
        className={cx(
          "font-numeric text-lg font-semibold tabular-nums leading-tight",
          toneValue[item.tone],
        )}
      >
        <ChangedText value={item.value} />
      </span>
      <span className="truncate text-xs text-muted">{item.sub}</span>
    </>
  );
  if (onOpen) {
    return (
      <button type="button" onClick={onOpen} className={baseClass}>
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
}
