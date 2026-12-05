import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../src/server/db.ts";
import { readProjection } from "../src/server/projection.ts";
import { changeDueDate } from "../src/server/recurrence-occurrence.ts";
import { readRoutine } from "../src/server/routine.ts";
import {
  coverName,
  pickCover,
  type CoverLine,
  type OpenSeriesItem,
} from "../src/server/fixed-bank-cover.ts";
import { fixedBill, slotsOf } from "./no-double-count-helpers.ts";
import { bankWorld, stateOf } from "./value-contracts-helpers.ts";

const item = (over: Partial<OpenSeriesItem>): OpenSeriesItem => ({
  id: "i1",
  month: "2026-11-01",
  planned_cents: "114521",
  category_id: "c1",
  expected_date: "2026-11-01",
  account_id: "card1",
  card: true,
  frequency: "month",
  match_text: null,
  label: "KIRO POWERSEATTLEUSA",
  ...over,
});

const line = (over: Partial<CoverLine>): CoverLine => ({
  id: "t1",
  source: "card",
  description: "KIRO POWERSEATTLEUSA",
  cents: "120303",
  transaction_date: "2026-11-01",
  account_id: "card1",
  month: "2026-11",
  ...over,
});

test("nome da conta fixa sai da primeira palavra sem o tipo da operação", () => {
  assert.equal(coverName(null, "KIRO POWERSEATTLEUSA"), "KIRO");
  assert.equal(coverName(null, "Pix enviado MARIA EXEMPLO DA SILVA"), "MARIA");
  assert.equal(coverName(null, "Academia Exemplo Pessoa Sao PauloBRA"), "ACADEMIA");
});

test("compra na fatura do mês cobre a conta fixa do cartão, mesmo com valor 5% maior", () => {
  assert.equal(pickCover(item({}), [line({})], new Set())?.id, "t1");
});

test("compra de outra fatura, outro cartão ou outro nome não cobre", () => {
  const used = new Set<string>();
  assert.equal(pickCover(item({}), [line({ month: "2026-12" })], used), null);
  assert.equal(pickCover(item({}), [line({ account_id: "card2" })], used), null);
  assert.equal(pickCover(item({}), [line({ description: "GOOGLE ONE" })], used), null);
  assert.equal(pickCover(item({}), [line({ cents: "200000" })], used), null);
});

test("Pix agendado cobre a conta fixa da conta corrente; outro Pix de mesmo valor não", () => {
  const fixed = item({
    label: "Pix enviado JOAO EXEMPLO SILVA SOUZA",
    planned_cents: "40000",
    expected_date: "2026-11-25",
    account_id: "cc",
    card: false,
  });
  const lines = [
    line({ id: "v", source: "checking", account_id: "cc", description: "Pix enviado Carla Exemplo", cents: "40000", transaction_date: "2026-11-24" }),
    line({ id: "f", source: "checking", account_id: "cc", description: "Pix agendado JOAO EXEMPLO S SOUZA", cents: "40000", transaction_date: "2026-11-25" }),
  ];
  assert.equal(pickCover(fixed, lines, new Set())?.id, "f");
});

test("semanal não pega o pagamento da semana vizinha e cada linha cobre uma vez", () => {
  const weekly = item({
    label: "Pix enviado LUCIA EXEMPLO DOS SANTOS",
    planned_cents: "23000",
    expected_date: "2026-11-15",
    account_id: "cc",
    card: false,
    frequency: "week",
  });
  const paid = line({ id: "p", source: "checking", account_id: "cc", description: "Pix enviado LUCIA EXEMPLO DOS SANTOS", cents: "23000", transaction_date: "2026-11-08" });
  assert.equal(pickCover(weekly, [paid], new Set()), null);
  const near = { ...paid, transaction_date: "2026-11-15" };
  assert.equal(pickCover(weekly, [near], new Set(["p"])), null);
  assert.equal(pickCover(weekly, [near], new Set())?.id, "p");
});

test("conta fixa coberta pelo banco não soma em 'ainda vai pagar'", async () => {
  const { openPlannedCents } = await import("../src/domain/budget.ts");
  const base = { purpose: "expense", planned_cents: "40000", paid_cents: null, archived: false, derived: false, event_id: null };
  assert.equal(openPlannedCents([base]), 40000n);
  assert.equal(openPlannedCents([{ ...base, bank_cover: { cents: "40000" } }]), 0n);
});

test("status da conta fixa coberta: na fatura ou no banco, com o valor do banco", async () => {
  const { fixedState, fixedSubtitle, shownCents } = await import("../app/fixed/fixed-status.ts");
  const base = { status: "open", event_id: null, paid_cents: null, planned_cents: "40000", due_date: "2026-11-25", candidates: [], currency: "BRL" };
  const cover = { bank_transaction_id: "t", source: "checking" as const, description: "Pix agendado", transaction_date: "2026-11-25", cents: "40000" };
  assert.equal(fixedState({ ...base, bank_cover: cover }), "bank");
  assert.equal(fixedSubtitle({ ...base, bank_cover: cover }, "2026-11-16"), "Agendado no banco para 25/11/2026");
  const card = { ...cover, source: "card" as const, transaction_date: "2026-11-01", cents: "120303" };
  assert.equal(fixedState({ ...base, bank_cover: card }), "card");
  assert.equal(shownCents({ ...base, bank_cover: card }), "120303");
});

