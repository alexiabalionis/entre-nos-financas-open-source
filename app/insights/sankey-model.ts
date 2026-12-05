/**
 * Modelo puro do gráfico Sankey de fluxo do dinheiro (entradas -> saídas / sobra
 * -> categorias -> detalhamento por item/estabelecimento). Sem React; cálculos
 * em centavos (bigint) preservando conservação estrita do fluxo em cada nó.
 */
import { shiftMonth } from "../../src/domain/card-cycle.ts";
import type { InsightsWire } from "../../src/server/insights.ts";
import type { SankeyLinkInput, SankeyNodeInput } from "../ds/sankey-model.ts";
import { monthLabel } from "../month/format.ts";
import { categoryColor } from "../month/palette.ts";
import { monthsIn, shortMonth, type Money } from "./model.ts";

export type SankeyPeriod = "month" | "lastMonth" | "quarter" | "sem" | "ano";
export type SankeyIncomeMode = "total" | "byMonth";

export type SankeyNodeKind =
  | "income"
  | "income_month"
  | "deficit"
  | "expenses"
  | "surplus"
  | "category"
  | "others"
  | "subitem"
  | "subother"
  | "other_category";

export type SankeyOtherItem = {
  name: string;
  cents: bigint;
  percentOfOut: number;
  color: string;
};

export type SankeySubEntry = {
  date: string;
  label: string;
  cents: bigint;
  confirmed: boolean;
};

export type SankeySubGroup = {
  label: string;
  cents: bigint;
  count: number;
  percentOfCategory: number;
  entries: SankeySubEntry[];
};

export type CategorySpendSlice = {
  month: string;
  categories: readonly {
    name: string;
    cents: string;
    items: readonly {
      date: string;
      label: string;
      cents: string;
      confirmed: boolean;
    }[];
  }[];
};

export type SankeyNodeDetail = {
  id: string;
  kind: SankeyNodeKind;
  label: string;
  color: string;
  cents: bigint;
  percentOfIn: number | null;
  percentOfOut: number | null;
  prevCents: bigint | null;
  categoryName?: string;
  othersItems?: SankeyOtherItem[];
  parentCategory?: string;
  percentOfCategory?: number | null;
  count?: number;
  avgCents?: bigint;
  entries?: SankeySubEntry[];
  othersSubGroups?: SankeySubGroup[];
  subRefundCents?: bigint;
  monthKey?: string;
  monthOutCents?: bigint;
  monthNetCents?: bigint;
  monthKeptPct?: number | null;
};

export type MoneyFlowSankeyModel = {
  period: SankeyPeriod;
  incomeMode: SankeyIncomeMode;
  mode:
    | "balanced"
    | "surplus"
    | "deficit"
    | "outflow_only"
    | "income_only"
    | "empty";
  inCents: bigint;
  outCents: bigint;
  netCents: bigint;
  keptPct: number | null;
  refundCents: bigint;
  categoryCount: number;
  expandedLabel: string | null;
  expandedCount: number;
  nodes: SankeyNodeInput[];
  links: SankeyLinkInput[];
  detailsById: Record<string, SankeyNodeDetail>;
  reading: string;
};

type RawCategory = {
  name: string;
  cents: bigint;
  prevCents: bigint | null;
};

type PeriodMonthRow = {
  month: string;
  inCents: bigint;
  outCents: bigint;
};

const SUB_MIX_PCTS = [100, 84, 70, 58, 48, 40] as const;

const toReaisNumber = (cents: bigint): number => Number(cents) / 100;

function subTone(parentColor: string, idx: number): string {
  if (idx === 0) return parentColor;
  const pct = SUB_MIX_PCTS[idx] ?? 40;
  return `color-mix(in srgb, ${parentColor} ${pct}%, var(--ui-surface-2))`;
}

function incomeMonthTone(idx: number, total: number): string {
  if (total <= 1 || idx >= total - 1) return "var(--ui-ok)";
  const mixPct = Math.round(72 + (idx / (total - 1)) * 28);
  return `color-mix(in srgb, var(--ui-ok) ${mixPct}%, var(--ui-surface-2))`;
}

function pctOf(part: bigint, denom: bigint): number | null {
  if (denom <= 0n) return null;
  if (part <= 0n) return 0;
  return Math.max(1, Number((part * 100n) / denom));
}

