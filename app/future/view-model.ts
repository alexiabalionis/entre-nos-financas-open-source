import {
  contributionMonths,
  monthLong,
  monthShort,
  neededMonthly,
  type DiffItem,
  type FutureInput,
  type FutureResult,
  type CardPart,
  type FutureRow,
  type Line,
  type Milestone,
} from "../../src/domain/future-months.ts";
import { formatCents, formatReais, formatSignedReais, toReais, maskMoney } from "../lib/cents.ts";
import type { BarLayer, CalcLine, DiffRow, Lane, RailItem } from "../ds/types.ts";
import type { ReceiptItem } from "../ds/receipt-list.tsx";
import { cardLayerColor, categoryLayerColor, goalColor, outrasLayerColor } from "./colors.ts";

// Modelos de visualização do Futuro: toda a conta que os componentes precisam,
// pura e testada. Os componentes só chamam estas funções e desenham.

const sumBy = <T>(list: readonly T[], pick: (t: T) => bigint) => list.reduce((s, x) => s + pick(x), 0n);

/** Plano vigente de um objetivo no mês (o último plano com mês <= month; 0 se não há). */
function plannedAt(plans: readonly { month: string; planned: bigint }[], month: string): bigint {
  let best: { month: string; planned: bigint } | null = null;
  for (const p of plans) if (p.month <= month && (!best || p.month > best.month)) best = p;
  return best?.planned ?? 0n;
}

/** Trilhos dos objetivos ativos, na ordem de prioridade. */
export function goalLanes(input: FutureInput, result: FutureResult, months: number, hidden = false): Lane[] {
  const goals = input.goals
    .filter((g) => g.status === "active")
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  return goals.map((g, position) => {
    const at = result.reach[g.id] ?? null;
    const idx = at === null ? -1 : result.rows.findIndex((r) => r.month === at);
    const end = idx >= 0 && idx < months ? idx : null;
    const unplanned = result.rows.slice(0, months).every((r) => (r.goalIn[g.id] ?? 0n) === 0n);
    const endLabel =
      g.target === 0n
        ? "sem meta"
        : end === null
          ? unplanned
            ? "sem aporte planejado"
            : "não completa no horizonte"
          : `${formatCents(g.target, hidden)} em ${monthShort(result.rows[end].month)}`;
    return { key: g.id, label: g.name, color: goalColor(position), end, endLabel };
  });
}

/** Marcos agrupados por índice de mês (só os que caem dentro do horizonte). */
export function milestonesByMonth(
  _input: FutureInput,
  result: FutureResult,
  months: number,
): Map<number, Milestone[]> {
  const out = new Map<number, Milestone[]>();
  const rows = result.rows.slice(0, months);
  for (const m of result.milestones) {
    const i = rows.findIndex((r) => r.month === m.month);
    if (i < 0) continue;
    out.set(i, [...(out.get(i) ?? []), m]);
  }
  return out;
}

/** Itens da trilha de meses, com quantos marcos cada mês tem. */
export function railItems(input: FutureInput, result: FutureResult, months: number, hidden = false): RailItem[] {
  const marks = milestonesByMonth(input, result, months);
  return result.rows.slice(0, months).map((row, i) => {
    const list = marks.get(i) ?? [];
    return {
      key: row.month,
      label: monthShort(row.month),
      caption: row.free < 0n ? `faltam ${formatCents(-row.free, hidden)}` : `${formatCents(row.free, hidden)} de folga`,
      marks: list.length,
      tone: row.free < 0n || row.cash.low.cents < 0n ? "danger" : list.some((m) => m.kind === "goal-reached") ? "ok" : undefined,
    };
  });
}

/**
 * A conta do mês. O motor calcula free = (entrada − fixas − dia a dia) − fatura − imprevistos − aportes;
 * "dia a dia" não vem separado na linha, então sai de entrada − fixas − preCard (exato). A soma é
 * conferida em centavos; só depois os valores viram reais para exibir.
 */
export function monthCalc(
  input: FutureInput,
  result: FutureResult,
  index: number,
): { lines: CalcLine[]; total: { label: string; value: number } } {
  const row = result.rows[index];
  if (!row) throw new RangeError(`Mês ${index} fora da projeção.`);
  const income = sumBy(input.income.filter((a) => a.month === row.month), (a) => a.cents);
  const fixed = sumBy(input.fixed.filter((a) => a.month === row.month), (a) => a.cents);
  const everyday = income - fixed - row.preCard;
  const names = new Map(input.goals.map((g) => [g.id, g.name]));
  const goals = Object.entries(row.goalIn).filter(([, c]) => c > 0n);

  // Contas fixas mostra o mês inteiro e abre em já pagas / pendentes. A folga
  // só desconta as pendentes: o saldo de partida já desconta as pagas.
  const paid = sumBy((input.paidFixed ?? []).filter((a) => a.month === row.month), (a) => a.cents);
  const lines: CalcLine[] = [
    { key: "income", label: "Entrada", value: toReais(income), op: "+" },
    { key: "fixed", label: "Contas fixas", value: -toReais(fixed + paid), op: "−" },
  ];
  if (paid > 0n)
    lines.push(
      { key: "fixed-paid", label: "Já pagas", note: "Já saíram do saldo de hoje", value: toReais(paid), nested: true },
      { key: "fixed-open", label: "Pendentes", value: toReais(fixed), nested: true },
    );
  if (everyday > 0n)
    lines.push({ key: "everyday", label: "Dia a dia (média)", value: -toReais(everyday), op: "−", estimate: true });
  lines.push({ key: "card", label: "Fatura do cartão", value: -toReais(row.card), op: "−" });
  if (row.shocks > 0n) lines.push({ key: "shocks", label: "Imprevistos", value: -toReais(row.shocks), op: "−" });
  for (const [id, cents] of goals)
    lines.push({ key: `goal:${id}`, label: `Para ${names.get(id) ?? "objetivo"}`, value: -toReais(cents), op: "−" });

  const sum = income - fixed - everyday - row.card - row.shocks - goals.reduce((s, [, c]) => s + c, 0n);
  if (sum !== row.free)
    throw new Error(
      `A conta de ${row.month} não fecha: linhas somam ${sum} centavos e a folga é ${row.free} (diferença de ${row.free - sum}).`,
    );
  return { lines, total: { label: "Folga do mês", value: toReais(row.free) } };
}

const MAX_CATEGORY_LAYERS = 6;
const VAGUE_CATEGORIES = new Set(["Sem categoria", "Outras despesas"]);

