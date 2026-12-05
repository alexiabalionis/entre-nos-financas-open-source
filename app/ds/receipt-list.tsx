"use client";
import { cx, softBadgeTone, type Tone } from "./shared.ts";

export type ReceiptBadgeTone = Tone;

export type ReceiptItem = {
  key: string;
  label: string;
  value: string;
  op?: "+" | "−" | "=";
  sub?: string;
  badge?: { label: string; tone: ReceiptBadgeTone };
  kind?: "line" | "subtotal" | "total";
  valueTone?: "ink" | "ok" | "danger" | "muted";
};

const valueClass: Record<NonNullable<ReceiptItem["valueTone"]>, string> = {
  ink: "text-ink",
  ok: "text-ok",
  danger: "text-danger",
  muted: "text-muted",
};

/**
 * Lista de conta linha a linha ("comprovante do cálculo"): mostra operadores
 * (+, −, =), selos de origem (Confirmado, Previsto, Estimado) e subtotais.
 */
export function ReceiptList({
  items,
  className,
}: {
  items: ReceiptItem[];
  className?: string;
}) {
  return (
    <dl className={cx("m-0 flex flex-col", className)}>
      {items.map((item) => {
        const kind = item.kind ?? "line";
        const tone = item.valueTone ?? "ink";
        return (
          <div
            key={item.key}
            className={cx(
              "flex items-start justify-between gap-3",
              kind === "line" && "border-b border-border/60 py-2 last:border-b-0",
              kind === "subtotal" &&
                "-mx-2 my-1 rounded-lg border-t border-border bg-surface-2/40 px-2 py-2 font-medium",
              kind === "total" &&
                "mt-1 border-t border-border-strong pt-3 font-semibold text-ink",
            )}
          >
            <dt className="flex min-w-0 flex-1 items-start gap-2">
              {item.op ? (
                <span
                  aria-hidden="true"
                  className="w-3.5 shrink-0 font-numeric text-sm text-muted"
                >
                  {item.op}
                </span>
              ) : null}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="text-sm leading-snug text-ink">
                    {item.label}
                  </span>
                  {item.badge ? (
                    <span
                      className={cx(
                        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-tight",
                        softBadgeTone[item.badge.tone],
                      )}
                    >
                      {item.badge.label}
                    </span>
                  ) : null}
                </span>
                {item.sub ? (
                  <span className="text-xs leading-snug text-muted">
                    {item.sub}
                  </span>
                ) : null}
              </span>
            </dt>
            <dd
              className={cx(
                "m-0 shrink-0 whitespace-nowrap font-numeric text-sm tabular-nums",
                kind === "total" && "font-semibold",
                valueClass[tone],
              )}
            >
              {item.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
