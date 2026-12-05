import assert from "node:assert/strict";
import { test } from "node:test";
import { asUser, openDatabase } from "../src/server/db.ts";
import { cancelEvent, restoreEvent } from "../src/server/event-cancel.ts";
import { readFuture } from "../src/server/future-plan.ts";
import { readIncomeEntries, readInsights } from "../src/server/insights.ts";
import { setupWorld, spend } from "./no-double-count-helpers.ts";
import { stateOf } from "./value-contracts-helpers.ts";

test("uma entrada cancelada sai do Mês, do Panorama, do Copiloto e da fonte da Judite até ser restaurada", async () => {
  const db = await openDatabase();
  try {
    const w = await setupWorld(db, "receita-cancelada");
    const active = await spend(w, {
      kind: "income", date: "2026-11-04", description: "Recebimento de exemplo", cents: 100000,
    });
    const cancelled = await spend(w, {
      kind: "income", date: "2026-11-05", description: "Entrada duplicada de exemplo", cents: 20000,
    });

    await spend(w, {
      date: "2026-11-06", description: "Despesa de exemplo", cents: 50000,
    });

    async function verify(expected: string, eventIds: string[]) {
      const state = await stateOf(w, "2026-11");
      assert.equal(state.summary.income_cents, expected, "Mês");

      const panorama = await readInsights(db, w.user, { today: "2026-11-11" });
      assert.equal(panorama.months.find((month) => month.month === "2026-11")?.in, BigInt(expected), "Panorama");

      const future = await readFuture(db, w.user, { today: "2026-12-05", months: 3 });
      assert.equal(future.input.signals?.history?.avg, BigInt(expected) - 50000n, "Sobra média do Copiloto");

      const source = await asUser(db, w.user.userId, (tx) =>
        readIncomeEntries(tx, { familyId: w.user.familyId, from: "2026-11-01", to: "2026-12-01" }),
      );
      assert.deepEqual(source.map((entry) => entry.id).sort(), [...eventIds].sort(), "Fonte da Judite");
    }

    await verify("120000", [active, cancelled]);
    await cancelEvent(db, w.user, { event_id: cancelled });
    await verify("100000", [active]);
    await restoreEvent(db, w.user, { event_id: cancelled });
    await verify("120000", [active, cancelled]);
  } finally {
    await db.close();
  }
});