/** Camadas e valores do gráfico da fatura, somando todos os cartões. */
export function cardBars(
  _input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): {
  columns: string[];
  columnLabels: string[];
  layers: BarLayer[];
  values: number[][];
  footnotes: (string | null)[];
  /** Texto de apoio por coluna/camada: rótulo e valor exato. */
  tooltips: (string | null)[][];
  /** Legenda: uma linha por categoria nomeada, mais uma só pra "Demais categorias" (que no gráfico vem partida em várias camadas, uma por categoria real, sem aparecer aqui uma a uma). */
  legend: BarLayer[];
} {
  const rows = result.rows.slice(0, months);
  // Parcelas e recorrentes agrupados pela categoria da compra (as maiores com
  // nome, o resto em "Demais categorias"). Categoria vaga ("Sem categoria",
  // "Outras despesas") não ganha camada própria: vai direto para "Demais".
  // A compra simulada fica numa camada só dela, por cima, e a estimativa e o
  // valor do banco seguem como estão.
  type Kind = "categoria" | "simulada" | "estimado" | "fatura";
  const categoryOfPart = (p: CardPart) => p.category ?? "Sem categoria";
  const simulated = (p: CardPart) => p.key.startsWith("sim:");
  const categoryTotals = new Map<string, bigint>();
  const categorized = (p: CardPart) =>
    (p.kind === "parcela" || p.kind === "recorrente" || (p.kind === "estimado" && p.category !== undefined)) && !simulated(p) && p.cents > 0n;
  for (const row of rows)
    for (const c of row.cardParts)
      for (const p of c.parts)
        if (categorized(p))
          categoryTotals.set(categoryOfPart(p), (categoryTotals.get(categoryOfPart(p)) ?? 0n) + p.cents);
  const byTotal = [...categoryTotals.entries()].filter(([name]) => !VAGUE_CATEGORIES.has(name)).sort((a, b) =>
    a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1,
  );
  const vague = [...categoryTotals.keys()].some((name) => VAGUE_CATEGORIES.has(name));
  const named = new Set(
    (byTotal.length + (vague ? 1 : 0) <= MAX_CATEGORY_LAYERS ? byTotal : byTotal.slice(0, MAX_CATEGORY_LAYERS - 1)).map(([k]) => k),
  );
  const layerKeys: string[] = [];
  const labels = new Map<string, string>();
  const kinds = new Map<string, Kind>();
  const note = (key: string, label: string, kind: Kind) => {
    if (!labels.has(key)) {
      labels.set(key, label);
      kinds.set(key, kind);
      layerKeys.push(key);
    }
  };
  // "Demais categorias" quebra em uma camada por categoria real (pra poder
  // ver/tocar cada uma na própria barra), mas todas elas viram UMA linha só
  // na legenda — ver `legend` mais abaixo.
  const OUTRAS_PREFIX = "cat:outras:";
  const layerOf = (p: CardPart) => {
    if (simulated(p)) {
      note(`sim:${p.key}`, p.label, "simulada");
      return `sim:${p.key}`;
    }
    if (categorized(p)) {
      const name = categoryOfPart(p);
      const key = named.has(name) ? `cat:${name}` : `${OUTRAS_PREFIX}${name}`;
      note(key, name, "categoria");
      return key;
    }
    const kind = p.kind as "estimado" | "fatura";
    note(kind, kind === "estimado" ? "Outras compras, fatura em aberto" : "Na fatura, sem detalhe (banco)", kind);
    return kind;
  };
  const cents = rows.map(() => new Map<string, bigint>());
  rows.forEach((row, i) => {
    for (const c of row.cardParts) {
      // "Já pago nesta fatura" é negativo: abate das maiores partes do mesmo
      // cartão, para a barra fechar com a fatura (e nunca descer de zero).
      let paid = -c.parts.filter((p) => p.cents < 0n).reduce((s, p) => s + p.cents, 0n);
      const parts = c.parts
        .filter((p) => p.cents > 0n)
        .sort((a, b) => (a.cents === b.cents ? 0 : a.cents > b.cents ? -1 : 1))
        .map((p) => {
          const cut = paid < p.cents ? paid : p.cents;
          paid -= cut;
          return { part: p, cents: p.cents - cut };
        });
      for (const { part, cents: v } of parts) {
        if (v <= 0n) continue;
        const k = layerOf(part);
        cents[i].set(k, (cents[i].get(k) ?? 0n) + v);
      }
    }
  });
  // De baixo para cima: categorias (maior primeiro; dentro de "Demais", suas
  // categorias reais também maior primeiro, por último), estimativa, valor
  // do banco e a compra simulada no topo.
  const outrasByTotal = [...categoryTotals.entries()].filter(([name]) => !named.has(name)).sort((a, b) =>
    a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1,
  );
  const outrasRank = new Map(outrasByTotal.map(([name], i) => [name, i]));
  const order = { categoria: 0, estimado: 1, fatura: 2, simulada: 3 } as const;
  const rank = (k: string) =>
    k.startsWith(OUTRAS_PREFIX) ? byTotal.length + outrasRank.get(k.slice(OUTRAS_PREFIX.length))! : byTotal.findIndex(([name]) => `cat:${name}` === k);
  const sorted = [...layerKeys].sort(
    (a, b) => order[kinds.get(a)!] - order[kinds.get(b)!] || rank(a) - rank(b),
  );
  // Cor de cada categoria dentro de "Demais" vem de um degradê próprio
  // (outrasLayerColor), não da paleta de categoria nomeada — senão uma delas
  // repetiria a cor de uma categoria de verdade em outro lugar da mesma barra.
  let categoryIndex = 0;
  let outrasIndex = 0;
  const layers: BarLayer[] = sorted.map((k) => {
    const kind = kinds.get(k)!;
    return {
      key: k,
      label: labels.get(k)!,
      color:
        kind === "categoria"
          ? k.startsWith(OUTRAS_PREFIX)
            ? outrasLayerColor(outrasIndex++)
            : categoryLayerColor(categoryIndex++)
          : kind === "simulada"
            ? cardLayerColor("pontual")
            : cardLayerColor(kind),
      ...(kind === "estimado" ? { estimate: true } : {}),
    };
  });
  // Legenda: uma linha por categoria nomeada, e UMA SÓ pra todas as camadas
  // "Demais categorias" (a quebra por categoria real e seu degradê de cor
  // ficam só nas barras/tooltip) — o selo da legenda usa a cor base do grupo.
  const legendSeen = new Set<string>();
  const legend: BarLayer[] = [];
  for (const l of layers) {
    const key = l.key.startsWith(OUTRAS_PREFIX) ? "cat:outras" : l.key;
    if (legendSeen.has(key)) continue;
    legendSeen.add(key);
    legend.push(key === "cat:outras" ? { key, label: "Demais categorias", color: cardLayerColor("recorrente") } : l);
  }
  const values = rows.map((_, i) => sorted.map((k) => toReais(cents[i].get(k) ?? 0n)));
  // Cada camada arredonda sozinha; a diferença vai para a maior, para o topo
  // da barra bater com a fatura em reais (R$ 8.535, não R$ 8.536).
  values.forEach((col, i) => {
    const positive = sumBy([...cents[i].values()], (c) => c);
    const diff = toReais(positive) - col.reduce((a, b) => a + b, 0);
    if (diff !== 0 && col.length) {
      const big = col.indexOf(Math.max(...col));
      col[big] += diff;
    }
  });
  // Tooltip por coluna/camada: rótulo e valor exato (em centavos, sem o
  // arredondamento da barra) — cada categoria de "Demais" já é sua própria
  // camada, então o tooltip de qualquer uma delas é só isso, igual às outras.
  const tooltips = rows.map((_, i) =>
    sorted.map((k) => {
      const total = cents[i].get(k);
      return total ? `${labels.get(k)!}: ${formatCents(total, hidden)}` : null;
    }),
  );
  // Mês seguinte ao fim de parcelas: quanto a fatura cai.
  const footnotes = rows.map((_, i) => {
    if (i === 0) return null;
    const prev = rows[i - 1];
    const freed = sumBy(
      prev.cardParts.flatMap((c) => c.parts).filter((p) => p.kind === "parcela" && p.lastMonth === prev.month),
      (p) => p.cents,
    );
    return freed > 0n ? formatReais(-toReais(freed), hidden) : null;
  });
  return {
    columns: rows.map((r) => monthShort(r.month).slice(0, 3)),
    columnLabels: rows.map((r) => `${monthLong(r.month)}: fatura de ${formatCents(r.card, hidden)}`),
    layers,
    values,
    footnotes,
    tooltips,
    legend,
  };
}

