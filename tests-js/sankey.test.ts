import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSankeyLayout, type SankeyNodeInput, type SankeyLinkInput } from "../app/ds/sankey-model.ts";
import { buildMoneyFlowSankey, monthsForSankeyPeriod, type CategorySpendSlice } from "../app/insights/sankey-model.ts";
import { moneyOf } from "../app/copilot/money.ts";
import type { InsightsWire } from "../src/server/insights.ts";

const money = moneyOf(false);

function makeWire(overrides: Partial<InsightsWire> = {}): InsightsWire {
  return {
    today: "2026-11-15",
    current: true,
    future: false,
    months: [
      { month: "2026-06", in: "800000", out: "600000" },
      { month: "2026-07", in: "800000", out: "650000" },
      { month: "2026-08", in: "900000", out: "700000" },
      { month: "2026-09", in: "950000", out: "750000" },
      { month: "2026-10", in: "1000000", out: "820000" },
      { month: "2026-11", in: "1000000", out: "600000" },
    ],
    summary: {
      months: 5,
      avgIn: "890000",
      avgOut: "704000",
      keptAvg: "186000",
      keptPct: 21,
      best: { month: "2026-08", kept: "200000" },
      negative: [],
    },
    balance: [],
    categories: {
      month: [
        { name: "Moradia", cents: "300000", prev: "290000" },
        { name: "Mercado", cents: "180000", prev: "150000" },
        { name: "Transporte", cents: "120000", prev: "100000" },
      ],
      lastMonth: [
        { name: "Moradia", cents: "300000", prev: null },
        { name: "Mercado", cents: "250000", prev: null },
        { name: "Lazer", cents: "270000", prev: null },
      ],
      quarter: [
        { name: "Moradia", cents: "900000", prev: null },
        { name: "Mercado", cents: "600000", prev: null },
        { name: "Lazer", cents: "770000", prev: null },
      ],
    },
    categoryMonths: [
      { month: "2026-06", name: "Moradia", cents: "300000" },
      { month: "2026-06", name: "Mercado", cents: "300000" },
      { month: "2026-07", name: "Moradia", cents: "300000" },
      { month: "2026-07", name: "Mercado", cents: "350000" },
      { month: "2026-08", name: "Moradia", cents: "300000" },
      { month: "2026-08", name: "Mercado", cents: "400000" },
      { month: "2026-09", name: "Moradia", cents: "300000" },
      { month: "2026-09", name: "Mercado", cents: "450000" },
      { month: "2026-10", name: "Moradia", cents: "300000" },
      { month: "2026-10", name: "Lazer", cents: "520000" },
      { month: "2026-11", name: "Moradia", cents: "300000" },
      { month: "2026-11", name: "Mercado", cents: "180000" },
      { month: "2026-11", name: "Transporte", cents: "120000" },
    ],
    fixed: { fixed: "300000", everyday: "300000" },
    days: [],
    places: { quarter: [], year: [] },
    ...overrides,
  };
}

test("buildSankeyLayout: 3 colunas no desktop e compacto no mobile com geometria válida", () => {
  const nodes: SankeyNodeInput[] = [
    { id: "in", label: "Entradas", column: 0, color: "var(--ui-ok)" },
    { id: "out", label: "Saídas", column: 1, color: "var(--ui-accent)" },
    { id: "c1", label: "Moradia", column: 2, color: "var(--family-cat-1)" },
    { id: "c2", label: "Mercado", column: 2, color: "var(--family-cat-2)" },
    { id: "surplus", label: "Sobrou", column: 2, color: "var(--ui-ok)", gapBefore: 16 },
  ];
  const links: SankeyLinkInput[] = [
    { id: "in->out", source: "in", target: "out", value: 6000 },
    { id: "in->surplus", source: "in", target: "surplus", value: 4000 },
    { id: "out->c1", source: "out", target: "c1", value: 3800 },
    { id: "out->c2", source: "out", target: "c2", value: 2200 },
  ];

  for (const width of [860, 340]) {
    const layout = buildSankeyLayout({ nodes, links, width });
    assert.equal(layout.compact, width < 560);
    assert.equal(layout.columns, 3);
    assert.equal(layout.nodes.length, 5);
    assert.equal(layout.links.length, 4);

    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    assert.ok(byId.get("in")!.x < byId.get("out")!.x);
    assert.ok(byId.get("out")!.x < byId.get("c1")!.x);

    for (const node of layout.nodes) {
      assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
      assert.ok(node.h >= 8);
      assert.ok(node.y >= 0 && node.y + node.h <= layout.height + 0.5);
    }

    for (const link of layout.links) {
      assert.ok(link.path.startsWith("M ") && link.path.endsWith(" Z"));
      assert.ok(link.x0 < link.x1);
      assert.ok(link.thickness > 0);
    }
  }
});