function allocateProportionally(
  parts: readonly bigint[],
  target: bigint,
): bigint[] {
  const sumParts = parts.reduce((acc, p) => acc + p, 0n);
  if (sumParts <= 0n || target <= 0n) return parts.map(() => 0n);
  if (target >= sumParts) return [...parts];

  const floors = parts.map((p) => (p * target) / sumParts);
  let remainder = target - floors.reduce((acc, f) => acc + f, 0n);
  const order = parts
    .map((p, idx) => ({ rem: (p * target) % sumParts, idx }))
    .sort((a, b) =>
      b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.idx - b.idx,
    );
  const out = [...floors];
  for (const item of order) {
    if (remainder <= 0n) break;
    out[item.idx] = out[item.idx]! + 1n;
    remainder -= 1n;
  }
  return out;
}

/** Lista exata de meses (`YYYY-MM`) que compõem um recorte do Sankey. */
export function monthsForSankeyPeriod(
  data: InsightsWire,
  period: SankeyPeriod,
): string[] {
  const anchorMonth = data.today.slice(0, 7);
  const prevMonth = shiftMonth(anchorMonth, -1);

  if (period === "month") return [anchorMonth];
  if (period === "lastMonth") return [prevMonth];
  if (period === "quarter") {
    return [
      shiftMonth(anchorMonth, -3),
      shiftMonth(anchorMonth, -2),
      prevMonth,
    ];
  }
  return monthsIn(data, period).map((m) => m.month);
}

function extractPeriodData(
  data: InsightsWire,
  period: SankeyPeriod,
): {
  inCents: bigint;
  categories: RawCategory[];
  periodMonths: PeriodMonthRow[];
} {
  const anchorMonth = data.today.slice(0, 7);
  const prevMonth = shiftMonth(anchorMonth, -1);

  if (period === "month") {
    const row = data.months.find((m) => m.month === anchorMonth);
    const inCents = BigInt(row?.in ?? "0");
    const categories = data.categories.month.map((r) => ({
      name: r.name,
      cents: BigInt(r.cents),
      prevCents: r.prev === null ? null : BigInt(r.prev),
    }));
    const periodMonths = row
      ? [{ month: row.month, inCents: BigInt(row.in), outCents: BigInt(row.out) }]
      : [];
    return { inCents, categories, periodMonths };
  }

  if (period === "lastMonth") {
    const row = data.months.find((m) => m.month === prevMonth);
    const inCents = BigInt(row?.in ?? "0");
    const categories = data.categories.lastMonth.map((r) => ({
      name: r.name,
      cents: BigInt(r.cents),
      prevCents: null,
    }));
    const periodMonths = row
      ? [{ month: row.month, inCents: BigInt(row.in), outCents: BigInt(row.out) }]
      : [];
    return { inCents, categories, periodMonths };
  }

  if (period === "quarter") {
    const qMonths = new Set([
      shiftMonth(anchorMonth, -3),
      shiftMonth(anchorMonth, -2),
      prevMonth,
    ]);
    const periodMonths = data.months
      .filter((m) => qMonths.has(m.month))
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((m) => ({
        month: m.month,
        inCents: BigInt(m.in),
        outCents: BigInt(m.out),
      }));
    const inCents = periodMonths.reduce((acc, m) => acc + m.inCents, 0n);
    const categories = data.categories.quarter.map((r) => ({
      name: r.name,
      cents: BigInt(r.cents),
      prevCents: null,
    }));
    return { inCents, categories, periodMonths };
  }

  const slice = monthsIn(data, period);
  const periodMonths = slice.map((m) => ({
    month: m.month,
    inCents: BigInt(m.in),
    outCents: BigInt(m.out),
  }));
  const monthSet = new Set(slice.map((m) => m.month));
  const inCents = periodMonths.reduce((acc, m) => acc + m.inCents, 0n);
  const byName = new Map<string, bigint>();
  for (const row of data.categoryMonths) {
    if (!monthSet.has(row.month)) continue;
    byName.set(row.name, (byName.get(row.name) ?? 0n) + BigInt(row.cents));
  }
  const categories: RawCategory[] = [...byName.entries()].map(
    ([name, cents]) => ({
      name,
      cents,
      prevCents: null,
    }),
  );
  return { inCents, categories, periodMonths };
}