/** Itens da fatura de um mês, prontos para CalcList. */
export function cardMonthLines(result: FutureResult, index: number): CalcLine[] {
  const row = result.rows[index];
  if (!row) return [];
  return row.cardParts.flatMap((c) =>
    c.parts.map((p): CalcLine => {
      const line: CalcLine = { key: `${c.card}:${p.key}`, label: p.label, value: toReais(p.cents) };
      if (p.kind === "parcela" && p.k !== undefined && p.n !== undefined && p.lastMonth)
        line.note = `parcela ${p.k}/${p.n} · última em ${monthShort(p.lastMonth)}`;
      if (p.kind === "estimado") {
        line.note = "compras já lançadas nesta fatura";
        line.estimate = true;
      }
      return line;
    }),
  );
}

/** Frase de destaque do topo (a "manchete"). */
export function headline(
  input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): { lead: string; detail: string } {
  const rows = result.rows.slice(0, months);
  // Regra 0: o saldo fica negativo em algum dia (mesmo que o mês feche no azul).
  const dip = rows.find((r) => r.cash.low.cents < 0n && r.free >= 0n);
  if (dip && !rows.some((r) => r.free < 0n && r.month <= dip.month))
    return {
      lead: `Em ${ddmm(dip.cash.low.date)} o saldo fica em ${formatCents(dip.cash.low.cents, hidden)}.`,
      detail: "O mês fecha no azul, mas as contas vencem antes do dinheiro entrar. Veja o mês dia a dia.",
    };
  const tight = rows.find((r) => r.free < 0n);
  if (tight)
    return {
      lead: `Em ${monthShort(tight.month)} falta ${formatCents(-tight.free, hidden)}.`,
      detail: "A diferença sai do saldo em conta. Veja o que dá para ajustar.",
    };

  // Objetivo que passa a completar dentro do horizonte: o mais cedo (empate: maior prioridade).
  const reached = input.goals
    .filter((g) => g.status === "active" && g.saved < g.target)
    .flatMap((g) => {
      const at = result.reach[g.id] ?? null;
      return at !== null && rows.some((r) => r.month === at) ? [{ g, at }] : [];
    })
    .sort((a, b) => a.at.localeCompare(b.at) || a.g.priority - b.g.priority)[0];
  if (reached) {
    const monthly = plannedAt(reached.g.plans, input.startMonth);
    return {
      lead: `${reached.g.name} completa em ${monthLong(reached.at)}.`,
      detail:
        monthly > 0n
          ? `Mantendo ${formatCents(monthly, hidden)}/mês, como no plano.`
          : "Sem aporte mensal, só com o que já está guardado.",
    };
  }
  const active = input.goals.filter((g) => g.status === "active" && g.saved < g.target);
  const unplanned = active.length > 0 && rows.every((r) => active.every((g) => (r.goalIn[g.id] ?? 0n) === 0n));
  if (unplanned && rows.length) {
    const low = rows.reduce((a, b) => (b.free < a.free ? b : a));
    return {
      lead: active.length === 1 ? `${active[0].name} ainda não tem aporte planejado.` : "Nenhum objetivo tem aporte planejado.",
      detail: `O mês mais apertado (${monthShort(low.month)}) ainda deixa ${formatCents(low.free, hidden)} de folga. Dá para decidir quanto vai para cada objetivo.`,
    };
  }
  return {
    lead: `Nenhum objetivo completa ${months === 1 ? "no próximo mês" : `nos próximos ${months} meses`}.`,
    detail: result.viability.detail,
  };
}

export type HeroHeadline = {
  lead: string;
  detail: string;
  inspectIndex: number | null;
  tailNote?: { text: string; monthLabel: string; index: number };
};

/**
 * Mês corrente após o recebimento (sem entradas previstas até o fim do mês),
 * em que o gasto dos últimos dias deixa `free < 0` mas o saldo em conta segue
 * positivo o mês inteiro: nada está "faltando".
 */
export function isCurrentMonthTail(input: FutureInput, row: FutureRow | undefined): boolean {
  if (!row || row.month !== input.startMonth) return false;
  if (row.free >= 0n || row.cash.low.cents < 0n || row.cash.closing < 0n) return false;
  const remainingIncome = sumBy(
    input.income.filter((a) => a.month === row.month),
    (a) => a.cents,
  );
  return remainingIncome === 0n;
}

