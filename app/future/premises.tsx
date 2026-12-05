"use client";
import Link from "next/link";
import { Icon } from "../ds/index.ts";
import { cx, softBadgeTone } from "../ds/shared.ts";
import { Collapsible } from "../collapsible.tsx";
import { maskMoney } from "../lib/cents.ts";
import { useFutureContext } from "./future-context.tsx";
import { projectionBasisRows } from "./basis-model.ts";

const linkClass =
  "text-xs font-medium text-accent-ink underline-offset-2 hover:underline";

export function Premises() {
  const f = useFutureContext();
  const result = f.draft ?? f.base;
  const input = f.draftInput;
  const list = result?.premises ?? [];
  const rows = input && result ? projectionBasisRows(input, result, f.hidden) : [];
  return (
    <Collapsible
      variant="card"
      summary={
        <span className="inline-flex items-center gap-2">
          <Icon name="info" size={16} className="text-muted" />
          <span>Base desta projeção</span>
          <span className="text-xs font-normal text-muted">
            {rows.length} fontes · confira o que entra na conta
          </span>
        </span>
      }
    >
      {rows.length > 0 ? (
        <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
          {rows.map((r) => (
            <li
              key={r.key}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">{r.label}</span>
                  <span
                    className={cx(
                      "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-tight",
                      softBadgeTone[r.badge.tone],
                    )}
                  >
                    {r.badge.label}
                  </span>
                </div>
                <p className="m-0 mt-0.5 text-xs text-muted">{r.detail}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <span className="font-numeric text-sm font-semibold tabular-nums text-ink">
                  {r.value}
                </span>
                {r.action ? (
                  r.action.href.startsWith("#") ? (
                    <a href={r.action.href} className={linkClass}>
                      {r.action.label}
                    </a>
                  ) : (
                    <Link href={r.action.href} className={linkClass}>
                      {r.action.label}
                    </Link>
                  )
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={rows.length > 0 ? "mt-3" : undefined}>
        <Collapsible variant="inline" summary="Notas técnicas do motor">
          <ul className="m-0 list-disc space-y-1.5 pl-5 text-sm text-muted">
            {list.length === 0 ? (
              <li>Nenhuma premissa adicional além do plano salvo.</li>
            ) : null}
            {list.map((p) => (
              <li key={p}>{maskMoney(p, f.hidden)}</li>
            ))}
          </ul>
        </Collapsible>
      </div>
    </Collapsible>
  );
}