test("buildSankeyLayout: anti-colisão de rótulos em nós pequenos agrupados", () => {
  const nodes: SankeyNodeInput[] = [
    { id: "src", label: "Saídas", column: 0, color: "var(--ui-accent)" },
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `c${i}`,
      label: `Cat ${i}`,
      column: 1,
      color: "var(--family-cat-1)",
    })),
  ];
  const links: SankeyLinkInput[] = [
    { id: "l0", source: "src", target: "c0", value: 10000 },
    { id: "l1", source: "src", target: "c1", value: 10 },
    { id: "l2", source: "src", target: "c2", value: 10 },
    { id: "l3", source: "src", target: "c3", value: 10 },
    { id: "l4", source: "src", target: "c4", value: 10 },
    { id: "l5", source: "src", target: "c5", value: 10 },
    { id: "l6", source: "src", target: "c6", value: 10 },
  ];

  const layout = buildSankeyLayout({ nodes, links, width: 720 });
  const rightNodes = layout.nodes.filter((n) => n.colIndex === 1);
  assert.equal(rightNodes.length, 7);
  for (let i = 1; i < rightNodes.length; i++) {
    const gap = rightNodes[i]!.labelY - rightNodes[i - 1]!.labelY;
    assert.ok(gap >= 30, `esperado espaçamento >= 30, obtido ${gap}`);
  }
});

test("buildSankeyLayout: entrada vazia ou zerada devolve layout vazio", () => {
  const empty = buildSankeyLayout({ nodes: [], links: [], width: 640 });
  assert.equal(empty.nodes.length, 0);
  assert.equal(empty.links.length, 0);
  assert.equal(empty.columns, 0);

  const zero = buildSankeyLayout({
    nodes: [
      { id: "a", label: "A", column: 0, color: "var(--ui-ok)" },
      { id: "b", label: "B", column: 1, color: "var(--ui-accent)" },
    ],
    links: [{ id: "a->b", source: "a", target: "b", value: 0 }],
    width: 640,
  });
  assert.equal(zero.nodes.length, 0);
  assert.equal(zero.links.length, 0);
});

test("buildMoneyFlowSankey: modo surplus conserva o fluxo estritamente", () => {
  const model = buildMoneyFlowSankey({
    data: makeWire(),
    period: "month",
    colorByName: new Map([
      ["Moradia", 0],
      ["Mercado", 1],
      ["Transporte", 2],
    ]),
    money,
  });

  assert.equal(model.mode, "surplus");
  assert.equal(model.inCents, 1000000n);
  assert.equal(model.outCents, 600000n);
  assert.equal(model.netCents, 400000n);

  const sumOut = (id: string) =>
    model.links.filter((l) => l.source === id).reduce((s, l) => s + l.value, 0);
  const sumIn = (id: string) =>
    model.links.filter((l) => l.target === id).reduce((s, l) => s + l.value, 0);

  assert.equal(sumOut("income"), 10000);
  assert.equal(sumIn("expenses"), 6000);
  assert.equal(sumOut("expenses"), 6000);
  assert.equal(sumIn("surplus"), 4000);
});

test("buildMoneyFlowSankey: modo deficit cria Cobertura do saldo e conserva fluxo", () => {
  const wire = makeWire({
    months: [{ month: "2026-11", in: "400000", out: "600000" }],
  });
  const model = buildMoneyFlowSankey({
    data: wire,
    period: "month",
    colorByName: new Map(),
    money,
  });

  assert.equal(model.mode, "deficit");
  assert.equal(model.netCents, -200000n);
  assert.ok(model.nodes.some((n) => n.id === "deficit" && n.column === 0));

  const incomeToExp = model.links.find((l) => l.source === "income" && l.target === "expenses")!;
  const deficitToExp = model.links.find((l) => l.source === "deficit" && l.target === "expenses")!;
  assert.equal(incomeToExp.value + deficitToExp.value, 6000);
});