/** Manchete do topo da tela: evita "falta X" quando o saldo cobre ou é só o resto do mês atual. */
export function heroHeadline(
  input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): HeroHeadline {
  const rows = result.rows.slice(0, months);
  const tail0 = isCurrentMonthTail(input, rows[0]) ? rows[0] : null;
  const tailNote = tail0
    ? {
        text: `Até o fim de ${monthShort(tail0.month)}, ainda saem cerca de ${formatCents(-tail0.free, hidden)} do saldo em conta (fecha em ${formatCents(tail0.cash.closing, hidden)}).`,
        monthLabel: monthShort(tail0.month),
        index: 0,
      }
    : undefined;

  const evalRows = tail0 && rows.length > 1 ? rows.slice(1) : rows;
  const indexOffset = tail0 && rows.length > 1 ? 1 : 0;
  const withTail = (h: Omit<HeroHeadline, "tailNote">): HeroHeadline =>
    tailNote ? { ...h, tailNote } : h;

  // Regra 0: o saldo fica negativo em algum dia (mesmo que o mês feche no azul).
  const dip = evalRows.find((r) => r.cash.low.cents < 0n && r.free >= 0n);
  if (dip && !evalRows.some((r) => r.free < 0n && r.month <= dip.month)) {
    return withTail({
      lead: `Em ${ddmm(dip.cash.low.date)} o saldo fica em ${formatCents(dip.cash.low.cents, hidden)}.`,
      detail: "O mês fecha no azul, mas as contas vencem antes do dinheiro entrar. Veja o mês dia a dia.",
      inspectIndex: indexOffset + evalRows.indexOf(dip),
    });
  }

  // Regra 1: mês realmente apertado (exclui a cauda do mês corrente já explicada em tailNote).
  const tight = tail0 && rows.length === 1 ? undefined : evalRows.find((r) => r.free < 0n);
  if (tight) {
    const inspectIndex = indexOffset + evalRows.indexOf(tight);
    if (tight.cash.closing >= 0n) {
      return withTail({
        lead: `Em ${monthShort(tight.month)} saem ${formatCents(-tight.free, hidden)} a mais do que entra.`,
        detail: `A diferença sai do saldo em conta, que ainda fecha o mês em ${formatCents(tight.cash.closing, hidden)}.`,
        inspectIndex,
      });
    }
    return withTail({
      lead: `Em ${monthShort(tight.month)} falta ${formatCents(-tight.free, hidden)}.`,
      detail: `O saldo em conta não cobre e fecha em ${formatCents(tight.cash.closing, hidden)}. Veja o que dá para ajustar.`,
      inspectIndex,
    });
  }

  // Regra 2: objetivo que completa dentro do horizonte (o mais cedo; empate: prioridade).
  const reached = input.goals
    .filter((g) => g.status === "active" && g.saved < g.target)
    .flatMap((g) => {
      const at = result.reach[g.id] ?? null;
      return at !== null && rows.some((r) => r.month === at) ? [{ g, at }] : [];
    })
    .sort((a, b) => a.at.localeCompare(b.at) || a.g.priority - b.g.priority)[0];
  if (reached) {
    const monthly = plannedAt(reached.g.plans, input.startMonth);
    return withTail({
      lead: `${reached.g.name} completa em ${monthLong(reached.at)}.`,
      detail:
        monthly > 0n
          ? `Mantendo ${formatCents(monthly, hidden)}/mês, como no plano.`
          : "Sem aporte mensal, só com o que já está guardado.",
      inspectIndex: null,
    });
  }

  // Regra 3: objetivos ativos sem aporte planejado no período avaliado.
  const active = input.goals.filter((g) => g.status === "active" && g.saved < g.target);
  const unplanned =
    active.length > 0 && evalRows.every((r) => active.every((g) => (r.goalIn[g.id] ?? 0n) === 0n));
  if (unplanned && evalRows.length) {
    const low = evalRows.reduce((a, b) => (b.free < a.free ? b : a));
    return withTail({
      lead:
        active.length === 1
          ? `${active[0].name} ainda não tem aporte planejado.`
          : "Nenhum objetivo tem aporte planejado.",
      detail:
        low.free >= 0n
          ? `O mês mais apertado (${monthShort(low.month)}) ainda deixa ${formatCents(low.free, hidden)} de folga. Dá para decidir quanto vai para cada objetivo.`
          : result.viability.detail,
      inspectIndex: null,
    });
  }

  return withTail({
    lead: `Nenhum objetivo completa ${months === 1 ? "no próximo mês" : `nos próximos ${months} meses`}.`,
    detail: result.viability.detail,
    inspectIndex: null,
  });
}

/** Diferenças do rascunho, prontas para DiffList. */
export function diffRows(diff: DiffItem[], hidden = false): DiffRow[] {
  return diff.map((d) => ({
    key: d.id,
    label: maskMoney(d.label, hidden),
    before: maskMoney(d.before, hidden),
    after: maskMoney(d.after, hidden),
    sense: d.sense,
    ...(d.delta !== undefined ? { delta: maskMoney(d.delta, hidden) } : {}),
  }));
}

// ------------------------------------------------------------------ fatura (T27)

/** Totais da fatura por mês do plano `base` onde diferem do rascunho; null onde são iguais (contorno de comparação). */
export function ghostTotals(base: FutureResult, draft: FutureResult, months: number): (number | null)[] {
  return draft.rows.slice(0, months).map((row, i) => {
    const before = base.rows[i];
    if (!before) return null;
    return toReais(before.card) === toReais(row.card) ? null : toReais(before.card);
  });
}

/** Resumo da fatura no horizonte: primeiro mês e, se cair, o menor valor e quando. */
export function cardSummary(
  result: FutureResult,
  months: number,
  hidden = false,
): { first: string; firstMonth: string; low: { value: string; month: string } | null } | null {
  const rows = result.rows.slice(0, months);
  if (rows.length === 0) return null;
  let lowAt = 0;
  rows.forEach((r, i) => {
    if (r.card < rows[lowAt].card) lowAt = i;
  });
  const low = rows[lowAt].card < rows[0].card ? rows[lowAt] : null;
  return {
    first: formatCents(rows[0].card, hidden),
    firstMonth: monthShort(rows[0].month),
    low: low ? { value: formatCents(low.card, hidden), month: monthShort(low.month) } : null,
  };
}

/** Variação da fatura sobre o mês anterior ("−R$ 570 sobre jan/27"); null no primeiro mês ou sem variação. */
export function billChange(result: FutureResult, index: number, hidden = false): string | null {
  const row = result.rows[index];
  const prev = result.rows[index - 1];
  if (!row || !prev) return null;
  const delta = toReais(row.card - prev.card);
  if (delta === 0) return null;
  return `${formatSignedReais(delta, hidden)} sobre ${monthShort(prev.month)}`;
}

/** Frase de quanto sobra depois das contas e quanto a fatura leva. */
export function cardShare(result: FutureResult, index: number, hidden = false): string {
  const row = result.rows[index];
  if (!row) return "";
  return `Antes do cartão sobram ${formatCents(row.preCard, hidden)}. A fatura leva ${formatCents(row.card, hidden)}, ficam ${formatCents(row.budget, hidden)} para objetivos e folga.`;
}

// ------------------------------------------------------------------ simuladores (T28)

/** Rótulo (e, portanto, chave em `Scenario.purchases`) da compra que o simulador aplica. */
export const SIMULATED_PURCHASE = "Compra simulada";

/** Número de parcelas oferecidas no simulador. */
export const INSTALLMENT_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 12] as const;

/** Média mensal → semanal, em centavos: semanal = mensal × 7 / 30 (arredonda para o centavo mais próximo). */
export function weeklyFromMonthly(monthly: bigint): bigint {
  return (monthly * 14n + 30n) / 60n;
}

