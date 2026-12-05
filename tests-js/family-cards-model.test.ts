import { test } from "node:test";
import assert from "node:assert/strict";
import {
  manualCardChanges,
  manualCardSource,
} from "../app/family-cards-manual-model.ts";
import {
  resolveCardBills,
  resolveLimit,
  type Card,
  type CardProjection,
  type Money,
} from "../app/family-cards-model.ts";

const money: Money = (v) => (v === null ? "N/I" : "R$" + v);
const card = (over: Record<string, unknown> = {}) =>
  ({
    local_account_id: "a1",
    connected: true,
    bills: [],
    projection: null,
    manual_bill: null,
    balance_cents: "500",
    credit_due_date: null,
    credit_limit_cents: null,
    manual_limit_cents: null,
    committed_credit_cents: null,
    ...over,
  }) as unknown as Card;
const projectionWith = (month: Record<string, unknown>) =>
  ({
    cards: [{ account_id: "a1", months: [{ due_month: "2026-12", ...month }] }],
  }) as unknown as CardProjection;
const only = (bills: ReturnType<typeof resolveCardBills>) => {
  assert.equal(bills.length, 1);
  return bills[0]!;
};

test("bill: projeção do mês vale quando o banco não trouxe fatura", () => {
  const view = only(
    resolveCardBills(
      card({ projection: { due_date: "2026-12-10" } }),
      projectionWith({
        source: "bank",
        provisional: false,
        total_cents: "900",
        bank_cents: "900",
        cycle_cents: "0",
        purchase_count: 2,
      }),
      "2026-12",
      money,
    ),
  );
  assert.equal(view.title, "Fatura do mês");
  assert.equal(view.amount, "R$900");
  assert.deepEqual(view.status, { tone: "ok", label: "Fechada" });
  assert.equal(
    view.sub,
    "Informado pelo banco · vence 10/12/2026 · 2 compra(s)",
  );
  assert.equal(view.reviewNote, false);
});

test("bill: projeção por ciclo é estimativa e provisória é sinalizada", () => {
  const view = only(
    resolveCardBills(
      card({ projection: { due_date: "2026-12-12" } }),
      projectionWith({
        source: "cycle",
        provisional: true,
        total_cents: "300",
        bank_cents: "0",
        cycle_cents: "300",
        purchase_count: 0,
      }),
      "2026-12",
      money,
    ),
  );
  assert.deepEqual(view.status, { tone: "accent", label: "Estimativa" });
  assert.equal(
    view.sub,
    "Estimado pelo ciclo · vence 12/12/2026 · provisório",
  );
});

test("bill: fatura do banco mostra o saldo, o pagamento e o total pago", () => {
  const bills = resolveCardBills(
    card({
      bills: [
        {
          id: "b1",
          due_date: "2026-12-10",
          total_cents: "700",
          paid_cents: "200",
          remaining_cents: "500",
          needs_review: false,
        },
        {
          id: "b2",
          due_date: "2027-01-10",
          total_cents: "100",
          paid_cents: "0",
          remaining_cents: "100",
          needs_review: false,
        },
      ],
    }),
    projectionWith({ source: "bank", total_cents: "1" }),
    "2026-12",
    money,
  );
  assert.equal(bills.length, 2);
  const [first, second] = bills as [(typeof bills)[number], (typeof bills)[number]];
  assert.equal(first.title, "Saldo da fatura");
  assert.equal(first.amount, "R$500");
  assert.equal(first.sub, "Vencimento: 10/12/2026");
  assert.deepEqual(first.payment, { paid: "200", remaining: "500" });
  assert.equal(first.status, null);
  assert.equal(first.paidNote, "Total R$700 · Pago R$200");
  assert.equal(second.paidNote, null);
});

test("bill: fatura do banco a conferir troca o pagamento pelo aviso", () => {
  const view = only(
    resolveCardBills(
      card({
        bills: [
          {
            id: "b1",
            due_date: "2026-12-10",
            total_cents: "0",
            paid_cents: "0",
            remaining_cents: "0",
            needs_review: true,
          },
        ],
      }),
      null,
      "2026-12",
      money,
    ),
  );
  assert.equal(view.amount, "Conferir valor");
  assert.deepEqual(view.status, { tone: "warn", label: "A conferir" });
  assert.equal(view.payment, null);
  assert.equal(view.reviewNote, true);
});

test("bill: sem projeção usa a estimativa e depois a posição atual", () => {
  const estimate = only(
    resolveCardBills(
      card({
        projection: {
          due_date: "2026-12-12",
          start_date: "2026-11-05",
          close_date: "2026-12-05",
          total_cents: "400",
          purchase_count: 3,
          needs_review: false,
        },
      }),
      null,
      "2026-12",
      money,
    ),
  );
  assert.equal(estimate.title, "Estimativa para 12/12/2026");
  assert.equal(
    estimate.sub,
    "Compras de 05/11/2026 a 05/12/2026 · 3 compra(s)",
  );

  const position = only(resolveCardBills(card(), null, "2026-12", money));
  assert.deepEqual(position.status, { tone: "neutral", label: "Posição atual" });
  assert.equal(position.sub, "Sem fatura fechada neste mês");
  assert.equal(position.amount, "R$500");
});