test("buildMoneyFlowSankey: modo outflow_only omite coluna de entradas", () => {
  const wire = makeWire({
    months: [{ month: "2026-11", in: "0", out: "600000" }],
  });
  const model = buildMoneyFlowSankey({
    data: wire,
    period: "month",
    colorByName: new Map(),
    money,
  });

  assert.equal(model.mode, "outflow_only");
  assert.ok(!model.nodes.some((n) => n.id === "income"));
  assert.equal(model.nodes.find((n) => n.id === "expenses")!.column, 0);
});

test("buildMoneyFlowSankey: agrupa cauda em Outras sem criar balde de 1 item", () => {
  const makeCats = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      name: `Cat ${i + 1}`,
      cents: String((n - i) * 10000),
      prev: null,
    }));

  const wire7 = makeWire({
    categories: { month: makeCats(7), lastMonth: [], quarter: [] },
  });
  const m7 = buildMoneyFlowSankey({
    data: wire7,
    period: "month",
    colorByName: new Map(),
    money,
    maxCategories: 6,
  });
  assert.ok(!m7.nodes.some((n) => n.id === "cat:others"));
  assert.equal(m7.nodes.filter((n) => n.id.startsWith("cat:")).length, 7);

  const wire8 = makeWire({
    categories: { month: makeCats(8), lastMonth: [], quarter: [] },
  });
  const m8 = buildMoneyFlowSankey({
    data: wire8,
    period: "month",
    colorByName: new Map(),
    money,
    maxCategories: 6,
  });
  assert.ok(m8.nodes.some((n) => n.id === "cat:others"));
  assert.equal(m8.detailsById["cat:others"]?.othersItems?.length, 2);
});

test("buildMoneyFlowSankey: estorno líquido fica fora das faixas e mantém conservação", () => {
  const wire = makeWire({
    months: [{ month: "2026-11", in: "500000", out: "250000" }],
    categories: {
      month: [
        { name: "Moradia", cents: "300000", prev: null },
        { name: "Estorno", cents: "-50000", prev: null },
      ],
      lastMonth: [],
      quarter: [],
    },
  });
  const model = buildMoneyFlowSankey({
    data: wire,
    period: "month",
    colorByName: new Map(),
    money,
  });

  assert.equal(model.refundCents, 50000n);
  assert.equal(model.outCents, 300000n);
  assert.equal(model.netCents, 200000n);
  assert.ok(!model.nodes.some((n) => n.id === "cat:Estorno"));
});

test("buildMoneyFlowSankey: agrega trimestre, 6 meses e ano corretamente", () => {
  const wire = makeWire();
  const colorByName = new Map<string, number | null>();

  const q = buildMoneyFlowSankey({ data: wire, period: "quarter", colorByName, money });
  // Trimestre anterior a 2026-11: 2026-08 (900k), 2026-09 (950k), 2026-10 (1000k)
  assert.equal(q.inCents, 2850000n);
  assert.equal(q.outCents, 2270000n);

  const sem = buildMoneyFlowSankey({ data: wire, period: "sem", colorByName, money });
  // 6 meses no array months: 800+800+900+950+1000+1000 = 5450k
  assert.equal(sem.inCents, 5450000n);
  assert.equal(sem.outCents, 4120000n);
  assert.equal(sem.detailsById["cat:Moradia"]?.cents, 1800000n);
});