/** Média semanal → mensal, em centavos: mensal = semanal × 30 / 7 (arredonda para o centavo mais próximo). */
export function monthlyFromWeekly(weekly: bigint): bigint {
  return (weekly * 60n + 7n) / 14n;
}

/**
 * Valor que `Scenario.everydayWeekly` deve ter para a média mensal pedida (em reais),
 * ou undefined quando ela é a do plano salvo (aí o rascunho não muda nada).
 */
export function everydayPatch(baseWeekly: bigint | null, monthlyReais: number): bigint | undefined {
  const weekly = weeklyFromMonthly(BigInt(Math.round(monthlyReais)) * 100n);
  if (baseWeekly !== null && toReais(monthlyFromWeekly(baseWeekly)) === Math.round(monthlyReais)) return undefined;
  return weekly;
}

/** "6× de R$ 300": a parcela arredonda para cima, como o motor. */
export function installmentLabel(totalReais: number, installments: number, hidden = false): string {
  return `${installments}× de ${formatReais(Math.ceil(totalReais / installments), hidden)}`;
}

function addMonth(month: string, n: number): string {
  const t = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Dias possíveis da compra: hoje e o dia 1 de cada um dos 11 meses seguintes. */
export function purchaseDayOptions(input: FutureInput): { value: string; label: string }[] {
  return [
    { value: input.today, label: "Hoje" },
    ...Array.from({ length: 11 }, (_, i) => {
      const m = addMonth(input.startMonth, i + 1);
      return { value: `${m}-01`, label: monthShort(m) };
    }),
  ];
}

/** Menor folga mensal nos primeiros `months` meses (0n se não há linhas). */
export function minFree(result: FutureResult, months: number): bigint {
  const rows = result.rows.slice(0, months);
  return rows.reduce((m, r) => (r.free < m ? r.free : m), rows[0]?.free ?? 0n);
}

// ------------------------------------------------------------------ aporte, decisões e rascunho (T29)


/** Aporte mensal vigente de um objetivo no mês `month` (0n se não há). Exportado para os componentes. */
export const plannedMonthly = plannedAt;

/** Efeito no rascunho de pedir `reais` por mês para um objetivo cujo plano salvo é `planned`. */
export type ContributionChange =
  | { kind: "clear" } // volta ao plano: tira aporte e pausa do rascunho
  | { kind: "contribute"; cents: bigint }
  | { kind: "pause" }; // zero: o aporte com valor 0 não vale como simulação, então é uma pausa

export function contributionChange(planned: bigint, reais: number): ContributionChange {
  const cents = BigInt(Math.round(reais)) * 100n;
  if (cents === planned || (planned === 0n && cents === 0n)) return { kind: "clear" };
  return cents === 0n ? { kind: "pause" } : { kind: "contribute", cents };
}

/** Quanto por mês falta para chegar à meta no prazo (null sem prazo, prazo passado ou meta atingida). */
export function neededForDeadline(
  startMonth: string,
  goal: { target: bigint; saved: bigint; deadlineMonth: string | null },
): bigint | null {
  if (!goal.deadlineMonth) return null;
  // Mesma regra do motor: o mês corrente não conta (contributionMonths).
  const n = contributionMonths(startMonth, goal.deadlineMonth);
  if (n <= 0) return null;
  const need = neededMonthly(goal.target, goal.saved, n);
  return need > 0n ? need : null;
}

/** "Completa em mar/28." ou "Não completa no horizonte." para um objetivo no resultado. */
export function reachText(result: FutureResult, goalId: string): string {
  const at = result.reach[goalId] ?? null;
  return at === null ? "Não completa no horizonte." : `Completa em ${monthShort(at)}.`;
}

/** Resumo do rascunho para a barra: "2 mudanças: {primeira linha}". */
export function draftSummary(changes: number, describe: string[], hidden = false): string {
  const count = `${changes} ${changes === 1 ? "mudança" : "mudanças"}`;
  return describe[0] ? `${count}: ${maskMoney(describe[0], hidden)}` : count;
}

// ------------------------------------------------------------------ dia a dia do mês

const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

export type CashRow = { key: string; date: string; label: string; amount: string; balance: string; tone: "in" | "out" | "paid" | "everyday" };

/**
 * O mês na ordem em que o dinheiro se move: a frase do ponto mais baixo e cada
 * movimento datado com o saldo logo depois. O ponto mais baixo é o fim do dia
 * (já com o dia a dia), por isso fica numa frase e não colado a um movimento.
 */
export function cashTimeline(
  row: FutureRow,
  hidden = false,
  paid: Line[] = [],
): { summary: string; everyday: string | null; rows: CashRow[]; negative: boolean } {
  const c = row.cash;
  // Contas já pagas no mês: listadas antes, sem mexer no saldo (ele já desconta).
  const paidRows: CashRow[] = [...paid]
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))
    .map((l) => ({
      key: `paid:${l.key}`,
      date: l.date ? ddmm(l.date) : "",
      label: l.label,
      amount: formatSignedReais(-toReais(l.cents), hidden),
      balance: "paga",
      tone: "paid",
    }));
  const before = c.events.find((e) => e.kind === "entrada" && e.date > c.low.date);
  const summary =
    c.low.cents < 0n
      ? `Em ${ddmm(c.low.date)} o saldo fica em ${formatCents(c.low.cents, hidden)}${before ? `, antes de ${before.label.toLowerCase() === "salário" ? "o salário" : before.label} entrar` : ""}.`
      : `O ponto mais baixo é ${ddmm(c.low.date)}, com ${formatCents(c.low.cents, hidden)} em conta${before ? `, antes de ${before.label.toLowerCase() === "salário" ? "o salário" : before.label} entrar` : ""}.`;
  return {
    summary,
    everyday:
      c.everydayPerDay > 0n || c.everydayOnCard > 0n
        ? [
            c.everydayPerDay > 0n ? `Dia a dia na conta (Pix, débito): cerca de ${formatCents(c.everydayPerDay, hidden)} por dia.` : "",
            c.everydayOnCard > 0n
              ? `No cartão: ${formatCents(c.everydayOnCard, hidden)} neste mês, que saem da conta com a fatura do mês seguinte.`
              : "",
          ]
            .filter(Boolean)
            .join(" ")
        : null,
    negative: c.low.cents < 0n,
    rows: [...paidRows, ...withEveryday(c, hidden)],
  };
}

/**
 * Os movimentos do mês com o dia a dia entre eles: o que sai por dia (Pix,
 * débito) aparece como uma linha antes do movimento seguinte, para cada queda
 * do saldo ter uma linha que a explica. O dia a dia sai no fim de cada dia.
 */