test("sem o nome na descrição, só o valor exato no dia do vencimento cobre", () => {
  const lesson = item({
    label: "Aulas de espanhol",
    planned_cents: "45000",
    expected_date: "2026-12-01",
    account_id: "cc",
    card: false,
  });
  const pix = line({ id: "val", source: "checking", account_id: "cc", description: "Pix agendado Paula Exemplo Garcia", cents: "45000", transaction_date: "2026-12-01" });
  assert.equal(pickCover(lesson, [pix], new Set())?.id, "val");
  assert.equal(pickCover(lesson, [{ ...pix, transaction_date: "2026-12-02" }], new Set()), null);
  assert.equal(pickCover(lesson, [{ ...pix, cents: "45100" }], new Set()), null);
  assert.equal(pickCover(lesson, [pix], new Set(["val"])), null);
});

test("conta fixa no cartão é coberta na data da cobrança e conta uma vez na fatura", async () => {
  const db = await openDatabase();
  try {
    const today = "2026-11-11";
    const w = await bankWorld(db, "cobertura-cartao", today);
    const series = await fixedBill(w, {
      label: "Streaming",
      cents: 15000,
      start: "2026-11-15",
      frequency: "year",
      account: w.card,
      today,
    });
    const [slot] = await slotsOf(db, series);
    assert.deepEqual([slot.month, slot.due], ["2026-12-01", "2026-12-20"]);

    const totals = async () => {
      const { summary, outflow } = await stateOf(w, "2026-12");
      return {
        spent: summary.expense_cents,
        open: outflow.reduce((sum, row) => sum + BigInt(row.open_planned_cents), 0n),
        committed: outflow.reduce((sum, row) => sum + BigInt(row.committed_cents), 0n),
      };
    };
    assert.deepEqual(await totals(), { spent: "0", open: 15000n, committed: 15000n });

    await w.pending({ local: w.card, date: "2026-11-15", description: "STREAMING", cents: -15000 });
    assert.deepEqual(await totals(), { spent: "15000", open: 0n, committed: 15000n });
    assert.deepEqual((await stateOf(w, "2026-12")).outflow.map((row) => row.category_id), [w.housing]);
    assert.equal((await stateOf(w, "2026-11")).summary.expense_cents, "0");
  } finally {
    await db.close();
  }
});

test("compra de outro estabelecimento na mesma data e valor não cobre a conta fixa do cartão", async () => {
  const db = await openDatabase();
  try {
    const today = "2026-11-11";
    const w = await bankWorld(db, "cobertura-outro-estabelecimento", today);
    await fixedBill(w, {
      label: "Streaming", cents: 15000, start: "2026-11-15",
      frequency: "year", account: w.card, today,
    });
    await w.pending({ local: w.card, date: "2026-11-15", description: "FARMACIA", cents: -15000 });

    const { summary, outflow } = await stateOf(w, "2026-12");
    assert.equal(summary.expense_cents, "15000");
    assert.equal(outflow.reduce((sum, row) => sum + BigInt(row.committed_cents), 0n), 30000n);
    assert.equal(outflow.find((row) => row.category_id === w.housing)?.open_planned_cents, "15000");
  } finally {
    await db.close();
  }
});

test("cobertura do orçamento preserva outra cobrança prevista no caixa projetado", async () => {
  const db = await openDatabase();
  try {
    const today = "2026-11-11";
    const w = await bankWorld(db, "cobertura-projecao", today);
    await fixedBill(w, {
      label: "Streaming", cents: 15000, start: "2026-11-15",
      frequency: "year", account: w.card, today,
    });
    await fixedBill(w, {
      label: "Internet", cents: 15000, start: "2026-11-25",
      frequency: "year", account: w.card, today,
    });
    await w.pending({ local: w.card, date: "2026-11-15", description: "STREAMING", cents: -15000 });
    await db.query(
      "INSERT INTO manual_card_bills(household_id,account_id,month,amount_cents,due_date,paid,updated_by) VALUES($1,$2,'2026-12-01',15000,'2026-12-20',false,$3)",
      [w.user.familyId, w.card, w.user.userId],
    );

    const projection = await readProjection(db, w.user, { today, horizonEnd: "2026-12-21" });
    const due = projection.flows.filter((flow) => flow.cons.date === "2026-12-20");
    assert.deepEqual(due.map((flow) => [flow.key, flow.cons.cents]), [
      [`bill:${w.card}:2026-12`, 15000n],
      ["cardplan:2026-12", 15000n],
    ]);
  } finally {
    await db.close();
  }
});

test("conta fixa em conta corrente continua coberta pela data de vencimento editada", async () => {
  const db = await openDatabase();
  try {
    const today = "2026-11-01";
    const w = await bankWorld(db, "cobertura-corrente", today);
    const series = await fixedBill(w, {
      label: "Condomínio",
      cents: 15000,
      start: "2026-11-05",
      frequency: "year",
      account: w.bank,
      today,
    });
    const [slot] = await slotsOf(db, series);
    await changeDueDate(db, w.user, {
      item_id: slot.id,
      version: slot.version,
      due_date: "2026-11-25",
    });
    const bankId = await w.pending({
      local: w.bank,
      date: "2026-11-25",
      description: "PIX TITULAR SINTETICO",
      cents: -15000,
      group: "expense",
    });
    const { items } = await readRoutine(db, w.user, "2026-11");
    assert.equal(items.find((entry) => entry.id === slot.id)?.bank_cover?.bank_transaction_id, bankId);
  } finally {
    await db.close();
  }
});