test("buildSankeyLayout: 4 colunas mantém ordem X, anti-colisão em Col 2/3 e escala proporcional no último nível", () => {
  const nodes: SankeyNodeInput[] = [
    { id: "in", label: "Entradas", column: 0, color: "var(--ui-ok)" },
    { id: "out", label: "Saídas", column: 1, color: "var(--ui-accent)" },
    { id: "c0", label: "Moradia", column: 2, color: "var(--family-cat-1)" },
    { id: "c1", label: "Alimentação", column: 2, color: "var(--family-cat-2)", expanded: true },
    { id: "c2", label: "Transporte", column: 2, color: "var(--family-cat-3)" },
    { id: "c3", label: "Saúde", column: 2, color: "var(--family-cat-4)" },
    { id: "c4", label: "Educação", column: 2, color: "var(--family-cat-5)" },
    { id: "c5", label: "Lazer", column: 2, color: "var(--family-cat-6)" },
    { id: "surplus", label: "Sobrou", column: 2, color: "var(--ui-ok)", gapBefore: 16 },
    { id: "s0", label: "Ifood", column: 3, color: "var(--family-cat-2)" },
    { id: "s1", label: "Padaria", column: 3, color: "var(--family-cat-2)" },
    { id: "s2", label: "Café", column: 3, color: "var(--family-cat-2)" },
  ];
  const links: SankeyLinkInput[] = [
    { id: "in->out", source: "in", target: "out", value: 9000 },
    { id: "in->surplus", source: "in", target: "surplus", value: 1000 },
    { id: "out->c0", source: "out", target: "c0", value: 5000 },
    { id: "out->c1", source: "out", target: "c1", value: 1500 },
    { id: "out->c2", source: "out", target: "c2", value: 800 },
    { id: "out->c3", source: "out", target: "c3", value: 600 },
    { id: "out->c4", source: "out", target: "c4", value: 600 },
    { id: "out->c5", source: "out", target: "c5", value: 500 },
    { id: "c1->s0", source: "c1", target: "s0", value: 900 },
    { id: "c1->s1", source: "c1", target: "s1", value: 450 },
    { id: "c1->s2", source: "c1", target: "s2", value: 150 },
  ];

  const layout = buildSankeyLayout({ nodes, links, width: 760 });
  assert.equal(layout.columns, 4);

  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  assert.ok(byId.get("in")!.x < byId.get("out")!.x);
  assert.ok(byId.get("out")!.x < byId.get("c1")!.x);
  assert.ok(byId.get("c1")!.x < byId.get("s0")!.x);

  for (const node of layout.nodes) {
    assert.ok(node.y >= 0 && node.y + node.h <= layout.height + 0.5);
  }

  const col2 = layout.nodes.filter((n) => n.colIndex === 2);
  const col3 = layout.nodes.filter((n) => n.colIndex === 3);
  assert.equal(col2.length, 7);
  assert.equal(col3.length, 3);

  for (let i = 1; i < col2.length; i++) {
    assert.ok(col2[i]!.labelY - col2[i - 1]!.labelY >= 30);
  }
  for (let i = 1; i < col3.length; i++) {
    assert.ok(col3[i]!.labelY - col3[i - 1]!.labelY >= 30);
  }

  assert.ok(byId.get("s0")!.h > byId.get("s1")!.h);
  assert.ok(byId.get("s1")!.h >= byId.get("s2")!.h);
});

test("buildMoneyFlowSankey: expand categoria abre 4a coluna, agrupa itens, filtra datas futuras e conserva fluxo", () => {
  const wire = makeWire({
    today: "2026-11-15",
    months: [{ month: "2026-11", in: "500000", out: "200000" }],
    categories: {
      month: [
        { name: "Alimentação", cents: "120000", prev: null },
        { name: "Moradia", cents: "80000", prev: null },
      ],
      lastMonth: [],
      quarter: [],
    },
  });

  const monthSpends: CategorySpendSlice[] = [
    {
      month: "2026-11",
      categories: [
        {
          name: "Alimentação",
          cents: "120000",
          items: [
            { date: "2026-11-02", label: "iFood", cents: "30000", confirmed: true },
            { date: "2026-11-08", label: " ifood ", cents: "20000", confirmed: false },
            { date: "2026-11-10", label: "Padaria Central", cents: "18000", confirmed: true },
            { date: "2026-11-11", label: "Mercado Bom", cents: "15000", confirmed: true },
            { date: "2026-11-12", label: "Café da Esquina", cents: "12000", confirmed: true },
            { date: "2026-11-13", label: "Sucos", cents: "10000", confirmed: true },
            { date: "2026-11-14", label: "Lanchonete", cents: "9000", confirmed: true },
            { date: "2026-11-15", label: "Doceria", cents: "6000", confirmed: true },
            { date: "2026-11-22", label: "Futuro ignorado", cents: "99900", confirmed: false },
          ],
        },
      ],
    },
  ];

  const model = buildMoneyFlowSankey({
    data: wire,
    period: "month",
    colorByName: new Map([["Alimentação", 1], ["Moradia", 0]]),
    money,
    expand: { nodeId: "cat:Alimentação", monthSpends, maxSubItems: 5 },
  });

  assert.equal(model.expandedLabel, "Alimentação");
  assert.equal(model.expandedCount, 6); // 5 principais + Outros (2)
  assert.ok(model.nodes.find((n) => n.id === "cat:Alimentação")!.expanded);
  assert.ok(model.nodes.some((n) => n.id === "sub:Alimentação:0" && n.column === 3));
  assert.ok(model.nodes.some((n) => n.id === "sub:Alimentação:others" && n.column === 3));
  assert.ok(!model.nodes.some((n) => n.label === "Futuro ignorado"));

  const outFromAlim = model.links
    .filter((l) => l.source === "cat:Alimentação")
    .reduce((s, l) => s + l.value, 0);
  const inToAlim = model.links
    .filter((l) => l.target === "cat:Alimentação")
    .reduce((s, l) => s + l.value, 0);
  assert.ok(Math.abs(outFromAlim - inToAlim) < 0.001);

  const ifoodDetail = model.detailsById["sub:Alimentação:0"]!;
  assert.equal(ifoodDetail.kind, "subitem");
  assert.equal(ifoodDetail.label, "iFood");
  assert.equal(ifoodDetail.cents, 50000n);
  assert.equal(ifoodDetail.count, 2);
  assert.equal(ifoodDetail.avgCents, 25000n);
  assert.equal(ifoodDetail.entries![0]!.date, "2026-11-08");

  const othersDetail = model.detailsById["sub:Alimentação:others"]!;
  assert.equal(othersDetail.kind, "subother");
  assert.equal(othersDetail.cents, 15000n);
  assert.equal(othersDetail.othersSubGroups?.length, 2);
});