function withEveryday(c: FutureRow["cash"], hidden: boolean): CashRow[] {
  const month = c.from.slice(0, 7);
  const day = (date: string) => Number(date.slice(8, 10));
  const at = (d: number) => `${month}-${String(d).padStart(2, "0")}`;
  const out: CashRow[] = [];
  let balance = c.opening;
  let fromDay = day(c.from);
  const gap = (toDay: number, after: bigint) => {
    const spent = balance - after;
    if (toDay < fromDay || spent < 100n) return;
    out.push({
      key: `dia:${at(toDay)}`,
      date: ddmm(at(toDay)),
      label: toDay === fromDay ? "Dia a dia" : `Dia a dia, ${ddmm(at(fromDay))} a ${ddmm(at(toDay))}`,
      amount: formatSignedReais(-toReais(spent), hidden),
      balance: formatCents(after, hidden),
      tone: "everyday",
    });
  };
  c.events.forEach((e, i) => {
    const before = e.balance - e.cents;
    gap(day(e.date) - 1, before);
    out.push({
      key: `${e.date}:${i}`,
      date: ddmm(e.date),
      label: e.label,
      amount: formatSignedReais(toReais(e.cents), hidden),
      balance: formatCents(e.balance, hidden),
      tone: e.cents >= 0n ? "in" : "out",
    });
    balance = e.balance;
    fromDay = day(e.date);
  });
  gap(day(c.to), c.closing);
  return out;
}

/** Primeiro mês do horizonte em que o saldo fica negativo em algum dia. */
export function firstCashDip(result: FutureResult, months: number): FutureRow | null {
  return result.rows.slice(0, months).find((r) => r.cash.low.cents < 0n) ?? null;
}

// ------------------------------------------------------------------ faixa do horizonte

export type SnapshotTone = "danger" | "warn" | "ok" | "neutral";
export type SnapshotItem = { label: string; value: string; sub: string; tone: SnapshotTone };

/**
 * Três números que mudam com o horizonte escolhido (3 meses a 3 anos): o menor
 * saldo em conta, a próxima fatura e quantas metas completam no período.
 */
export function horizonSnapshot(
  input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): { lowestCash: SnapshotItem; nextCardBill: SnapshotItem; goalsProgress: SnapshotItem } {
  const rows = result.rows.slice(0, months);

  // a) Menor saldo em conta em algum dia do período.
  let lowestCash: SnapshotItem = { label: "Menor saldo no período", value: formatCents(0n, hidden), sub: "Sem projeção", tone: "neutral" };
  if (rows.length) {
    const low = rows.reduce((a, b) => (b.cash.low.cents < a.cash.low.cents ? b : a)).cash.low;
    const sameYear = low.date.slice(0, 4) === input.startMonth.slice(0, 4);
    lowestCash = {
      label: "Menor saldo no período",
      value: formatCents(low.cents, hidden),
      sub: `em ${ddmm(low.date)}${sameYear ? "" : `/${low.date.slice(2, 4)}`}`,
      tone: low.cents < 0n ? "danger" : "neutral",
    };
  }

  // b) Próxima fatura do cartão.
  const bill = rows.find((r) => r.card > 0n);
  const nextCardBill: SnapshotItem = bill
    ? { label: "Próxima fatura", value: formatCents(bill.card, hidden), sub: `em ${monthShort(bill.month)}`, tone: "neutral" }
    : { label: "Próxima fatura", value: formatCents(0n, hidden), sub: "Sem fatura prevista", tone: "neutral" };

  // c) Metas ativas que já estão completas ou completam dentro do período.
  const active = input.goals
    .filter((g) => g.status === "active" && g.target > 0n)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  let goalsProgress: SnapshotItem;
  if (active.length === 0) {
    goalsProgress = { label: "Metas no horizonte", value: "Nenhuma", sub: "Crie uma meta abaixo", tone: "neutral" };
  } else {
    const inHorizon = (at: string | null) => at !== null && rows.some((r) => r.month === at);
    const pending = active.filter((g) => !(g.saved >= g.target || inHorizon(result.reach[g.id] ?? null)));
    const done = active.length - pending.length;
    const next = pending[0];
    const at = next ? (result.reach[next.id] ?? null) : null;
    goalsProgress = {
      label: "Metas no horizonte",
      value: `${done} de ${active.length}`,
      sub: !next
        ? "Todas cabem no período"
        : at !== null
          ? `${next.name} completa só em ${monthShort(at)}`
          : `${next.name} não completa no período`,
      tone: !next ? "ok" : done > 0 ? "neutral" : "warn",
    };
  }

  return { lowestCash, nextCardBill, goalsProgress };
}

// ------------------------------------------------------------------ comprovantes do cálculo

export type BalanceBridgeReceipt = {
  title: string;
  subtitle: string;
  items: ReceiptItem[];
  note?: string;
};

/**
 * Comprovante "Como chegamos no saldo": liga a última leitura do banco ao
 * saldo livre de hoje e ao fechamento previsto do mês corrente.
 */
