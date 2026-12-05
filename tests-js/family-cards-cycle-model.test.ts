import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cycleDefaults,
  cycleSuccessMessage,
  cycleSummary,
  minusDays,
} from "../app/family-cards-cycle-model.ts";
import type { Card } from "../app/family-cards-model.ts";

test("ciclo: datas padrão e estimativa de fechamento 10 dias antes do vencimento", () => {
  assert.equal(minusDays("2026-12-05", 10), "2026-11-25");
  assert.deepEqual(cycleDefaults(null, null, "2026-12-15", null), {
    dueDefault: "2026-12-15",
    closeDefault: "2026-12-05",
    closeEstimated: true,
  });
  assert.deepEqual(cycleDefaults(null, null, null, null), {
    dueDefault: "",
    closeDefault: "",
    closeEstimated: false,
  });
  assert.equal(
    cycleDefaults(null, null, "2026-12-15", "2026-12-04").closeEstimated,
    false,
  );
});

test("ciclo: título do bloco e mensagens de sucesso", () => {
  assert.equal(
    cycleSummary({ closing_day: 5, due_day: 15 } as Card["cycle"], null),
    "Ciclo informado: fecha dia 5 · vence dia 15",
  );
  assert.equal(
    cycleSummary(null, "2026-12-15"),
    "Confirmar fechamento e vencimento sugeridos pelo banco",
  );
  assert.equal(cycleSummary(null, null), "Informar fechamento e vencimento");
  assert.equal(
    cycleSuccessMessage({
      action: "schedule",
      valid_from: "2026-12-05",
      first_close_date: "2027-01-05",
      first_due_date: "2027-01-15",
    }),
    "Mudança agendada a partir de 05/12/2026. A primeira fatura no novo ciclo fecha em 05/01/2027 e vence em 15/01/2027.",
  );
  assert.equal(
    cycleSuccessMessage({ action: "cancel_future" }),
    "Mudança cancelada. O ciclo atual continua valendo.",
  );
  assert.equal(
    cycleSuccessMessage({ action: "unchanged" }),
    "Nada mudou: esse já é o ciclo do cartão.",
  );
  assert.equal(cycleSuccessMessage({}), "Ciclo salvo.");
});