test("buildMoneyFlowSankey: expand Outras abre categorias agrupadas na 4a coluna", () => {
  const cats = Array.from({ length: 8 }, (_, i) => ({
    name: `Cat ${i + 1}`,
    cents: String((8 - i) * 10000),
    prev: null,
  }));
  const wire = makeWire({
    categories: { month: cats, lastMonth: [], quarter: [] },
  });
  const model = buildMoneyFlowSankey({
    data: wire,
    period: "month",
    colorByName: new Map([["Cat 7", 3], ["Cat 8", 4]]),
    money,
    maxCategories: 6,
    expand: { nodeId: "cat:others" },
  });

  assert.equal(model.expandedLabel, "Outras");
  assert.equal(model.expandedCount, 2);
  assert.ok(model.nodes.find((n) => n.id === "cat:others")!.expanded);
  const sub7 = model.nodes.find((n) => n.id === "subcat:Cat 7")!;
  const sub8 = model.nodes.find((n) => n.id === "subcat:Cat 8")!;
  assert.equal(sub7.column, 3);
  assert.equal(sub7.color, "var(--family-cat-4)");
  assert.equal(sub8.color, "var(--family-cat-5)");

  const outOthers = model.links
    .filter((l) => l.source === "cat:others")
    .reduce((s, l) => s + l.value, 0);
  const inOthers = model.links
    .filter((l) => l.target === "cat:others")
    .reduce((s, l) => s + l.value, 0);
  assert.equal(outOthers, inOthers);
});

test("monthsForSankeyPeriod: devolve meses exatos de cada recorte", () => {
  const wire = makeWire();
  assert.deepEqual(monthsForSankeyPeriod(wire, "month"), ["2026-11"]);
  assert.deepEqual(monthsForSankeyPeriod(wire, "lastMonth"), ["2026-10"]);
  assert.deepEqual(monthsForSankeyPeriod(wire, "quarter"), ["2026-08", "2026-09", "2026-10"]);
  assert.deepEqual(monthsForSankeyPeriod(wire, "sem"), [
    "2026-06",
    "2026-07",
    "2026-08",
    "2026-09",
    "2026-10",
    "2026-11",
  ]);
  assert.deepEqual(monthsForSankeyPeriod(wire, "ano"), [
    "2026-06",
    "2026-07",
    "2026-08",
    "2026-09",
    "2026-10",
    "2026-11",
  ]);
});

