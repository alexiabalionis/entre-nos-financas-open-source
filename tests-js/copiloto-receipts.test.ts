import { test } from "node:test";
import assert from "node:assert/strict";
import { projectFuture, type FutureInput } from "../src/domain/future-months.ts";
import { briefingInput, emptyInput } from "../app/future/fixtures.ts";
import {
  balanceBridgeReceipt,
  goalsProgressReceipt,
  heroHeadline,
  horizonSnapshot,
  isCurrentMonthTail,
  lowestCashReceipt,
  nextCardBillReceipt,
} from "../app/future/view-model.ts";
import { requiredMonthlyPace } from "../app/copilot/model.ts";
import { monthFlowAndStock } from "../app/future/flow-stock-model.ts";
import { projectionBasisRows } from "../app/future/basis-model.ts";
import { pendingReconciliationSummary, tagCardLines } from "../app/future/provenance.ts";
import type { HabitView } from "../app/insights/habits-model.ts";

const run = (input: FutureInput) => ({ input, result: projectFuture(input) });
const noDigits = (s: string) => !/\d/.test(s);

/** Mês 0 já sem entrada (pós-salário) e saldo alto: folga negativa, mas conta no azul. */
function tailInput(): FutureInput {
  const base = briefingInput();
  return {
    ...base,
    startBalance: 5000000n,
    income: base.income.filter((a) => a.month !== base.startMonth),
  };
}

// ---------------------------------------------------------------- horizonte

test("horizonSnapshot: muda com o horizonte e oculta valores", () => {
  const { input, result } = run(briefingInput());
  const short = horizonSnapshot(input, result, 3);
  const long = horizonSnapshot(input, result, 24);
  assert.notEqual(short.goalsProgress.value, long.goalsProgress.value);
  const masked = horizonSnapshot(input, result, 24, true);
  assert.ok(noDigits(masked.lowestCash.value));
  assert.ok(noDigits(masked.nextCardBill.value));
});

test("isCurrentMonthTail e heroHeadline: cauda do mês corrente não diz que falta dinheiro", () => {
  const { input, result } = run(tailInput());
  assert.equal(isCurrentMonthTail(input, result.rows[0]), true);
  const hero = heroHeadline(input, result, 12);
  assert.ok(hero.tailNote, "tem nota da cauda");
  assert.ok(!/^Em .* falta/.test(hero.lead));
  const masked = heroHeadline(input, result, 12, true);
  assert.ok(!/R\$|\d,\d{2}/.test(masked.tailNote?.text ?? ""));
  assert.ok(!/R\$|\d,\d{2}/.test(masked.lead + masked.detail));
});

test("isCurrentMonthTail: mês com entrada prevista nunca é cauda", () => {
  const { input, result } = run(briefingInput());
  assert.equal(isCurrentMonthTail(input, result.rows[0]), false);
});

// ---------------------------------------------------------------- comprovantes

test("balanceBridgeReceipt: reserva na conta entra como subtração e total fecha com o mês 0", () => {
  const base = briefingInput();
  const input: FutureInput = {
    ...base,
    goals: base.goals.map((g, i) => (i === 0 ? { ...g, location: "same_account" as const, saved: 500000n } : g)),
  };
  const result = projectFuture(input);
  const receipt = balanceBridgeReceipt(input, result);
  assert.ok(receipt);
  const keys = receipt.items.map((i) => i.key);
  assert.equal(keys[0], "bank-read");
  assert.equal(receipt.items[1]?.op, "−");
  assert.equal(receipt.items[2]?.label, "Saldo livre hoje");
  const last = receipt.items[receipt.items.length - 1];
  assert.equal(last?.kind, "total");
  const hidden = balanceBridgeReceipt(input, result, true);
  assert.ok(hidden?.items.every((i) => noDigits(i.value)));
});

test("balanceBridgeReceipt: reservas fora da conta não geram subtração", () => {
  const { input, result } = run(briefingInput());
  const receipt = balanceBridgeReceipt(input, result);
  assert.ok(receipt);
  assert.ok(!receipt.items.some((i) => i.key === "same-account-reserves"));
});

test("lowestCashReceipt: fica dentro do horizonte pedido", () => {
  const { input, result } = run(briefingInput());
  const receipt = lowestCashReceipt(input, result, 6);
  assert.ok(receipt);
  assert.ok(receipt.monthIndex >= 0 && receipt.monthIndex < 6);
  assert.equal(lowestCashReceipt(input, result, 0), null);
});

test("nextCardBillReceipt: sem cartão devolve null; com cartão traz a parcela", () => {
  const empty = run(emptyInput());
  assert.equal(nextCardBillReceipt(empty.input, empty.result, 12), null);
  const { input, result } = run(briefingInput());
  const receipt = nextCardBillReceipt(input, result, 12);
  assert.ok(receipt);
  const text = receipt.detailItems.map((i) => `${i.label} ${i.sub ?? ""}`).join(" | ");
  assert.match(text, /Geladeira/);
  assert.match(text, /parcela 4\/10/);
});

test("goalsProgressReceipt: uma linha por objetivo ativo e aponta o primeiro sem plano", () => {
  const { input, result } = run(briefingInput());
  const receipt = goalsProgressReceipt(input, result, 24);
  assert.equal(receipt.items.length, input.goals.filter((g) => g.status === "active").length);
  assert.equal(receipt.firstUnplannedGoalId, "viagem");
});

// ---------------------------------------------------------------- ritmo da reserva

