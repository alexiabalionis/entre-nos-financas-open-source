import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openDatabase, asUser } from "../src/server/db.ts";
import { createFamily, type Identity } from "../src/server/auth.ts";
import { saveManualCard } from "../src/server/manual-cards.ts";
import { readCards } from "../src/server/cards.ts";
import { sendDueReminders } from "../src/server/notifications.ts";
import { createManualEvent } from "../src/server/manual.ts";
import { readProjection } from "../src/server/projection.ts";
import { readCards as readFutureCards } from "../src/server/future-plan-cards.ts";
import { cardOverview } from "../src/domain/card-overview.ts";
import { paymentAgenda } from "../src/domain/payment-agenda.ts";
import { bankEventsSetup } from "./bank-events-helpers.ts";
import webpush from "web-push";

test("manual card bills upsert without financial postings, isolate families, validate exact cents and remind only open bills", async () => {
  const db = await openDatabase(),
    send = webpush.sendNotification;
  try {
    const make = async (email: string) => {
      const userId = await createFamily(db, {
        name: "Teste",
        familyName: "Casa",
        email,
        password: "Sintetica!2026abcd",
      });
      const familyId = (
        await db.query<{ household_id: string }>(
          "SELECT household_id FROM members WHERE user_id=$1",
          [userId],
        )
      ).rows[0].household_id;
      return {
        userId,
        familyId,
        name: "Teste",
        email,
        role: "owner",
      } as Identity;
    };
    const u = await make("manual@example.invalid"),
      other = await make("manual-other@example.invalid"),
      account = randomUUID();
    await db.query(
      `INSERT INTO accounts(id,household_id,name,institution,currency,kind,created_by) VALUES($1,$2,'Porto','Porto','BRL','card',$3)`,
      [account, u.familyId, u.userId],
    );
    const today = (
        await db.query<{ today: string }>(
          "SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS today",
        )
      ).rows[0].today,
      month = today.slice(0, 7);
    const input = {
      account_id: account,
      month,
      limit: "10.000,01",
      amount: "1.234,56",
      due_date: today,
      paid: false,
    };
    const snapshot = async () => {
      const out = [];
      for (const t of [
        "economic_events",
        "ledger_entries",
        "monthly_items",
        "planning_lines",
      ])
        out.push(
          (
            await db.query(
              `SELECT to_jsonb(x)::text AS row FROM ${t} x ORDER BY to_jsonb(x)::text`,
            )
          ).rows,
        );
      return JSON.stringify(out);
    };
    const before = await snapshot();
    await saveManualCard(db, u, input);
    await saveManualCard(db, u, { ...input, amount: "1.111,11" });
    let c = (await readCards(db, u, month))[0];
    assert.equal(c.manual_limit_cents, "1000001");
    assert.equal(c.manual_bill?.amount_cents, "111111");
    assert.equal(c.registered_cents, "0");
    assert.equal(c.preview_cents, "0");
    assert.equal(c.connected, false);
    assert.equal(
      (await db.query("SELECT * FROM manual_card_bills")).rows.length,
      1,
    );
    await assert.rejects(saveManualCard(db, { ...u, role: "reader" }, input));
    await assert.rejects(saveManualCard(db, other, input));
    await assert.rejects(saveManualCard(db, u, { ...input, amount: "1,234" }));
    await assert.rejects(saveManualCard(db, u, { ...input, limit: "-1,00" }));
    await assert.rejects(
      saveManualCard(db, u, { ...input, due_date: "2026-02-30" }),
    );
    await assert.rejects(saveManualCard(db, u, { ...input, amount: "" }));
    assert.equal(
      (
        await asUser(db, other.userId, (tx) =>
          tx.query("SELECT * FROM manual_card_bills"),
        )
      ).rows.length,
      0,
    );
    await assert.rejects(
      asUser(db, other.userId, (tx) =>
        tx.query(
          `INSERT INTO manual_card_settings(household_id,account_id,limit_cents,updated_by) VALUES($1,$2,1,$3)`,
          [u.familyId, account, other.userId],
        ),
      ),
    );
    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    await db.query(
      `INSERT INTO push_subscriptions(id,household_id,user_id,endpoint,keys) VALUES($1,$2,$3,'https://web.push.apple.com/synthetic-manual',$4)`,
      [
        randomUUID(),
        u.familyId,
        u.userId,
        JSON.stringify({ p256dh: "synthetic", auth: "synthetic" }),
      ],
    );
    webpush.sendNotification = (async () => ({
      statusCode: 201,
      body: "",
      headers: {},
    })) as typeof send;
    assert.equal((await sendDueReminders(db)).sent, 1);
    await db.query("UPDATE push_subscriptions SET last_sent=NULL");
    await saveManualCard(db, u, { ...input, paid: true });
    const oldBill = { amount_cents: "123456", due_date: today, paid: false };
    const paidBill = { ...oldBill, paid: true };
    await saveManualCard(db, u, { account_id: account, month, limit: "1400,00", expected_limit: "1000001" });
    assert.equal((await readCards(db, u, month))[0].manual_bill?.paid, true);
    await assert.rejects(saveManualCard(db, u, { ...input, expected_bill: oldBill }), /Outra pessoa/);
    await assert.rejects(saveManualCard(db, u, input), /Outra pessoa/);
    await assert.rejects(saveManualCard(db, u, {
      account_id: account, month, amount: "", due_date: "", paid: false, expected_bill: paidBill,
    }), /Remover fatura/);
    assert.equal((await sendDueReminders(db)).sent, 0);
    await saveManualCard(db, u, { ...input, amount: "0,00", paid: false, expected_bill: paidBill });
    assert.equal((await sendDueReminders(db)).sent, 0);
    c = (await readCards(db, u, month))[0];
    assert.equal(c.manual_bill?.amount_cents, "0");
    const otherRemoval = await asUser(db, other.userId, (tx) => tx.query(
      "DELETE FROM manual_card_bills WHERE account_id=$1 RETURNING account_id", [account],
    ));
    assert.equal(otherRemoval.rows.length, 0);
    await saveManualCard(db, u, { account_id: account, month, remove_bill: true,
      expected_bill: { amount_cents: "0", due_date: today, paid: false } });
    assert.equal((await readCards(db, u, month))[0].manual_bill, null);
    assert.equal(await snapshot(), before);
  } finally {
    webpush.sendNotification = send;
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    await db.close();
  }
});