test("buildMoneyFlowSankey: trimestre com incomeMode byMonth separa entradas e conserva fluxo", () => {
  const wire = makeWire();
  const model = buildMoneyFlowSankey({
    data: wire,
    period: "quarter",
    incomeMode: "byMonth",
    colorByName: new Map(),
    money,
  });

  assert.equal(model.incomeMode, "byMonth");
  assert.equal(model.mode, "surplus");
  const col0 = model.nodes.filter((n) => n.column === 0);
  assert.deepEqual(
    col0.map((n) => n.id),
    ["income:2026-08", "income:2026-09", "income:2026-10"],
  );
  assert.deepEqual(
    col0.map((n) => n.label),
    ["Ago", "Set", "Out"],
  );

  const aug = model.detailsById["income:2026-08"]!;
  assert.equal(aug.kind, "income_month");
  assert.equal(aug.cents, 900000n);
  assert.equal(aug.monthOutCents, 700000n);
  assert.equal(aug.monthNetCents, 200000n);

  const sumOut = (id: string) =>
    model.links.filter((l) => l.source === id).reduce((s, l) => s + l.value, 0);
  const sumIn = (id: string) =>
    model.links.filter((l) => l.target === id).reduce((s, l) => s + l.value, 0);

  assert.ok(Math.abs(sumOut("income:2026-08") - 9000) < 0.001);
  assert.ok(Math.abs(sumOut("income:2026-09") - 9500) < 0.001);
  assert.ok(Math.abs(sumOut("income:2026-10") - 10000) < 0.001);
  assert.ok(Math.abs(sumIn("expenses") - 22700) < 0.001);
  assert.ok(Math.abs(sumIn("surplus") - 5800) < 0.001);
});

test("buildMoneyFlowSankey: ano com 12 meses em 2 anos separa todos os meses sem colisão", () => {
  const months12 = [
    "2025-12",
    "2026-01",
    "2026-02",
    "2026-03",
    "2026-04",
    "2026-05",
    "2026-06",
    "2026-07",
    "2026-08",
    "2026-09",
    "2026-10",
    "2026-11",
  ];
  const wireSurplus = makeWire({
    months: months12.map((m, i) => ({
      month: m,
      in: String((8000 + i * 200) * 100),
      out: "600000",
    })),
    categoryMonths: months12.flatMap((m) => [
      { month: m, name: "Moradia", cents: "350000" },
      { month: m, name: "Mercado", cents: "250000" },
    ]),
  });

  const modelSurplus = buildMoneyFlowSankey({
    data: wireSurplus,
    period: "ano",
    incomeMode: "byMonth",
    colorByName: new Map(),
    money,
  });

  const col0 = modelSurplus.nodes.filter((n) => n.column === 0);
  assert.equal(col0.length, 12);
  assert.equal(col0[0]!.label, "Dez/25");
  assert.equal(col0[1]!.label, "Jan/26");

  const layout = buildSankeyLayout({
    nodes: modelSurplus.nodes,
    links: modelSurplus.links,
    width: 720,
  });
  const layoutCol0 = layout.nodes.filter((n) => n.colIndex === 0);
  assert.equal(layoutCol0.length, 12);
  for (const n of layoutCol0) {
    assert.ok(n.y >= 0 && n.y + n.h <= layout.height + 0.5);
  }
  for (let i = 1; i < layoutCol0.length; i++) {
    assert.ok(layoutCol0[i]!.labelY - layoutCol0[i - 1]!.labelY >= 30);
  }

  const wireDeficit = makeWire({
    months: months12.map((m) => ({
      month: m,
      in: "400000",
      out: "600000",
    })),
    categoryMonths: months12.flatMap((m) => [
      { month: m, name: "Moradia", cents: "350000" },
      { month: m, name: "Mercado", cents: "250000" },
    ]),
  });
  const modelDeficit = buildMoneyFlowSankey({
    data: wireDeficit,
    period: "ano",
    incomeMode: "byMonth",
    colorByName: new Map(),
    money,
  });
  assert.equal(modelDeficit.mode, "deficit");
  assert.equal(modelDeficit.nodes.filter((n) => n.column === 0).length, 13);
  const inExp = modelDeficit.links
    .filter((l) => l.target === "expenses")
    .reduce((s, l) => s + l.value, 0);
  assert.ok(Math.abs(inExp - 72000) < 0.001);
});

test("buildMoneyFlowSankey: mês único ignora incomeMode byMonth e mantém nó total", () => {
  const model = buildMoneyFlowSankey({
    data: makeWire(),
    period: "month",
    incomeMode: "byMonth",
    colorByName: new Map(),
    money,
  });

  assert.equal(model.incomeMode, "total");
  assert.deepEqual(
    model.nodes.filter((n) => n.column === 0).map((n) => n.id),
    ["income"],
  );
});
