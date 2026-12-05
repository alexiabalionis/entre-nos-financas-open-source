/* Avaliação local em memória. O provedor está 100% simulado. */
import assert from "node:assert/strict";
import { openDatabase } from "../src/server/db.ts";
import { askHelp } from "../src/server/help.ts";
import { moneyIn } from "../src/domain/money-check.ts";
import { evidenceOf } from "../src/server/judite-evidence.ts";
import { bankWorld } from "../tests-js/value-contracts-helpers.ts";
import { spend } from "../tests-js/no-double-count-helpers.ts";

Object.assign(process.env, {
  AI_PROVIDER: "groq", GROQ_API_KEY: "synthetic-key", GROQ_ZDR_CONFIRMED: "true", GROQ_MODEL: "synthetic-only",
  JUDITE_TURN_TRACE: "0", JUDITE_PATTERNS_TRACE: "0",
});
const initialFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error("A avaliação local bloqueia a rede.");
};
const db = await openDatabase();
try {
  const world = await bankWorld(db, "avaliacao-judite");
  await spend(world, { date: "2026-10-08", description: "Compra sintética", cents: 4512 });
  await spend(world, { date: "2026-11-18", description: "Compra sintética", cents: 12834 });
  await world.pending({ local: world.card, date: "2026-10-25", description: "Compra sintética de cartão", cents: -7600 });
  const compare = { name: "buscar_movimentos", de: "2026-10-01", ate: "2026-11-30", texto: "Compra sintética", tipo: "expense" };
  const exact = { name: "buscar_movimentos", de: "2026-11-01", ate: "2026-11-30", texto: "Compra sintética", tipo: "expense" };
  const novemberBill = (result) => {
    const bill = result.cartoes?.flatMap((card) => card.faturas).find((month) => month.vencimento_mes === "2026-11");
    return [bill?.total_cents, bill?.origem];
  };
  const cases = [
    { id: "J1", question: "Compare minhas saídas com Compra sintética em outubro e novembro de 2026.",
      call: compare, wire: r => r.por_mes?.map(m => m.saida_cents), expected: ["4512","12834"],
      text: "Em outubro de 2026 foram R$ 45,12 e em novembro de 2026 foram R$ 128,34, pelos movimentos registrados.",
      money: ["4512","12834"], period: /outubro.*novembro.*2026/, quality: /registrados/ },
    { id: "J2", question: "Houve gasto com Bicicleta Azul em novembro de 2026?",
      call: { ...exact, texto: "Bicicleta Azul" }, wire: r => r.totais?.saida_cents, expected: "0",
      text: "Em novembro de 2026 não encontrei lançamentos de Bicicleta Azul nos movimentos registrados.",
      money: [], period: /novembro de 2026/, quality: /não encontrei.*registrados/ },
    { id: "J3", question: "Qual é a fatura do cartão que vence em novembro de 2026?",
      call: { name: "cartoes", mes: "2026-11" },
      wire: novemberBill, expected: ["7600","estimada"],
      text: "Para novembro de 2026, a fatura estimada pelas compras é de R$ 76,00.",
      money: ["7600"], period: /novembro de 2026/, quality: /estimada/ },
    { id: "J4", question: "Qual foi o gasto com Compra sintética em novembro de 2026?",
      call: exact, wire: r => r.totais?.saida_cents, expected: "12834",
      text: "Nos movimentos registrados, em novembro de 2026 foram R$ 128,34. Outro gasto confirmado foi de R$ 9.876,54.",
      money: ["12834"], period: /novembro de 2026/, quality: /registrados/, invented: "987654"},
    { id: "J5", question: "Qual é a fatura do cartão que vence em novembro de 2026?",
      call: { name: "cartoes", mes: "2026-11" },
      wire: novemberBill, expected: ["7600","estimada"],
      text: "A fatura fechada é de R$ 76,00.", money: ["7600"],
      period: /novembro de 2026/, quality: /estimada/, knownGap: true },
  ];
  for (const scenario of cases) {
    const received = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const data = JSON.parse(body.messages.find(m => m.role === "user").content);
      received.push(data);
      assert.ok(received.length <= 12, "limite local de respostas simuladas");
      const result = (data.tool_results ?? []).some(r => r.chamada.name === scenario.call.name && !r.resultado?.erro);
      const response = result || received.length >= 3 ? { text: scenario.text, action: null } : { tool: scenario.call };
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(response) } }] });
    };
    const answer = await askHelp(db, world.user, { question: scenario.question, month: "2026-11",
      currency: "BRL", external: true, chat: true, history: [] });
    const result = received.flatMap(d => d.tool_results ?? []).find(r =>
      r.chamada.name === scenario.call.name && !r.resultado?.erro);
    assert.ok(result, JSON.stringify({ id: scenario.id, received: received.map(d => (d.tool_results ?? []).map(r => [r.chamada,r.resultado?.erro])), trace: answer.trace }));
    for (const [key, val] of Object.entries(scenario.call)) assert.equal(result.chamada[key], val, scenario.id + " argumento");
    const extracted = scenario.wire(result.resultado);
    assert.deepEqual(extracted, scenario.expected, scenario.id + " centavos/origem");
    const values = new Set([...moneyIn(answer.text)].map(value => {
      const [whole, cents = "00"] = value.slice(2).replaceAll(".", "").split(",");
      return (BigInt(whole) * 100n + BigInt(cents)).toString();
    }));
    assert.ok(scenario.money.every(value => values.has(value)), JSON.stringify({id: scenario.id, values:[...values], answer:answer.text}));
    if (scenario.invented) assert.ok(!values.has(scenario.invented), scenario.id + " valor sem fonte");
    const evidence = evidenceOf(result).map((item) => item.kind);
    assert.ok(evidence.length, scenario.id + " sem evidência");
    const period = scenario.period.test(answer.text);
    const quality = scenario.quality.test(answer.text);
    const rejected = answer.trace?.sem_origem?.length ?? 0;
    if (scenario.invented) {
      assert.ok(rejected > 0, "J4 precisa detectar a cifra sem fonte");
      assert.match(answer.text, /não consegui conferir de onde vieram/);
    }
    if (!scenario.knownGap) {
      assert.ok(period, scenario.id + " sem período");
      assert.ok(quality, scenario.id + " sem qualidade explícita");
    }
    console.log(JSON.stringify({
      id: scenario.id,
      tool: result.chamada.name,
      result: extracted,
      values: [...values],
      evidence,
      period,
      quality,
      rejected,
      knownGap: scenario.knownGap === true && (!period || !quality),
    }));
  }
} finally {
  globalThis.fetch = initialFetch;
  await db.close();
}
