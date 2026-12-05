"use client";
import { AmountStartFields } from "../amount-start-fields";
import { FieldError } from "../field-error";
import type { FixedFormErrors, FixedFormValues } from "../fixed-form-model.ts";
import { FrequencyFields } from "../frequency-fields";
import { PeriodFields } from "../period-fields";
import type { FormMode } from "./overview-form-model.ts";

/**
 * Campos de "Criar conta fixa" (sugestão) e "Transformar em conta fixa" (item
 * antigo). Na conversão, categoria só aparece se estiver faltando no item.
 */
export function SeriesFormFields({
  mode,
  initial,
  current,
  errors,
  categories,
  minDate,
  next,
  missingCategory,
  categoryError,
}: {
  mode: FormMode;
  initial: FixedFormValues;
  current: FixedFormValues;
  errors: FixedFormErrors;
  categories: { id: string; name: string; fixed?: boolean }[];
  minDate: string;
  next: string;
  missingCategory: boolean;
  categoryError: boolean;
}) {
  return (
    <>
      {mode === "create" && (
        <>
          <label>
            Nome
            <input
              name="label"
              defaultValue={initial.label}
              maxLength={180}
              autoComplete="off"
              aria-describedby="overview-error-label"
            />
          </label>
          <FieldError id="overview-error-label" text={errors.label} />
        </>
      )}
      <FrequencyFields
        initial={initial}
        current={current}
        errors={errors}
        idPrefix="overview"
      />
      <AmountStartFields
        initial={initial}
        errors={errors}
        idPrefix="overview"
        minDate={minDate}
        categories={categories}
        withAmount={mode === "create"}
        withCategory={mode === "create" || missingCategory}
        categoryRequired={missingCategory}
      />
      {categoryError && <p role="alert" className="text-sm text-danger">Escolha a categoria da conta fixa.</p>}
      {mode === "create" && (
        <PeriodFields initial={initial} errors={errors} idPrefix="overview" />
      )}
      {next && (
        <p className="ds-caption" role="status">
          Próximas: {next}
        </p>
      )}
    </>
  );
}