test("bill: cartão manual mostra o saldo da fatura informada ou nada", () => {
  assert.deepEqual(
    resolveCardBills(card({ connected: false }), null, "2026-12", money),
    [],
  );
  const view = only(
    resolveCardBills(
      card({
        connected: false,
        manual_bill: {
          amount_cents: "100",
          paid_cents: "40",
          remaining_cents: "60",
          due_date: "2026-12-09",
          paid: false,
        },
      }),
      null,
      "2026-12",
      money,
    ),
  );
  assert.equal(view.title, "Saldo da fatura informada");
  assert.equal(view.amount, "R$60");
  assert.deepEqual(view.payment, { paid: "40", remaining: "60" });
  assert.equal(view.sub, "Vencimento: 09/12/2026");
  assert.equal(view.paidNote, "Total R$100 · Pago R$40");
});

test("limit: usa o limite do banco ou o informado e escolhe o tom pelos 75% e 90%", () => {
  assert.equal(resolveLimit(card()), null);
  const at = (used: string) =>
    resolveLimit(
      card({ credit_limit_cents: "1000", committed_credit_cents: used }),
    )!;
  assert.equal(at("500").tone, "accent");
  assert.equal(at("750").tone, "warn");
  assert.equal(at("900").tone, "danger");
  assert.equal(at("5000").ratio, 100);
  assert.equal(
    resolveLimit(card({ credit_limit_cents: "1000" }))!.ratio,
    0,
  );
  assert.equal(
    resolveLimit(
      card({ connected: false, manual_limit_cents: "2000", credit_limit_cents: "1" }),
    )!.total,
    "2000",
  );
});

const manualBill = {
  amount_cents: "85000",
  due_date: "2026-12-10",
  paid: false,
};
const manualCard = (over: Record<string, unknown> = {}) =>
  card({
    connected: false,
    manual_limit_cents: "500000",
    manual_bill: manualBill,
    ...over,
  });
const changes = (
  c: Card,
  form: Partial<ReturnType<typeof manualCardSource>["source"]>,
) => {
  const { source, expectedBill } = manualCardSource(c);
  return manualCardChanges(
    source,
    { ...source, ...form },
    { manual_limit_cents: c.manual_limit_cents, expectedBill },
  );
};

test("manual: origem vem do limite e da fatura informados, vazia sem eles", () => {
  assert.deepEqual(manualCardSource(manualCard()).source, {
    limit: "5000,00",
    amount: "850,00",
    due_date: "2026-12-10",
    paid: false,
  });
  assert.deepEqual(manualCardSource(card({ connected: false })).source, {
    limit: "",
    amount: "",
    due_date: "",
    paid: false,
  });
});

test("manual: sem alteração não gera mudanças", () => {
  assert.equal(changes(manualCard(), {}), null);
});

test("manual: só o limite alterado envia limit e expected_limit", () => {
  assert.deepEqual(changes(manualCard(), { limit: "6000,00" }), {
    limit: "6000,00",
    expected_limit: "500000",
  });
  assert.deepEqual(
    changes(manualCard({ manual_limit_cents: null }), { limit: "10,00" }),
    { limit: "10,00", expected_limit: null },
  );
});

test("manual: qualquer campo da fatura alterado envia a fatura inteira", () => {
  const base = {
    amount: "850,00",
    due_date: "2026-12-10",
    paid: false,
    expected_bill: manualBill,
  };
  assert.deepEqual(changes(manualCard(), { amount: "900,00" }), {
    ...base,
    amount: "900,00",
  });
  assert.deepEqual(changes(manualCard(), { due_date: "2026-12-11" }), {
    ...base,
    due_date: "2026-12-11",
  });
  assert.deepEqual(changes(manualCard(), { paid: true }), {
    ...base,
    paid: true,
  });
});

test("manual: sem fatura existente a fatura esperada é nula", () => {
  assert.deepEqual(
    changes(manualCard({ manual_bill: null }), { amount: "10,00" }),
    { amount: "10,00", due_date: "", paid: false, expected_bill: null },
  );
});

test("manual: limite e fatura alterados juntos enviam todas as chaves", () => {
  assert.deepEqual(changes(manualCard(), { limit: "1,00", amount: "2,00" }), {
    limit: "1,00",
    expected_limit: "500000",
    amount: "2,00",
    due_date: "2026-12-10",
    paid: false,
    expected_bill: manualBill,
  });
});
