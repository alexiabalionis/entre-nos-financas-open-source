"use client";
import type { cardOverview } from "../src/domain/card-overview";

type OverviewRows = ReturnType<typeof cardOverview>["rows"];

export function CardsSummaryBar({
  rows,
  hidden,
  hasEstimates,
  unknown,
}: {
  rows: OverviewRows;
  hidden: boolean;
  hasEstimates: boolean;
  unknown: number;
}) {
  return (
    <>
      <div
        className="flex h-2.5 overflow-hidden rounded-full bg-surface-2"
        role="img"
        aria-label={
          hidden
            ? "Valores ocultos"
            : "Distribuição do saldo a pagar por cartão, com valores na lista abaixo"
        }
      >
        {!hidden &&
          rows.map((r, i) =>
            r.share > 0 ? (
              <span
                key={r.id}
                className={"h-full flex-none card-color-" + (i % 5)}
                style={{ width: r.share + "%" }}
              />
            ) : null,
          )}
      </div>
      <p className="ds-caption text-xs">
        {hasEstimates ? "Inclui estimativas. " : ""}
        {unknown ? `${unknown} cartão(ões) com valor a conferir. ` : ""}
        Saldo a pagar por cartão.
      </p>
    </>
  );
}