export function buildMoneyFlowSankey(args: {
  data: InsightsWire;
  period: SankeyPeriod;
  incomeMode?: SankeyIncomeMode;
  colorByName: Map<string, number | null>;
  money: Money;
  maxCategories?: number;
  expand?: {
    nodeId: string;
    monthSpends?: readonly CategorySpendSlice[];
    maxSubItems?: number;
  };
}): MoneyFlowSankeyModel {
  const { data, period, colorByName, money, expand } = args;
  const maxCategories = args.maxCategories ?? 6;
  const { inCents, categories, periodMonths } = extractPeriodData(data, period);

  const positive = categories
    .filter((c) => c.cents > 0n)
    .sort((a, b) =>
      a.cents > b.cents ? -1 : a.cents < b.cents ? 1 : a.name.localeCompare(b.name),
    );
  const refundCents = categories
    .filter((c) => c.cents < 0n)
    .reduce((acc, c) => acc + -c.cents, 0n);

  const outCents = positive.reduce((acc, c) => acc + c.cents, 0n);
  const safeIn = inCents > 0n ? inCents : 0n;
  const netCents = safeIn - outCents;
  const keptPct = safeIn > 0n ? Number((netCents * 100n) / safeIn) : null;

  let mode: MoneyFlowSankeyModel["mode"];
  if (safeIn === 0n && outCents === 0n) mode = "empty";
  else if (safeIn > 0n && outCents === 0n) mode = "income_only";
  else if (safeIn === 0n && outCents > 0n) mode = "outflow_only";
  else if (safeIn > outCents) mode = "surplus";
  else if (outCents > safeIn) mode = "deficit";
  else mode = "balanced";

  const isMultiMonth =
    period === "quarter" || period === "sem" || period === "ano";
  const effectiveIncomeMode: SankeyIncomeMode =
    isMultiMonth && args.incomeMode === "byMonth" ? "byMonth" : "total";
  const positiveMonths = periodMonths.filter((m) => m.inCents > 0n);
  const splitMonths =
    effectiveIncomeMode === "byMonth" &&
    positiveMonths.length > 0 &&
    mode !== "outflow_only" &&
    mode !== "empty";

  const detailsById: Record<string, SankeyNodeDetail> = {};
  const nodes: SankeyNodeInput[] = [];
  const links: SankeyLinkInput[] = [];

  const pushMonthlyIncomeNodes = () => {
    const multiYear =
      new Set(positiveMonths.map((m) => m.month.slice(0, 4))).size > 1;
    const totalPosIn = positiveMonths.reduce((acc, m) => acc + m.inCents, 0n);
    const denom = totalPosIn > 0n ? totalPosIn : safeIn;

    positiveMonths.forEach((m, idx) => {
      const id = `income:${m.month}`;
      const short = shortMonth(m.month) ?? m.month.slice(5, 7);
      const label = multiYear ? `${short}/${m.month.slice(2, 4)}` : short;
      const color = incomeMonthTone(idx, positiveMonths.length);
      const shareIn = pctOf(m.inCents, denom);
      const mNet = m.inCents - m.outCents;
      const mKeptPct =
        m.inCents > 0n ? Number((mNet * 100n) / m.inCents) : null;

      nodes.push({
        id,
        label,
        column: 0,
        color,
        valueLabel: money(m.inCents),
        metaLabel: shareIn !== null ? `${shareIn}%` : undefined,
      });
      detailsById[id] = {
        id,
        kind: "income_month",
        label: monthLabel(m.month),
        color,
        cents: m.inCents,
        percentOfIn: shareIn,
        percentOfOut: null,
        prevCents: null,
        monthKey: m.month,
        monthOutCents: m.outCents,
        monthNetCents: mNet,
        monthKeptPct: mKeptPct,
      };
    });
  };

  if (mode === "empty") {
    return {
      period,
      incomeMode: effectiveIncomeMode,
      mode,
      inCents: safeIn,
      outCents,
      netCents,
      keptPct,
      refundCents,
      categoryCount: 0,
      expandedLabel: null,
      expandedCount: 0,
      nodes,
      links,
      detailsById,
      reading: "Ainda não há entradas nem saídas registradas neste período.",
    };
  }

  if (mode === "income_only") {
    if (splitMonths) {
      pushMonthlyIncomeNodes();
      for (const m of positiveMonths) {
        links.push({
          id: `income:${m.month}->surplus`,
          source: `income:${m.month}`,
          target: "surplus",
          value: toReaisNumber(m.inCents),
        });
      }
    } else {
      nodes.push({
        id: "income",
        label: "Entradas",
        column: 0,
        color: "var(--ui-ok)",
        valueLabel: money(safeIn),
      });
      links.push({
        id: "income->surplus",
        source: "income",
        target: "surplus",
        value: toReaisNumber(safeIn),
      });
      detailsById.income = {
        id: "income",
        kind: "income",
        label: "Entradas",
        color: "var(--ui-ok)",
        cents: safeIn,
        percentOfIn: 100,
        percentOfOut: null,
        prevCents: null,
      };
    }

    nodes.push({
      id: "surplus",
      label: "Sobrou",
      column: 1,
      color: "var(--ui-ok)",
      valueLabel: money(safeIn),
      metaLabel: "100% livre",
    });
    detailsById.surplus = {
      id: "surplus",
      kind: "surplus",
      label: "Sobrou",
      color: "var(--ui-ok)",
      cents: safeIn,
      percentOfIn: 100,
      percentOfOut: null,
      prevCents: null,
    };
    return {
      period,
      incomeMode: effectiveIncomeMode,
      mode,
      inCents: safeIn,
      outCents,
      netCents,
      keptPct,
      refundCents,
      categoryCount: 0,
      expandedLabel: null,
      expandedCount: 0,
      nodes,
      links,
      detailsById,
      reading: `Entraram ${money(safeIn)} e ainda não houve saídas registradas neste período.`,
    };
  }

  // Não cria "Outras" para uma única categoria restante.
  const keepDirect = positive.length <= maxCategories + 1;
  const head = keepDirect ? positive : positive.slice(0, maxCategories);
  const tail = keepDirect ? [] : positive.slice(maxCategories);

  const expensesCol = mode === "outflow_only" ? 0 : 1;
  const targetCol = mode === "outflow_only" ? 1 : 2;

  if (mode !== "outflow_only") {
    if (splitMonths) {
      pushMonthlyIncomeNodes();
    } else {
      nodes.push({
        id: "income",
        label: "Entradas",
        column: 0,
        color: "var(--ui-ok)",
        valueLabel: money(safeIn),
      });
      detailsById.income = {
        id: "income",
        kind: "income",
        label: "Entradas",
        color: "var(--ui-ok)",
        cents: safeIn,
        percentOfIn: 100,
        percentOfOut: null,
        prevCents: null,
      };
    }
  }

  if (mode === "deficit") {
    const gapCents = outCents - safeIn;
    const gapPctOut = pctOf(gapCents, outCents);
    nodes.push({
      id: "deficit",
      label: "Cobertura do saldo",
      column: 0,
      color: "var(--ui-warn)",
      valueLabel: money(gapCents),
      metaLabel: gapPctOut !== null ? `${gapPctOut}% das saídas` : undefined,
      gapBefore: 10,
    });
    detailsById.deficit = {
      id: "deficit",
      kind: "deficit",
      label: "Cobertura do saldo",
      color: "var(--ui-warn)",
      cents: gapCents,
      percentOfIn: pctOf(gapCents, safeIn),
      percentOfOut: gapPctOut,
      prevCents: null,
    };
  }

  const expensesLabel = mode === "outflow_only" ? "Total de saídas" : "Saídas";
  const expensesPctIn = safeIn > 0n ? pctOf(outCents, safeIn) : null;
  nodes.push({
    id: "expenses",
    label: expensesLabel,
    column: expensesCol,
    color: "var(--ui-accent)",
    valueLabel: money(outCents),
    metaLabel: expensesPctIn !== null ? `${expensesPctIn}% das entradas` : undefined,
  });
  detailsById.expenses = {
    id: "expenses",
    kind: "expenses",
    label: expensesLabel,
    color: "var(--ui-accent)",
    cents: outCents,
    percentOfIn: expensesPctIn,
    percentOfOut: 100,
    prevCents: null,
  };

  if (mode === "surplus") {
    if (splitMonths) {
      const toExpList = allocateProportionally(
        positiveMonths.map((m) => m.inCents),
        outCents,
      );
      positiveMonths.forEach((m, idx) => {
        const toExp = toExpList[idx]!;
        const toSurplus = m.inCents - toExp;
        if (toExp > 0n) {
          links.push({
            id: `income:${m.month}->expenses`,
            source: `income:${m.month}`,
            target: "expenses",
            value: toReaisNumber(toExp),
          });
        }
        if (toSurplus > 0n) {
          links.push({
            id: `income:${m.month}->surplus`,
            source: `income:${m.month}`,
            target: "surplus",
            value: toReaisNumber(toSurplus),
          });
        }
      });
    } else {
      links.push({
        id: "income->expenses",
        source: "income",
        target: "expenses",
        value: toReaisNumber(outCents),
      });
      links.push({
        id: "income->surplus",
        source: "income",
        target: "surplus",
        value: toReaisNumber(netCents),
      });
    }
  } else if (mode === "balanced") {
    if (splitMonths) {
      for (const m of positiveMonths) {
        links.push({
          id: `income:${m.month}->expenses`,
          source: `income:${m.month}`,
          target: "expenses",
          value: toReaisNumber(m.inCents),
        });
      }
    } else {
      links.push({
        id: "income->expenses",
        source: "income",
        target: "expenses",
        value: toReaisNumber(outCents),
      });
    }
  } else if (mode === "deficit") {
    if (splitMonths) {
      for (const m of positiveMonths) {
        links.push({
          id: `income:${m.month}->expenses`,
          source: `income:${m.month}`,
          target: "expenses",
          value: toReaisNumber(m.inCents),
        });
      }
    } else {
      links.push({
        id: "income->expenses",
        source: "income",
        target: "expenses",
        value: toReaisNumber(safeIn),
      });
    }
    links.push({
      id: "deficit->expenses",
      source: "deficit",
      target: "expenses",
      value: toReaisNumber(outCents - safeIn),
    });
  }

  for (const cat of head) {
    const id = `cat:${cat.name}`;
    const color = categoryColor(cat.name, colorByName);
    const shareOut = pctOf(cat.cents, outCents);
    const shareIn = safeIn > 0n ? pctOf(cat.cents, safeIn) : null;
    nodes.push({
      id,
      label: cat.name,
      column: targetCol,
      color,
      valueLabel: money(cat.cents),
      metaLabel: shareOut !== null ? `${shareOut}%` : undefined,
      expandable: true,
      expanded: false,
    });
    links.push({
      id: `expenses->${id}`,
      source: "expenses",
      target: id,
      value: toReaisNumber(cat.cents),
    });
    detailsById[id] = {
      id,
      kind: "category",
      label: cat.name,
      color,
      cents: cat.cents,
      percentOfIn: shareIn,
      percentOfOut: shareOut,
      prevCents: cat.prevCents,
      categoryName: cat.name,
    };
  }

  let othersItems: SankeyOtherItem[] = [];
  let othersCents = 0n;
  if (tail.length > 0) {
    othersCents = tail.reduce((acc, c) => acc + c.cents, 0n);
    const shareOut = pctOf(othersCents, outCents);
    const shareIn = safeIn > 0n ? pctOf(othersCents, safeIn) : null;
    othersItems = tail.map((c) => ({
      name: c.name,
      cents: c.cents,
      percentOfOut: pctOf(c.cents, outCents) ?? 0,
      color: categoryColor(c.name, colorByName),
    }));
    nodes.push({
      id: "cat:others",
      label: "Outras",
      column: targetCol,
      color: "var(--family-cat-none)",
      valueLabel: money(othersCents),
      metaLabel: shareOut !== null ? `${shareOut}%` : undefined,
      expandable: true,
      expanded: false,
    });
    links.push({
      id: "expenses->cat:others",
      source: "expenses",
      target: "cat:others",
      value: toReaisNumber(othersCents),
    });
    detailsById["cat:others"] = {
      id: "cat:others",
      kind: "others",
      label: `Outras (${tail.length} categorias)`,
      color: "var(--family-cat-none)",
      cents: othersCents,
      percentOfIn: shareIn,
      percentOfOut: shareOut,
      prevCents: null,
      othersItems,
    };
  }

  if (mode === "surplus") {
    const surplusPctIn = pctOf(netCents, safeIn);
    nodes.push({
      id: "surplus",
      label: "Sobrou",
      column: targetCol,
      color: "var(--ui-ok)",
      valueLabel: money(netCents),
      metaLabel: surplusPctIn !== null ? `${surplusPctIn}%` : undefined,
      gapBefore: 16,
    });
    detailsById.surplus = {
      id: "surplus",
      kind: "surplus",
      label: "Sobrou",
      color: "var(--ui-ok)",
      cents: netCents,
      percentOfIn: surplusPctIn,
      percentOfOut: null,
      prevCents: null,
    };
  }

  // 2º nível dentro do Sankey: abre a coluna `targetCol + 1` para o nó expandido.
  let expandedLabel: string | null = null;
  let expandedCount = 0;

  if (expand?.nodeId === "cat:others" && othersItems.length > 0) {
    const subCol = targetCol + 1;
    const parentNode = nodes.find((n) => n.id === "cat:others");
    if (parentNode) parentNode.expanded = true;

    for (const item of othersItems) {
      const subId = `subcat:${item.name}`;
      const shareCat = pctOf(item.cents, othersCents);
      nodes.push({
        id: subId,
        label: item.name,
        column: subCol,
        color: item.color,
        valueLabel: money(item.cents),
        metaLabel: shareCat !== null ? `${shareCat}%` : undefined,
      });
      links.push({
        id: `cat:others->${subId}`,
        source: "cat:others",
        target: subId,
        value: toReaisNumber(item.cents),
      });
      detailsById[subId] = {
        id: subId,
        kind: "other_category",
        label: item.name,
        color: item.color,
        cents: item.cents,
        percentOfIn: safeIn > 0n ? pctOf(item.cents, safeIn) : null,
        percentOfOut: item.percentOfOut,
        percentOfCategory: shareCat,
        prevCents: null,
        parentCategory: "Outras",
        categoryName: item.name,
      };
    }
    expandedLabel = "Outras";
    expandedCount = othersItems.length;
  } else if (
    expand?.nodeId &&
    expand.nodeId !== "cat:others" &&
    expand.nodeId.startsWith("cat:") &&
    expand.monthSpends
  ) {
    const parentCat = head.find((c) => `cat:${c.name}` === expand.nodeId);
    if (parentCat) {
      const groupsMap = new Map<
        string,
        { label: string; cents: bigint; entries: SankeySubEntry[] }
      >();

      for (const monthSlice of expand.monthSpends) {
        for (const cat of monthSlice.categories) {
          if (cat.name !== parentCat.name) continue;
          for (const item of cat.items) {
            if (item.date > data.today) continue;
            const trimmed = item.label.trim();
            const key = trimmed.toLowerCase() || "sem-descricao";
            const displayLabel = trimmed || "Sem descrição";
            const cents = BigInt(item.cents);
            const cur = groupsMap.get(key);
            const entry: SankeySubEntry = {
              date: item.date,
              label: displayLabel,
              cents,
              confirmed: item.confirmed,
            };
            if (cur) {
              cur.cents += cents;
              cur.entries.push(entry);
            } else {
              groupsMap.set(key, {
                label: displayLabel,
                cents,
                entries: [entry],
              });
            }
          }
        }
      }

      const allGroups = [...groupsMap.values()].map((g) => ({
        ...g,
        entries: [...g.entries].sort((a, b) => b.date.localeCompare(a.date)),
      }));

      const positiveGroups = allGroups
        .filter((g) => g.cents > 0n)
        .sort((a, b) =>
          a.cents > b.cents ? -1 : a.cents < b.cents ? 1 : a.label.localeCompare(b.label),
        );
      const subRefundCents = allGroups
        .filter((g) => g.cents < 0n)
        .reduce((acc, g) => acc + -g.cents, 0n);

      if (positiveGroups.length > 0) {
        const parentNode = nodes.find((n) => n.id === expand.nodeId);
        if (parentNode) parentNode.expanded = true;

        const maxSubItems = expand.maxSubItems ?? 5;
        const keepDirectSub = positiveGroups.length <= maxSubItems + 1;
        const subHead = keepDirectSub
          ? positiveGroups
          : positiveGroups.slice(0, maxSubItems);
        const subTail = keepDirectSub ? [] : positiveGroups.slice(maxSubItems);

        const subCol = targetCol + 1;
        const catLinkValue = toReaisNumber(parentCat.cents);
        const subPosTotal = positiveGroups.reduce((acc, g) => acc + g.cents, 0n);
        const parentColor = categoryColor(parentCat.name, colorByName);

        const branchValueFor = (cents: bigint) =>
          subPosTotal === parentCat.cents
            ? toReaisNumber(cents)
            : (Number(cents) / Number(subPosTotal)) * catLinkValue;

        subHead.forEach((g, idx) => {
          const subId = `sub:${parentCat.name}:${idx}`;
          const color = subTone(parentColor, idx);
          const shareCat = pctOf(g.cents, subPosTotal);
          nodes.push({
            id: subId,
            label: g.label,
            column: subCol,
            color,
            valueLabel: money(g.cents),
            metaLabel: shareCat !== null ? `${shareCat}%` : undefined,
          });
          links.push({
            id: `${expand.nodeId}->${subId}`,
            source: expand.nodeId,
            target: subId,
            value: branchValueFor(g.cents),
          });
          detailsById[subId] = {
            id: subId,
            kind: "subitem",
            label: g.label,
            color,
            cents: g.cents,
            percentOfIn: safeIn > 0n ? pctOf(g.cents, safeIn) : null,
            percentOfOut: pctOf(g.cents, outCents),
            percentOfCategory: shareCat,
            prevCents: null,
            parentCategory: parentCat.name,
            count: g.entries.length,
            avgCents: g.cents / BigInt(g.entries.length),
            entries: g.entries,
            subRefundCents,
          };
        });

        if (subTail.length > 0) {
          const subOthersCents = subTail.reduce((acc, g) => acc + g.cents, 0n);
          const subId = `sub:${parentCat.name}:others`;
          const color = `color-mix(in srgb, ${parentColor} 36%, var(--family-cat-none))`;
          const shareCat = pctOf(subOthersCents, subPosTotal);
          const othersSubGroups: SankeySubGroup[] = subTail.map((g) => ({
            label: g.label,
            cents: g.cents,
            count: g.entries.length,
            percentOfCategory: pctOf(g.cents, subPosTotal) ?? 0,
            entries: g.entries,
          }));

          nodes.push({
            id: subId,
            label: `Outros (${subTail.length})`,
            column: subCol,
            color,
            valueLabel: money(subOthersCents),
            metaLabel: shareCat !== null ? `${shareCat}%` : undefined,
          });
          links.push({
            id: `${expand.nodeId}->${subId}`,
            source: expand.nodeId,
            target: subId,
            value: branchValueFor(subOthersCents),
          });
          detailsById[subId] = {
            id: subId,
            kind: "subother",
            label: `Outros em ${parentCat.name} (${subTail.length})`,
            color,
            cents: subOthersCents,
            percentOfIn: safeIn > 0n ? pctOf(subOthersCents, safeIn) : null,
            percentOfOut: pctOf(subOthersCents, outCents),
            percentOfCategory: shareCat,
            prevCents: null,
            parentCategory: parentCat.name,
            count: subTail.reduce((acc, g) => acc + g.entries.length, 0),
            othersSubGroups,
            subRefundCents,
          };
        }

        expandedLabel = parentCat.name;
        expandedCount = subHead.length + (subTail.length > 0 ? 1 : 0);
      }
    }
  }

  const readingParts: string[] = [];
  if (positive.length >= 2) {
    const top1 = positive[0]!;
    const top2 = positive[1]!;
    const top2Sum = top1.cents + top2.cents;
    const top2Pct = pctOf(top2Sum, outCents) ?? 0;
    readingParts.push(
      `${top1.name} e ${top2.name} concentram ${top2Pct}% das saídas (${money(top2Sum)}).`,
    );
  } else if (positive.length === 1) {
    const top1 = positive[0]!;
    readingParts.push(
      `${top1.name} responde por 100% das saídas (${money(top1.cents)}).`,
    );
  }

  if (mode === "surplus") {
    readingParts.push(
      `Sobrou ${money(netCents)} (${pctOf(netCents, safeIn)}% do que entrou).`,
    );
  } else if (mode === "deficit") {
    readingParts.push(
      `As saídas ficaram ${money(-netCents)} acima das entradas do período.`,
    );
  } else if (mode === "balanced") {
    readingParts.push("Tudo o que entrou cobriu exatamente as saídas do período.");
  } else if (mode === "outflow_only") {
    readingParts.push(
      "Nenhuma entrada registrada neste período — mostrando só para onde foram as saídas.",
    );
  }

  return {
    period,
    incomeMode: effectiveIncomeMode,
    mode,
    inCents: safeIn,
    outCents,
    netCents,
    keptPct,
    refundCents,
    categoryCount: positive.length,
    expandedLabel,
    expandedCount,
    nodes,
    links,
    detailsById,
    reading: readingParts.join(" "),
  };
}