export function balanceBridgeReceipt(
  input: FutureInput,
  result: FutureResult,
  hidden = false,
): BalanceBridgeReceipt | null {
  const r0 = result.rows[0];
  if (!r0) return null;

  const sameAccountGoals = input.goals.filter(
    (g) => g.location === "same_account" && g.saved > 0n,
  );
  const separated = sumBy(sameAccountGoals, (g) => g.saved);
  const bankBalance = input.startBalance + separated;
  const snapshotLabel = input.snapshotDate ? ddmm(input.snapshotDate) : null;

  const items: ReceiptItem[] = [];
  if (separated > 0n) {
    items.push(
      {
        key: "bank-read",
        label: "Saldo lido no banco",
        value: formatCents(bankBalance, hidden),
        badge: { label: "Confirmado", tone: "ok" },
        sub: snapshotLabel ? `Lido em ${snapshotLabel}` : "Sem data de leitura",
      },
      {
        key: "same-account-reserves",
        op: "−",
        label: "Separado em reservas na conta",
        value: formatCents(separated, hidden),
        badge: { label: "Reservado", tone: "accent" },
        sub: sameAccountGoals.map((g) => g.name).join(", "),
      },
      {
        key: "free-today",
        kind: "subtotal",
        op: "=",
        label: "Saldo livre hoje",
        value: formatCents(input.startBalance, hidden),
      },
    );
  } else {
    items.push({
      key: "free-today",
      label: "Saldo livre lido no banco",
      value: formatCents(input.startBalance, hidden),
      badge: { label: "Confirmado", tone: "ok" },
      sub: snapshotLabel ? `Lido em ${snapshotLabel}` : "Sem saldo confirmado — parte de zero",
    });
  }

  const incomeItems = input.income.filter((a) => a.month === r0.month);
  const income = sumBy(incomeItems, (a) => a.cents);
  const fixedItems = input.fixed.filter((a) => a.month === r0.month);
  const fixed = sumBy(fixedItems, (a) => a.cents);
  const everyday = income - fixed - r0.preCard;
  const goalTotal = Object.values(r0.goalIn).reduce((s, v) => s + v, 0n);

  if (income > 0n) {
    items.push({
      key: "income-left",
      op: "+",
      label: `Entradas previstas até o fim de ${monthShort(r0.month)}`,
      value: formatCents(income, hidden),
      badge: { label: "Previsto", tone: "neutral" },
    });
  }
  if (fixed > 0n) {
    const fixedLabels = fixedItems
      .flatMap((m) => m.items.map((l) => l.label))
      .slice(0, 3);
    items.push({
      key: "fixed-open",
      op: "−",
      label: "Contas fixas pendentes",
      value: formatCents(fixed, hidden),
      badge: { label: "Previsto", tone: "neutral" },
      sub: fixedLabels.length ? fixedLabels.join(", ") : undefined,
    });
  }
  if (everyday > 0n) {
    items.push({
      key: "everyday-rest",
      op: "−",
      label: `Dia a dia estimado até ${ddmm(r0.cash.to)}`,
      value: formatCents(everyday, hidden),
      badge: { label: "Estimado", tone: "warn" },
    });
  }
  if (r0.card > 0n) {
    items.push({
      key: "card-bill",
      op: "−",
      label: "Fatura do cartão",
      value: formatCents(r0.card, hidden),
      badge: { label: "Previsto", tone: "neutral" },
    });
  }
  if (r0.shocks > 0n) {
    items.push({
      key: "shocks",
      op: "−",
      label: "Imprevistos",
      value: formatCents(r0.shocks, hidden),
      badge: { label: "Previsto", tone: "neutral" },
    });
  }
  if (goalTotal > 0n) {
    items.push({
      key: "goal-in",
      op: "−",
      label: "Aportes planejados",
      value: formatCents(goalTotal, hidden),
      badge: { label: "Previsto", tone: "accent" },
    });
  }

  items.push({
    key: "closing",
    kind: "total",
    op: "=",
    label: `Saldo livre previsto em ${ddmm(r0.cash.to)}`,
    value: formatCents(r0.cash.closing, hidden),
    valueTone: r0.cash.closing < 0n ? "danger" : "ink",
  });

  const notes: string[] = [];
  if (r0.cash.everydayOnCard > 0n) {
    notes.push(
      `Compras do dia a dia no cartão (${formatCents(r0.cash.everydayOnCard, hidden)}) saem da conta na fatura do mês seguinte.`,
    );
  }
  const outsideGoals = input.goals.some(
    (g) => g.location !== "same_account" && g.saved > 0n,
  );
  if (outsideGoals) {
    notes.push("Reservas fora desta conta não são descontadas do saldo livre.");
  }

  return {
    title: "Como chegamos no saldo",
    subtitle: `Ponte entre o saldo lido no banco e o fechamento de ${monthShort(r0.month)}.`,
    items,
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
}

export type LowestCashReceipt = {
  title: string;
  subtitle: string;
  monthIndex: number;
  items: ReceiptItem[];
  note?: string;
};

/**
 * Comprovante do menor saldo previsto no horizonte escolhido.
 */
export function lowestCashReceipt(
  input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): LowestCashReceipt | null {
  const rows = result.rows.slice(0, months);
  if (rows.length === 0) return null;
  let monthIndex = 0;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].cash.low.cents < rows[monthIndex].cash.low.cents) monthIndex = i;
  }
  const lowRow = rows[monthIndex];
  const lowDate = lowRow.cash.low.date;
  const upToLow = lowRow.cash.events.filter((e) => e.date <= lowDate);

  const items: ReceiptItem[] = [
    {
      key: "opening",
      label: `Abre ${monthShort(lowRow.month)} com`,
      value: formatCents(lowRow.cash.opening, hidden),
      badge: {
        label: monthIndex === 0 ? "Confirmado" : "Previsto",
        tone: monthIndex === 0 ? "ok" : "neutral",
      },
      sub: monthIndex === 0 && input.snapshotDate ? `Base em ${ddmm(input.snapshotDate)}` : undefined,
    },
  ];

  const eventsSum = upToLow.reduce((s, e) => s + e.cents, 0n);
  if (upToLow.length <= 6) {
    upToLow.forEach((e, idx) => {
      items.push({
        key: `ev:${e.date}:${idx}`,
        op: e.cents >= 0n ? "+" : "−",
        label: e.label,
        value: formatCents(e.cents < 0n ? -e.cents : e.cents, hidden),
        sub: ddmm(e.date),
        badge: { label: "Previsto", tone: "neutral" },
        valueTone: e.cents >= 0n ? "ok" : "ink",
      });
    });
  } else {
    const ranked = upToLow
      .map((e, idx) => ({ e, idx, abs: e.cents < 0n ? -e.cents : e.cents }))
      .sort((a, b) => (b.abs > a.abs ? 1 : b.abs < a.abs ? -1 : a.idx - b.idx));
    const top = ranked.slice(0, 5).sort((a, b) => a.idx - b.idx);
    const rest = ranked.slice(5);
    const restSum = rest.reduce((s, x) => s + x.e.cents, 0n);
    top.forEach(({ e, idx }) => {
      items.push({
        key: `ev:${e.date}:${idx}`,
        op: e.cents >= 0n ? "+" : "−",
        label: e.label,
        value: formatCents(e.cents < 0n ? -e.cents : e.cents, hidden),
        sub: ddmm(e.date),
        badge: { label: "Previsto", tone: "neutral" },
        valueTone: e.cents >= 0n ? "ok" : "ink",
      });
    });
    if (restSum !== 0n) {
      items.push({
        key: "ev:others",
        op: restSum >= 0n ? "+" : "−",
        label: `Outros ${rest.length} movimentos`,
        value: formatCents(restSum < 0n ? -restSum : restSum, hidden),
        badge: { label: "Previsto", tone: "neutral" },
        valueTone: restSum >= 0n ? "ok" : "ink",
      });
    }
  }

  const everydaySoFar = lowRow.cash.opening + eventsSum - lowRow.cash.low.cents;
  if (everydaySoFar >= 100n) {
    items.push({
      key: "everyday-until-low",
      op: "−",
      label: `Dia a dia até ${ddmm(lowDate)}`,
      value: formatCents(everydaySoFar, hidden),
      badge: { label: "Estimado", tone: "warn" },
    });
  }

  items.push({
    key: "low-total",
    kind: "total",
    op: "=",
    label: `Menor saldo em ${ddmm(lowDate)}`,
    value: formatCents(lowRow.cash.low.cents, hidden),
    valueTone: lowRow.cash.low.cents < 0n ? "danger" : "ink",
  });

  const nextIncome = lowRow.cash.events.find(
    (e) => e.kind === "entrada" && e.date > lowDate,
  );
  const note = nextIncome
    ? `Depois disso entra ${nextIncome.label} (${formatCents(nextIncome.cents, hidden)} em ${ddmm(nextIncome.date)}), e o mês fecha em ${formatCents(lowRow.cash.closing, hidden)}.`
    : undefined;

  return {
    title: "Menor saldo no período",
    subtitle: `Caminho do saldo até ${ddmm(lowDate)} (${monthShort(lowRow.month)}).`,
    monthIndex,
    items,
    note,
  };
}

