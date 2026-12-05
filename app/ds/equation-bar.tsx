import { cx } from "./shared.ts";

export type EquationTone = "ink" | "ok" | "danger" | "muted";

export type EquationTerm = {
  key: string;
  label: string;
  value: string;
  op?: "+" | "−" | "±" | "=";
  tone?: EquationTone;
};

const toneClass: Record<EquationTone, string> = {
  ink: "text-ink",
  ok: "text-ok",
  danger: "text-danger",
  muted: "text-muted",
};

/**
 * Equação numa linha ("Entradas − Saídas = Folga"): cada termo traz rótulo,
 * valor já formatado e, opcionalmente, o operador que vem antes dele. Não
 * calcula nada.
 */
export function EquationBar({
  title,
  terms,
  className,
}: {
  title: string;
  terms: readonly EquationTerm[];
  className?: string;
}) {
  return (
    <section
      className={cx(
        "ds-reset min-w-0 rounded-xl border border-border bg-surface-2/40 px-3.5 py-2.5",
        className,
      )}
    >
      <p className="m-0 mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
        {title}
      </p>
      <dl className="m-0 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {terms.map((t, i) => (
          <div key={t.key} className="flex items-center gap-2.5">
            {t.op ? (
              <span
                aria-hidden="true"
                className="font-numeric text-sm text-muted"
              >
                {t.op}
              </span>
            ) : null}
            <div className="flex min-w-0 flex-col">
              <dt className="text-[11px] leading-tight text-muted">{t.label}</dt>
              <dd
                className={cx(
                  "m-0 font-numeric text-sm tabular-nums leading-tight",
                  i === terms.length - 1 ? "font-bold" : "font-semibold",
                  toneClass[t.tone ?? "ink"],
                )}
              >
                {t.value}
              </dd>
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}
