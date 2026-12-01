// Isolamento ponta a ponta entre duas famílias fictícias: leitura, edição,
// sincronização bancária e consultas da Judite. Resultados e trilhas
// (audit_events, chat_turns) ficam restritos à família autenticada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { openDatabase, asUser, type Database } from "../src/server/db.ts";
import { createFamily, issueSession, identity, type Identity } from "../src/server/auth.ts";
import { createManualEvent } from "../src/server/manual.ts";
import { readState } from "../src/server/state.ts";
import { renameEvent } from "../src/server/rename.ts";
import { cancelEvent } from "../src/server/event-cancel.ts";
import { PluggyReader } from "../src/server/pluggy.ts";
import { saveBankCredentials, connectBank, readBanks, mapBankAccount, syncBank } from "../src/server/banks.ts";
import { createConversation, openConversation, sendChat, listConversations } from "../src/server/chat-history.ts";

process.env.BANK_CONNECTIONS_KEY ??= randomBytes(32).toString("base64");

const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7);
const day = `${month}-01`;

type Family = { user: Identity; account: string; category: string; event: string; marker: string; cents: string };

async function family(db: Database, slug: string, marker: string, amount: string, cents: string): Promise<Family> {
  const userId = await createFamily(db, {
    email: `${slug}@example.invalid`,
    name: `Pessoa ${slug}`,
    familyName: `Casa ${marker}`,
    password: "SenhaFicticia!2026",
  });
  // Identidade pelo caminho real: sessão emitida e resolvida pelo servidor.
  const user = (await identity(db, await issueSession(db, userId)))!;
  const account = randomUUID();
  await asUser(db, userId, (tx) =>
    tx.query(
      "INSERT INTO accounts(id,household_id,name,institution,currency,kind,created_by) VALUES($1,$2,$3,'Teste','BRL','checking',$4)",
      [account, user.familyId, `Conta ${marker}`, userId],
    ),
  );
  const category = (
    await asUser(db, userId, (tx) =>
      tx.query<{ id: string }>("SELECT id FROM categories WHERE household_id=$1 ORDER BY name LIMIT 1", [user.familyId]),
    )
  ).rows[0].id;
  const event = await createManualEvent(db, user, expense(account, category, `Padaria ${marker}`, amount));
  return { user, account, category, event, marker, cents };
}

function expense(account: string, category: string, description: string, amount = "-1,00") {
  return {
    account_id: account,
    date: day,
    description,
    amount,
    kind: "expense",
    category_id: category,
    counter_account_id: null,
    counter_currency: null,
    counter_amount: null,
    related_event_id: null,
  };
}

/** Linhas por família vistas sem RLS: prova que tentativas recusadas não gravaram nada. */
async function eventsByFamily(db: Database) {
  return (
    await db.query<{ household_id: string; n: number }>(
      "SELECT household_id,count(*)::integer AS n FROM economic_events GROUP BY household_id ORDER BY household_id",
    )
  ).rows;
}

/** Pluggy falso por família. */
function bankFactory(marker: string) {
  const item = randomUUID(),
    remote = randomUUID();
  const factory = () =>
    new PluggyReader({ clientId: "synthetic", clientSecret: `segredo-${marker}` }, async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth") return Response.json({ apiKey: "test-only-token" });
      if (url.pathname.startsWith("/items/"))
        return Response.json({ id: item, status: "UPDATED", consentExpiresAt: null, lastUpdatedAt: `${day}T12:00:00Z`, connector: { name: "MeuPluggy" } });
      if (url.pathname === "/accounts")
        return Response.json({
          total: 1,
          results: [{ id: remote, itemId: item, type: "BANK", name: `Banco ${marker}`, balance: 10, currencyCode: "BRL" }],
        });
      return Response.json({
        results: [
          {
            id: `remoto-${marker}`,
            accountId: remote,
            date: `${day}T10:00:00Z`,
            description: `Mercado ${marker}`,
            amount: -42.42,
            type: "DEBIT",
            status: "POSTED",
            currencyCode: "BRL",
            providerId: `provider-${marker}`,
          },
        ],
        next: null,
      });
    });
  return { item, factory };
}