export type NextCardBillReceipt = {
  title: string;
  subtitle: string;
  monthIndex: number;
  summaryItems: ReceiptItem[];
  detailItems: ReceiptItem[];
};

/**
 * Comprovante da próxima fatura do cartão: agrupa por origem (banco, aberto,
 * parcelas, recorrentes) e lista os maiores lançamentos.
 */
export function nextCardBillReceipt(
  _input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): NextCardBillReceipt | null {
  const rows = result.rows.slice(0, months);
  const monthIndex = rows.findIndex((r) => r.card > 0n);
  if (monthIndex < 0) return null;
  const row = rows[monthIndex];
  const parts = row.cardParts.flatMap((c) => c.parts);

  let fatura = 0n;
  let estimado = 0n;
  let parcela = 0n;
  let recorrente = 0n;
  let paid = 0n;
  for (const p of parts) {
    if (p.cents < 0n) {
      paid += -p.cents;
      continue;
    }
    if (p.kind === "fatura") fatura += p.cents;
    else if (p.kind === "estimado") estimado += p.cents;
    else if (p.kind === "parcela") parcela += p.cents;
    else if (p.kind === "recorrente") recorrente += p.cents;
  }

  const summaryItems: ReceiptItem[] = [];
  if (fatura > 0n) {
    summaryItems.push({
      key: "bucket:fatura",
      op: "+",
      label: "Na fatura fechada/banco",
      value: formatCents(fatura, hidden),
      badge: { label: "Confirmado", tone: "ok" },
    });
  }
  if (estimado > 0n) {
    summaryItems.push({
      key: "bucket:estimado",
      op: "+",
      label: "Compras já lançadas na fatura",
      value: formatCents(estimado, hidden),
      badge: { label: "Em aberto", tone: "warn" },
    });
  }
  if (parcela > 0n) {
    summaryItems.push({
      key: "bucket:parcela",
      op: "+",
      label: "Parcelas em andamento",
      value: formatCents(parcela, hidden),
      badge: { label: "Previsto", tone: "neutral" },
    });
  }
  if (recorrente > 0n) {
    summaryItems.push({
      key: "bucket:recorrente",
      op: "+",
      label: "Assinaturas e recorrentes",
      value: formatCents(recorrente, hidden),
      badge: { label: "Previsto", tone: "neutral" },
    });
  }
  if (paid > 0n) {
    summaryItems.push({
      key: "bucket:paid",
      op: "−",
      label: "Já pago nesta fatura",
      value: formatCents(paid, hidden),
      badge: { label: "Confirmado", tone: "ok" },
      valueTone: "ok",
    });
  }
  summaryItems.push({
    key: "bucket:total",
    kind: "total",
    op: "=",
    label: `Total da fatura de ${monthShort(row.month)}`,
    value: formatCents(row.card, hidden),
  });

  const detailItems: ReceiptItem[] = row.cardParts
    .flatMap((c) =>
      c.parts.map((p, idx) => ({ card: c.card, p, idx, abs: p.cents < 0n ? -p.cents : p.cents })),
    )
    .sort((a, b) => (b.abs > a.abs ? 1 : b.abs < a.abs ? -1 : a.idx - b.idx))
    .slice(0, 8)
    .map(({ card, p, idx }) => {
      const sub =
        p.kind === "parcela" && p.k !== undefined && p.n !== undefined
          ? `parcela ${p.k}/${p.n}${p.lastMonth ? ` · última em ${monthShort(p.lastMonth)}` : ""}`
          : p.kind === "estimado"
            ? "compras já lançadas nesta fatura"
            : p.kind === "recorrente"
              ? "assinatura/recorrente"
              : undefined;
      const badge =
        p.kind === "fatura" || p.cents < 0n
          ? { label: "Confirmado", tone: "ok" as const }
          : p.kind === "estimado"
            ? { label: "Em aberto", tone: "warn" as const }
            : { label: "Previsto", tone: "neutral" as const };
      return {
        key: `detail:${card}:${p.key}:${idx}`,
        label: p.label,
        value: formatSignedReais(toReais(p.cents), hidden),
        sub,
        badge,
        valueTone: p.cents < 0n ? ("ok" as const) : ("ink" as const),
      };
    });

  return {
    title: `Próxima fatura (${monthShort(row.month)})`,
    subtitle: "De onde sai o valor projetado por origem do lançamento.",
    monthIndex,
    summaryItems,
    detailItems,
  };
}

export type GoalsProgressReceipt = {
  title: string;
  subtitle: string;
  items: ReceiptItem[];
  firstUnplannedGoalId?: string;
};

/**
 * Comprovante das metas no horizonte escolhido: quanto já foi guardado,
 * aporte vigente e quando cada meta completa.
 */
export function goalsProgressReceipt(
  input: FutureInput,
  result: FutureResult,
  months: number,
  hidden = false,
): GoalsProgressReceipt {
  const rows = result.rows.slice(0, months);
  const active = input.goals
    .filter((g) => g.status === "active" && g.target > 0n)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

  let firstUnplannedGoalId: string | undefined;
  const items: ReceiptItem[] = active.map((g) => {
    const reached = g.saved >= g.target;
    const at = result.reach[g.id] ?? null;
    const inHorizon = at !== null && rows.some((r) => r.month === at);
    const planned = plannedAt(g.plans, input.startMonth);

    let sub: string;
    let badge: ReceiptItem["badge"];
    if (reached) {
      sub = "Objetivo atingido";
      badge = { label: "Concluída", tone: "ok" };
    } else if (inHorizon && at) {
      sub =
        planned > 0n
          ? `Completa em ${monthShort(at)} (${formatCents(planned, hidden)}/mês)`
          : `Completa em ${monthShort(at)}`;
      badge = { label: "No horizonte", tone: "accent" };
    } else if (planned > 0n) {
      sub = `Com ${formatCents(planned, hidden)}/mês, passa de ${months} meses`;
      badge = { label: "Fora do prazo", tone: "neutral" };
    } else {
      if (!firstUnplannedGoalId) firstUnplannedGoalId = g.id;
      sub = `Sem aporte planejado · faltam ${formatCents(g.target - g.saved, hidden)}`;
      badge = { label: "Sem plano", tone: "warn" };
    }

    return {
      key: `goal:${g.id}`,
      label: g.name,
      value: `${formatCents(g.saved, hidden)} / ${formatCents(g.target, hidden)}`,
      sub,
      badge,
      valueTone: reached ? "ok" : "ink",
    };
  });

  return {
    title: "Metas no horizonte",
    subtitle: `Situação de cada objetivo nos próximos ${months} meses.`,
    items,
    firstUnplannedGoalId,
  };
}