test("pagamentos parciais reduzem apenas a fatura correspondente na agenda, cartões e projeção", async () => {
  const db = await openDatabase();
  try {
    const { user, familyId, card, account, line, read } = await bankEventsSetup(db);
    const manual = randomUUID();
    const payer = await account("checking", "Conta do parceiro");
    await db.query(`INSERT INTO accounts(id,household_id,name,institution,currency,kind,created_by)
      VALUES($1,$2,'Cartão manual','Banco fictício','BRL','card',$3)`, [manual, familyId, user.userId]);
    await saveManualCard(db, user, { account_id: manual, month: "2026-11", limit: "2000,00",
      amount: "618,49", due_date: "2026-11-10", paid: false });

    const settled = { date: "2026-11-05", description: "Pagamento parcial", account_id: payer.local,
      counter_account_id: manual, amount: "-118,49", kind: "card_payment", category_id: null,
      counter_currency: null, counter_amount: null, related_event_id: null };
    await createManualEvent(db, user, settled);
    const voided = await createManualEvent(db, user, { ...settled, amount: "-18,00" });
    await db.query("UPDATE economic_events SET cancelled_at=now() WHERE id=$1", [voided]);

    const bill = randomUUID();
    await db.query(`INSERT INTO bank_card_bills(id,household_id,bank_account_id,remote_id,due_date,close_date,total_cents,currency,charges_cents)
      VALUES($1,$2,$3,$4,'2026-11-10','2026-11-01',12000,'BRL',0)`, [bill, familyId, card.bank, randomUUID()]);
    await db.query(`INSERT INTO bank_card_bills(id,household_id,bank_account_id,remote_id,due_date,close_date,total_cents,currency,charges_cents,payments)
      VALUES($1,$2,$3,$4,'2026-12-10','2026-12-01',12000,'BRL',0,$5)`, [randomUUID(), familyId, card.bank, randomUUID(),
      JSON.stringify([{ id: "same-payment-in-next-cycle", cents: "3000", date: "2026-11-06" }])]);
    await line(payer, "2026-11-05", -3000, "PAGAMENTO FATURA CARTAO");
    await line(card, "2026-11-05", 3000, "PAGAMENTO RECEBIDO");
    assert.equal((await read()).pairs, 1);

    const cards = await readCards(db, user, "2026-11");
    const manualBill = cards.find((c) => c.local_account_id === manual)!.manual_bill!;
    const bankBill = cards.find((c) => c.local_account_id === card.local)!.bills[0];
    assert.deepEqual([manualBill.amount_cents, manualBill.paid_cents, manualBill.remaining_cents], ["61849", "11849", "50000"]);
    assert.deepEqual([bankBill.total_cents, bankBill.paid_cents, bankBill.remaining_cents], ["12000", "3000", "9000"]);
    assert.equal(cardOverview(cards).total_cents, "59000");
    assert.deepEqual(paymentAgenda(cards, []).map((item) => item.amount_cents).sort(), ["50000", "9000"]);
    const december = await readCards(db, user, "2026-12");
    assert.equal(december.find((c) => c.local_account_id === card.local)?.bills[0].remaining_cents, "12000");

    const projection = await readProjection(db, user, { today: "2026-11-06" });
    assert.equal(projection.flows.find((f) => f.key === `bill:${manual}:2026-11`)?.cons.cents, 50000n);
    assert.equal(projection.flows.find((f) => f.key === `bill:${card.local}:2026-11`)?.cons.cents, 9000n);
    const future = await asUser(db, user.userId, (tx) => readFutureCards(tx, familyId, "2026-11-06", ["2026-11", "2026-12"], []));
    assert.equal(future.find((c) => c.card === manual)?.bills[0].total, 50000n);

    await createManualEvent(db, user, { ...settled, date: "2026-11-06", amount: "-500,00" });
    const after = await readCards(db, user, "2026-11");
    assert.equal(after.find((c) => c.local_account_id === manual)?.manual_bill?.remaining_cents, "0");
    assert.deepEqual(paymentAgenda(after, []).map((item) => item.amount_cents), ["9000"]);
  } finally {
    await db.close();
  }
});