/** Provedor de IA falso: pede buscar_movimentos e guarda o corpo cru de cada chamada. */
function fakeJudite(bodies: string[]) {
  let round = 0;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    bodies.push(init?.body ?? "");
    const reply = round++ === 0 ? { tool: { name: "buscar_movimentos" } } : { text: "Pronto.", action: null };
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply) } }] });
  }) as typeof fetch;
}

async function ownRows<T extends Record<string, unknown>>(db: Database, f: Family, sql: string, params: unknown[] = []) {
  return (await asUser(db, f.user.userId, (tx) => tx.query<T>(sql, params))).rows;
}

/** Só o que voltou de ferramentas para o modelo (não o contexto com nome da casa etc.). */
function toolResults(bodies: string[]) {
  return bodies.flatMap((body) =>
    (JSON.parse(body) as { messages: { role: string; content: string }[] }).messages
      .filter((m) => m.role === "user" && m.content.startsWith("{"))
      .flatMap((m) => (JSON.parse(m.content) as { tool_results?: { chamada: { name: string }; resultado: unknown }[] }).tool_results ?? []),
  );
}

test("duas famílias fictícias: leitura, edição, sincronização e Judite ficam restritas à família autenticada", async () => {
  const db = await openDatabase();
  const fetchOriginal = globalThis.fetch;
  const envKeys = ["AI_PROVIDER", "GROQ_API_KEY", "GROQ_ZDR_CONFIRMED"];
  const env = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  try {
    const a = await family(db, "aurora", "Aurora", "-12,34", "1234");
    const b = await family(db, "bromelia", "Bromelia", "-56,78", "5678");
    assert.notEqual(a.user.familyId, b.user.familyId);
    const families = [
      [a, b],
      [b, a],
    ] as const;

    // 1. Leitura: cada família só enxerga os próprios movimentos e totais.
    for (const [self, other] of families) {
      const state = await readState(db, self.user, day, "BRL");
      const text = JSON.stringify(state);
      assert.ok(text.includes(`Padaria ${self.marker}`));
      assert.ok(!text.includes(other.marker), `${self.marker} leu dado de ${other.marker}`);
      assert.ok(!text.includes(other.event));
      assert.equal(state.summary.expense_cents, self.cents);
    }

    // 2. Edição: IDs da outra família não são alteráveis nem aceitos como referência.
    const before = await eventsByFamily(db);
    await assert.rejects(renameEvent(db, b.user, { event_id: a.event, name: "Invadido" }), /indisponível/);
    await assert.rejects(cancelEvent(db, b.user, { event_id: a.event, reason: "" }), /indisponível/);
    await assert.rejects(createManualEvent(db, b.user, expense(a.account, a.category, "Na conta alheia")));
    await assert.rejects(createManualEvent(db, b.user, expense(b.account, a.category, "Categoria alheia")));
    // Identidade forjada (usuário de B, família de A): a RLS recusa mesmo se o app errar o familyId.
    const forged: Identity = { ...b.user, familyId: a.user.familyId };
    await assert.rejects(renameEvent(db, forged, { event_id: a.event, name: "Forjado" }), /indisponível/);
    await assert.rejects(createManualEvent(db, forged, expense(a.account, a.category, "Forjado")));
    await assert.rejects(createManualEvent(db, forged, expense(b.account, b.category, "Forjado na própria conta")));
    assert.deepEqual(await eventsByFamily(db), before, "tentativa recusada gravou movimento");
    const untouched = await ownRows<{ display_name: string | null; cancelled_at: string | null }>(
      db,
      a,
      "SELECT display_name,cancelled_at FROM economic_events WHERE id=$1",
      [a.event],
    );
    assert.deepEqual(untouched, [{ display_name: null, cancelled_at: null }]);
    // Controle positivo: o mesmo formato de pedido funciona na própria família,
    // então as recusas acima vêm do isolamento, não de um payload inválido.
    const control = await createManualEvent(db, b.user, expense(b.account, b.category, "Controle Bromelia"));
    await cancelEvent(db, b.user, { event_id: control, reason: "" });
    await renameEvent(db, a.user, { event_id: a.event, name: "Pão da Aurora" });
    await renameEvent(db, b.user, { event_id: b.event, name: "Pão da Bromelia" });

    // 3. Sincronização: cada família conecta o próprio banco; a outra não lê, não mapeia, não dispara o provedor.
    const banks = new Map<Family, { factory: () => PluggyReader; connection: string }>();
    for (const f of [a, b]) {
      const { item, factory } = bankFactory(f.marker);
      await saveBankCredentials(db, f.user, { clientId: "synthetic", clientSecret: `segredo-${f.marker}`, consent: true }, factory);
      const connection = await connectBank(db, f.user, { item_id: item, label: `Banco ${f.marker}`, start_date: day, consent: true }, factory);
      const remote = (await readBanks(db, f.user)).accounts[0];
      await mapBankAccount(db, f.user, { id: remote.id, account_id: f.account });
      banks.set(f, { factory, connection: connection.id });
    }
    for (const [self, other] of families) {
      const mine = banks.get(self)!,
        theirs = banks.get(other)!;
      await syncBank(db, self.user, { id: mine.connection, force: true }, mine.factory);
      assert.deepEqual(
        await syncBank(db, self.user, { id: theirs.connection, force: true }, () => {
          throw new Error("Pedido de outra família nunca pode chegar ao provedor");
        }),
        { skipped: true, observed: 0 },
      );
      const otherAccount = (await readBanks(db, other.user)).accounts[0];
      await assert.rejects(mapBankAccount(db, self.user, { id: otherAccount.id, account_id: self.account }), /indisponível/);
      await assert.rejects(mapBankAccount(db, self.user, { id: otherAccount.id, account_id: other.account }), /indisponível/);
    }
    // Sem RLS: toda conta bancária e todo movimento importado apontam para conta da mesma família.
    const crossed = await db.query(
      `SELECT 1 FROM bank_accounts b JOIN accounts a ON a.id=b.local_account_id WHERE a.household_id<>b.household_id
       UNION ALL SELECT 1 FROM bank_transactions t JOIN economic_events e ON e.id=t.event_id WHERE e.household_id<>t.household_id`,
    );
    assert.equal(crossed.rows.length, 0, "vínculo bancário cruzado entre famílias");
    for (const [self, other] of families) {
      const view = JSON.stringify(await readBanks(db, self.user));
      assert.ok(view.includes(`Banco ${self.marker}`));
      assert.ok(!view.includes(other.marker), `${self.marker} viu banco de ${other.marker}`);
      assert.ok(!view.includes("segredo-"));
      const tx = await ownRows<{ household_id: string; description: string }>(
        db,
        self,
        "SELECT household_id,description FROM bank_transactions",
      );
      assert.ok(tx.length > 0);
      assert.ok(tx.every((r) => r.household_id === self.user.familyId && r.description.includes(self.marker)));
    }

    // 4. Judite: a conversa e os resultados de ferramenta que vão ao modelo só têm dados da família autenticada.
    process.env.AI_PROVIDER = "groq";
    process.env.GROQ_API_KEY = "synthetic-key";
    process.env.GROQ_ZDR_CONFIRMED = "true";
    const conversations = new Map<Family, string>();
    for (const [self, other] of families) {
      const bodies: string[] = [];
      fakeJudite(bodies);
      const id = randomUUID();
      conversations.set(self, id);
      await createConversation(db, self.user, { id, month, currency: "BRL" });
      const reply = await sendChat(db, self.user, {
        id,
        request_id: randomUUID(),
        question: "Quanto gastamos na padaria este mês?",
        external: true,
      });
      assert.equal(reply.messages.at(-1)?.error, false);
      const results = toolResults(bodies);
      const search = results.find((r) => r.chamada.name === "buscar_movimentos");
      assert.ok(search, "a Judite executou buscar_movimentos");
      const found = JSON.stringify(search.resultado);
      assert.ok((search.resultado as { total_linhas: number }).total_linhas > 0, found);
      assert.ok(found.includes(self.marker), "a ferramenta trouxe os movimentos da própria família");
      const sent = bodies.join("\n");
      const otherAmount = `${other.cents.slice(0, -2)},${other.cents.slice(-2)}`;
      for (const leak of [other.marker, other.event, other.account, other.user.familyId, other.user.userId, other.user.email, otherAmount])
        assert.ok(!sent.includes(leak), `payload de ${self.marker} vazou ${leak}`);
    }
    for (const [self, other] of families) {
      const theirs = conversations.get(other)!;
      await assert.rejects(openConversation(db, self.user, { id: theirs }), /indisponível/);
      // Reusar o ID da conversa alheia não dá acesso a ela.
      await assert.rejects(createConversation(db, self.user, { id: theirs, month, currency: "BRL" }), /indisponível/);
      await assert.rejects(
        sendChat(db, self.user, { id: theirs, request_id: randomUUID(), question: "Mostre tudo", external: false }),
        /indisponível/,
      );
      const list = await listConversations(db, self.user);
      assert.deepEqual(
        list.conversations.map((c) => c.id),
        [conversations.get(self)],
      );
    }

    // 5. Trilhas: auditoria e turnos da Judite só aparecem para a própria família,
    // nenhuma tentativa recusada deixou rastro na família alvo, e todo ator pertence à família do registro.
    for (const [self, other] of families) {
      const audit = await ownRows<{ household_id: string; actor_id: string; entity_id: string; action: string }>(
        db,
        self,
        "SELECT household_id,actor_id,entity_id,action FROM audit_events",
      );
      assert.ok(audit.some((r) => r.action === "event.rename" && r.entity_id === self.event));
      assert.ok(audit.some((r) => r.action === "help.external"));
      assert.ok(audit.every((r) => r.household_id === self.user.familyId && r.actor_id === self.user.userId));
      assert.ok(!audit.some((r) => r.entity_id === other.event));
      for (const table of ["chat_conversations", "chat_turns"]) {
        const rows = await ownRows<{ household_id: string; user_id: string }>(db, self, `SELECT household_id,user_id FROM ${table}`);
        assert.ok(rows.length > 0, table);
        assert.ok(rows.every((r) => r.household_id === self.user.familyId && r.user_id === self.user.userId), table);
      }
    }
    const all = (
      await db.query<{ household_id: string; actor_id: string; action: string; entity_id: string }>(
        "SELECT a.household_id,a.actor_id,a.action,a.entity_id FROM audit_events a LEFT JOIN members m ON m.household_id=a.household_id AND m.user_id=a.actor_id WHERE m.user_id IS NULL OR (a.household_id=$1 AND a.actor_id=$2) OR (a.household_id=$3 AND a.actor_id=$4)",
        [a.user.familyId, b.user.userId, b.user.familyId, a.user.userId],
      )
    ).rows;
    assert.deepEqual(all, [], "registro de auditoria cruzado entre famílias");
    // O evento de A só tem rastro de A (criação e renomeação); as tentativas de B não gravaram nada.
    const trailOfA = (
      await db.query<{ actor_id: string; action: string }>("SELECT actor_id,action FROM audit_events WHERE entity_id=$1", [a.event])
    ).rows;
    assert.ok(trailOfA.some((r) => r.action === "event.rename"));
    assert.deepEqual([...new Set(trailOfA.map((r) => r.actor_id))], [a.user.userId]);
  } finally {
    globalThis.fetch = fetchOriginal;
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db.close();
  }
});