test("requiredMonthlyPace: arredonda para cima e some quando não se aplica", () => {
  const goal = (over: Record<string, unknown>) =>
    ({
      status: "active",
      target_cents: "100000",
      saved_cents: "0",
      deadline_month: "2027-03",
      ...over,
    }) as unknown as Parameters<typeof requiredMonthlyPace>[0];
  const pace = requiredMonthlyPace(goal({}), "2026-12-10");
  assert.ok(pace);
  assert.ok(pace.monthly * BigInt(pace.months) >= 100000n);
  assert.equal(requiredMonthlyPace(goal({ status: "paused" }), "2026-12-10"), null);
  assert.equal(requiredMonthlyPace(goal({ saved_cents: "100000" }), "2026-12-10"), null);
  assert.equal(requiredMonthlyPace(goal({ deadline_month: null }), "2026-12-10"), null);
});

// ---------------------------------------------------------------- Plano 01

test("monthFlowAndStock: as duas equações batem com a linha do mês", () => {
  const { input, result } = run(briefingInput());
  for (const index of [0, 1, 5]) {
    const row = result.rows[index]!;
    const eq = monthFlowAndStock(input, result, index)!;
    assert.deepEqual(eq.flow.map((t) => t.key), ["in", "out", "free"]);
    assert.deepEqual(eq.stock.map((t) => t.key), ["open", "move", "close"]);
    const reais = (s: string) => Number(s.replace(/\./g, "").replace(",", ".").replace("−", "-").replace(/[^\d.-]/g, ""));
    assert.equal(reais(eq.flow[0]!.value) - reais(eq.flow[1]!.value), reais(eq.flow[2]!.value));
    const move = eq.stock[1]!.op === "−" ? -reais(eq.stock[1]!.value) : reais(eq.stock[1]!.value);
    assert.equal(reais(eq.stock[0]!.value) + move, reais(eq.stock[2]!.value));
    assert.equal(row.cash.closing - row.cash.opening === 0n, move === 0);
  }
});

test("monthFlowAndStock: índice fora da projeção é null e valores ocultos não mostram dígitos", () => {
  const { input, result } = run(briefingInput());
  assert.equal(monthFlowAndStock(input, result, 999), null);
  const eq = monthFlowAndStock(input, result, 1, true)!;
  assert.ok([...eq.flow, ...eq.stock].every((t) => noDigits(t.value)));
});

// ---------------------------------------------------------------- Plano 02

test("projectionBasisRows: seis linhas e selo de frescor do saldo", () => {
  const { input, result } = run(briefingInput());
  const rows = projectionBasisRows(input, result);
  assert.deepEqual(
    rows.map((r) => r.key),
    ["bank-balance", "reserves", "income", "fixed", "everyday", "cards"],
  );
  assert.equal(rows[0]!.badge.label, "Atualizado");
  const old = projectionBasisRows({ ...input, snapshotDate: "2026-11-20" }, result);
  assert.equal(old[0]!.badge.label, "Desatualizado");
  const none = projectionBasisRows({ ...input, snapshotDate: null }, result);
  assert.equal(none[0]!.badge.label, "Sem leitura");
});

test("projectionBasisRows: renda usa o primeiro mês cheio quando o mês 0 não tem entrada", () => {
  const { input, result } = run(tailInput());
  const income = projectionBasisRows(input, result).find((r) => r.key === "income")!;
  assert.ok(/6\.000/.test(income.value), `renda deveria mostrar o salário cheio, veio ${income.value}`);
});

test("projectionBasisRows: valores ocultos não mostram dígitos nos números", () => {
  const { input, result } = run(briefingInput());
  const rows = projectionBasisRows(input, result, true);
  for (const r of rows.filter((x) => x.key !== "cards")) assert.ok(noDigits(r.value), `${r.key}: ${r.value}`);
});

// ---------------------------------------------------------------- Plano 03

test("tagCardLines: selo de origem por tipo de linha da fatura", () => {
  const { result } = run(briefingInput());
  const lines = tagCardLines(result, 0);
  assert.ok(lines.length > 0);
  const byLabel = new Map(lines.map((l) => [l.label, l]));
  assert.equal(byLabel.get("Geladeira")?.badge?.label, "Previsto");
  assert.equal(byLabel.get("Assinaturas e apps")?.badge?.tone, "neutral");
  const estimated = lines.filter((l) => l.estimate);
  for (const l of estimated) assert.deepEqual(l.badge, { label: "Em aberto", tone: "warn" });
  assert.ok(lines.every((l) => l.badge));
  assert.deepEqual(tagCardLines(result, 999), []);
});

test("pendingReconciliationSummary: só conta o que não foi confirmado no extrato", () => {
  const mv = (kind: "deposit" | "withdrawal", cents: number, verified: boolean) => ({ kind, cents, verified });
  const goals = [
    { movements: [mv("deposit", 10000, false), mv("deposit", 5000, true), mv("withdrawal", 2000, false)] },
    { movements: [mv("deposit", 300, false)] },
  ] as unknown as Parameters<typeof pendingReconciliationSummary>[0];
  const s = pendingReconciliationSummary(goals);
  assert.equal(s.count, 3);
  assert.equal(s.depositsCents, 10300n);
  assert.equal(s.withdrawalsCents, 2000n);
  assert.equal(s.totalCents, 12300n);
  assert.equal(pendingReconciliationSummary([]).count, 0);
});

// ---------------------------------------------------------------- Plano 04

test("HabitView aceita a visão de projeção", () => {
  const view: HabitView = "projection";
  assert.equal(view, "projection");
});
