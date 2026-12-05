"use client";
import { Button } from "../ds/button.tsx";
import { cx } from "../ds/shared.ts";
import { FamilyDialog } from "../dialogs/family-dialog.tsx";
import { Field } from "../field.tsx";
import type { GoalDraft, GoalLocationValue } from "./use-goal-form.ts";

export function GoalFormDialog({
  open,
  isNew,
  draft,
  showErrors,
  nameError,
  amountError,
  busy,
  error,
  onEdit,
  onSave,
  onClose,
}: {
  open: boolean;
  isNew: boolean;
  draft: GoalDraft;
  showErrors: boolean;
  nameError: string;
  amountError: string;
  busy: boolean;
  error: string;
  onEdit: (patch: Partial<GoalDraft>) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <FamilyDialog
      open={open}
      title={isNew ? "Nova reserva" : "Editar reserva"}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <Field label="Nome" error={showErrors ? nameError : undefined}>
          <input
            name="name"
            autoComplete="off"
            value={draft.name}
            aria-invalid={(showErrors && !!nameError) || undefined}
            onChange={(e) => onEdit({ name: e.target.value })}
          />
        </Field>
        <Field label="Meta" error={showErrors ? amountError : undefined}>
          <input
            name="target"
            inputMode="decimal"
            autoComplete="off"
            placeholder="Ex.: 3.000,00"
            value={draft.target}
            aria-invalid={(showErrors && !!amountError) || undefined}
            onChange={(e) => onEdit({ target: e.target.value })}
          />
        </Field>
        <Field label="Prazo (opcional)">
          <input
            type="month"
            name="deadline"
            value={draft.deadline}
            onChange={(e) => onEdit({ deadline: e.target.value })}
          />
        </Field>
        {!isNew ? (
          <Field label="Onde esse dinheiro fica?">
            <div className="flex flex-col gap-2">
              <div
                role="radiogroup"
                aria-label="Onde esse dinheiro fica?"
                className="grid grid-cols-2 gap-2"
              >
                {(
                  [
                    { value: "same_account", label: "Na mesma conta" },
                    { value: "elsewhere", label: "Em outro lugar" },
                  ] as const satisfies readonly { value: GoalLocationValue; label: string }[]
                ).map((opt) => {
                  const selected = draft.location === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => onEdit({ location: opt.value })}
                      className={cx(
                        "ui-reset-btn min-h-10 cursor-pointer rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                        selected
                          ? "border-accent bg-accent-soft text-accent-ink font-semibold"
                          : "border-border bg-surface text-ink hover:bg-surface-2",
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="m-0 text-xs leading-snug text-muted">
                {draft.location === "same_account"
                  ? "Descontado do saldo livre da conta corrente."
                  : draft.location === "elsewhere"
                    ? "Fica fora da conta (caixinha, investimento) — não desconta do saldo."
                    : "Escolha onde fica para o saldo livre bater com o banco."}
              </p>
            </div>
          </Field>
        ) : null}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="primary" type="submit" disabled={busy}>
            Salvar
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </form>
    </FamilyDialog>
  );
}
