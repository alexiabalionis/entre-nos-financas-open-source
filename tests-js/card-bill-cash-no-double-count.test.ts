import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase, asUser } from "../src/server/db.ts";
import { createManualEventTx } from "../src/server/manual.ts";
import {
  bankWorld,
  realized,
  stateOf,
  stateSpent,
  total,
} from "./value-contracts-helpers.ts";
import { spend } from "./no-double-count-helpers.ts";

// Mundo do bankWorld: o cartão fecha dia 13 e vence dia 20. Compra até 13/11
// pesa na fatura de novembro; compra de 15/11 cai na fatura de dezembro.
async function cardWorld(tag: string) {
  const db = await openDatabase();
  const w = await bankWorld(db, tag);
  const buy = (date: string, description: string, cents: number) =>
    spend(w, {
      account: w.card,
      date,
      description,
      cents,
      kind: "card_purchase",
      category: w.market,
    });
  const payBill = (date: string, cents: number) =>
    asUser(db, w.user.userId, (tx) =>
      createManualEventTx(tx, w.user, {
        account_id: w.bank,
        date,
        description: "PAGAMENTO FATURA",
        amount: `-${(cents / 100).toFixed(2).replace(".", ",")}`,
        kind: "card_payment",
        category_id: null,
        counter_account_id: w.card,
        counter_currency: null,
        counter_amount: null,
        related_event_id: null,
      }),
    );
  return { db, w, buy, payBill };
}

test("compra, parcela e fatura atravessam a virada do mês e cada real entra uma vez", async () => {
  const { db, w, buy } = await cardWorld("cc-virada");
  try {
    await buy("2026-10-25", "COMPRA OUTUBRO", 10000);
    await buy("2026-11-10", "PARCELA 1/2 TV", 5000);
    await buy("2026-11-15", "PARCELA 2/2 TV", 5000);
    const novembro = await stateSpent(w, "2026-11");
    const dezembro = await stateSpent(w, "2026-12");
    assert.deepEqual([novembro, dezembro], ["15000", "5000"]);
    const rows = await realized(w, "2026-10-01", "2027-01-01");
    assert.equal(total(rows), 20000n);
  } finally {
    await db.close();
  }
});

test("pagamento de fatura mexe no caixa e não vira consumo", async () => {
  const { db, w, buy, payBill } = await cardWorld("cc-pagamento");
  try {
    await buy("2026-11-10", "COMPRA", 15000);
    const saldo = async () =>
      BigInt(
        (await stateOf(w, "2026-11")).accounts.find((a) => a.id === w.bank)!
          .balance_cents!,
      );
    const saldoAntes = await saldo();
    const consumoAntes = [
      await stateSpent(w, "2026-11"),
      total(await realized(w, "2026-11-01", "2026-12-01")),
    ];
    await payBill("2026-11-11", 15000);
    assert.equal(await saldo(), saldoAntes - 15000n);
    assert.deepEqual(
      [
        await stateSpent(w, "2026-11"),
        total(await realized(w, "2026-11-01", "2026-12-01")),
      ],
      consumoAntes,
    );
    assert.deepEqual(consumoAntes, ["15000", 15000n]);
  } finally {
    await db.close();
  }
});

test("tarifa de câmbio é um lançamento separado e soma uma vez ao consumo", async () => {
  const { db, w, buy } = await cardWorld("cc-tarifa");
  try {
    await buy("2026-11-10", "COMPRA EM REAIS", 20000);
    const antes = total(await realized(w, "2026-11-01", "2026-12-01"));
    await spend(w, {
      date: "2026-11-10",
      description: "TARIFA CAMBIO",
      cents: 700,
      kind: "fee",
      category: w.market,
    });
    const rows = await realized(w, "2026-11-01", "2026-12-01");
    assert.equal(total(rows), antes + 700n);
    assert.equal(rows.filter((r) => r.cents === 20000n).length, 1);
    assert.equal(rows.filter((r) => r.cents === 700n).length, 1);
    assert.equal(await stateSpent(w, "2026-11"), "20700");
  } finally {
    await db.close();
  }
});
