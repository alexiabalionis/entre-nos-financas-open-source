"use client";
import { useMemo, useState } from "react";
import type { InsightsWire } from "../../src/server/insights.ts";
import { Button } from "../ds/button.tsx";
import { Panel } from "../ds/panel.tsx";
import { SankeyChart } from "../ds/sankey-chart.tsx";
import { StatusChip } from "../ds/status-chip.tsx";
import { useCategorySpendMonths } from "../hooks/use-category-spend.ts";
import { ddmm } from "../month/format.ts";
import { ChoiceChips } from "./choice-chips.tsx";
import { buildCategoryHistory } from "./habits-model.ts";
import { anchorCopy, type CategoryPeriod, type Money } from "./model.ts";
import {
  buildMoneyFlowSankey,
  monthsForSankeyPeriod,
  type SankeyIncomeMode,
  type SankeyPeriod,
} from "./sankey-model.ts";

const INCOME_MODES = [
  ["total", "Total"],
  ["byMonth", "Por mês"],
] as const;

export function MoneyFlowSankeyPanel({
  data,
  hidden,
  money,
  colorByName,
  onAskJudite,
  onInspectCategory,
}: {
  data: InsightsWire;
  hidden: boolean;
  money: Money;
  colorByName: Map<string, number | null>;
  onAskJudite: (prompt: string) => void;
  onInspectCategory?: (categoryName: string, period: CategoryPeriod) => void;
}) {
  const [period, setPeriod] = useState<SankeyPeriod>("month");
  const [incomeMode, setIncomeMode] = useState<SankeyIncomeMode>("total");
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAllEntries, setShowAllEntries] = useState(false);

  const isMultiMonth =
    period === "quarter" || period === "sem" || period === "ano";
  const effectiveIncomeMode: SankeyIncomeMode = isMultiMonth
    ? incomeMode
    : "total";

  const copy = anchorCopy(data);
  const periods = [
    ["month", copy.month],
    ["lastMonth", copy.lastMonth],
    ["quarter", "3 meses"],
    ["sem", "6 meses"],
    ["ano", "Ano"],
  ] as const;

  const periodCaption: Record<SankeyPeriod, string> = {
    month: data.current ? "este mês até hoje" : `${copy.month.toLowerCase()} inteiro`,
    lastMonth: copy.lastMonthSub,
    quarter: copy.quarterSub,
    sem: "últimos 6 meses",
    ano: "últimos 12 meses",
  };

  const expandedCategoryName =
    expandedNodeId &&
    expandedNodeId.startsWith("cat:") &&
    expandedNodeId !== "cat:others"
      ? expandedNodeId.slice(4)
      : null;

  const monthsNeeded = useMemo(
    () => (expandedCategoryName ? monthsForSankeyPeriod(data, period) : []),
    [data, period, expandedCategoryName],
  );

  const spendMonths = useCategorySpendMonths(
    monthsNeeded,
    !hidden && expandedCategoryName !== null,
  );

  const expandArg = useMemo(() => {
    if (!expandedNodeId) return undefined;
    if (expandedNodeId === "cat:others") return { nodeId: "cat:others" };
    if (spendMonths.ready) {
      return { nodeId: expandedNodeId, monthSpends: spendMonths.data };
    }
    return undefined;
  }, [expandedNodeId, spendMonths.ready, spendMonths.data]);

  const model = useMemo(
    () =>
      hidden
        ? null
        : buildMoneyFlowSankey({
            data,
            period,
            incomeMode: effectiveIncomeMode,
            colorByName,
            money,
            expand: expandArg,
          }),
    [data, period, effectiveIncomeMode, colorByName, money, hidden, expandArg],
  );

  if (hidden || !model) {
    return (
      <Panel title="Fluxo do dinheiro">
        <p className="m-0 text-sm text-muted">
          Valores ocultos — mostre os valores no topo para acompanhar o fluxo do dinheiro.
        </p>
      </Panel>
    );
  }

  const handleSelectNode = (id: string | null) => {
    setShowAllEntries(false);
    if (id === null) {
      setExpandedNodeId(null);
      setSelectedId(null);
      return;
    }
    if (id.startsWith("cat:")) {
      if (expandedNodeId === id && selectedId === id) {
        setExpandedNodeId(null);
        setSelectedId(null);
      } else {
        setExpandedNodeId(id);
        setSelectedId(id);
      }
      return;
    }
    if (id.startsWith("sub:") || id.startsWith("subcat:")) {
      setSelectedId(id);
      return;
    }
    setExpandedNodeId(null);
    setSelectedId((cur) => (cur === id ? null : id));
  };

  const expandedDetail =
    expandedNodeId && Object.hasOwn(model.detailsById, expandedNodeId)
      ? model.detailsById[expandedNodeId]!
      : null;
  const expandedTitle =
    expandedDetail?.label ?? expandedCategoryName ?? "Outras";
  const expandedColor = expandedDetail?.color ?? "var(--ui-accent)";

  const selectedDetail =
    selectedId && Object.hasOwn(model.detailsById, selectedId)
      ? model.detailsById[selectedId]!
      : null;

  const targetCategoryPeriod: CategoryPeriod =
    period === "lastMonth"
      ? "lastMonth"
      : period === "quarter"
        ? "quarter"
        : "month";

  const historyTargetName =
    selectedDetail &&
    (selectedDetail.kind === "category" ||
      selectedDetail.kind === "other_category") &&
    selectedDetail.categoryName
      ? selectedDetail.categoryName
      : null;

  const selectedHistory = historyTargetName
    ? buildCategoryHistory(data, historyTargetName, 6)
    : null;

  const prevDelta =
    selectedDetail?.kind === "category" &&
    period === "month" &&
    selectedDetail.prevCents !== null
      ? selectedDetail.cents - selectedDetail.prevCents
      : null;

  const fixedCents = BigInt(data.fixed.fixed);
  const everydayCents = BigInt(data.fixed.everyday);

  const inspectTargetName =
    selectedDetail?.kind === "subitem" || selectedDetail?.kind === "subother"
      ? (selectedDetail.parentCategory ?? null)
      : (selectedDetail?.categoryName ?? null);

  const subEntries = selectedDetail?.entries ?? [];
  const visibleEntries = showAllEntries ? subEntries : subEntries.slice(0, 6);

  const juditePrompt = selectedDetail
    ? selectedDetail.kind === "income"
      ? `No recorte selecionado (${periodCaption[period]}), nossas entradas somaram ${money(selectedDetail.cents)}. Como distribuir melhor esse valor nos próximos meses?`
      : selectedDetail.kind === "income_month"
        ? `Em ${selectedDetail.label}, entraram ${money(selectedDetail.cents)}, saíram ${money(selectedDetail.monthOutCents ?? 0n)} e ${(selectedDetail.monthNetCents ?? 0n) >= 0n ? `sobraram ${money(selectedDetail.monthNetCents ?? 0n)}` : `faltaram ${money(-(selectedDetail.monthNetCents ?? 0n))}`}. O que esse mês mostra sobre nosso ritmo?`
        : selectedDetail.kind === "surplus"
        ? `Sobraram ${money(selectedDetail.cents)} (${selectedDetail.percentOfIn ?? 0}% das entradas) em ${periodCaption[period]}. Qual é o melhor destino para essa sobra?`
        : selectedDetail.kind === "deficit"
          ? `Em ${periodCaption[period]}, saíram ${money(selectedDetail.cents)} além das entradas. Onde vale ajustar primeiro?`
          : selectedDetail.kind === "category" ||
              selectedDetail.kind === "other_category"
            ? `Gastamos ${money(selectedDetail.cents)} em ${selectedDetail.label} (${selectedDetail.percentOfOut ?? 0}% das saídas) em ${periodCaption[period]}. Esse peso está saudável?`
            : selectedDetail.kind === "subitem"
              ? `Gastamos ${money(selectedDetail.cents)} em ${selectedDetail.label} dentro de ${selectedDetail.parentCategory ?? "despesas"} (${selectedDetail.count ?? 0} lançamentos em ${periodCaption[period]}). Vale revisar esse hábito?`
              : selectedDetail.kind === "subother"
                ? `Os ${selectedDetail.label} somaram ${money(selectedDetail.cents)} em ${periodCaption[period]}. O que pesa mais ali?`
                : `No recorte ${periodCaption[period]}, ${selectedDetail.label} somaram ${money(selectedDetail.cents)}. O que merece atenção aqui?`
    : `No fluxo de ${periodCaption[period]}, entraram ${money(model.inCents)} e saíram ${money(model.outCents)}. O que chama mais atenção nessa distribuição?`;

  return (
    <Panel
      title="Fluxo do dinheiro"
      meta={
        model.categoryCount > 0
          ? `${model.categoryCount} ${model.categoryCount === 1 ? "categoria" : "categorias"}`
          : undefined
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-xs text-muted">{periodCaption[period]}</p>
        <ChoiceChips
          label="Período do fluxo"
          options={periods}
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setExpandedNodeId(null);
            setSelectedId(null);
            setShowAllEntries(false);
          }}
        />
      </div>

      {isMultiMonth && model.mode !== "empty" && model.inCents > 0n && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">Entradas no fluxo</span>
          <ChoiceChips
            label="Agrupamento das entradas"
            options={INCOME_MODES}
            value={incomeMode}
            onChange={(next) => {
              setIncomeMode(next);
              setSelectedId((cur) => (cur?.startsWith("income") ? null : cur));
            }}
          />
        </div>
      )}

      {model.mode !== "empty" && (
        <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-border bg-surface-2/40 p-3">
          <div className="min-w-0">
            <span className="block text-[0.6875rem] font-medium uppercase tracking-wide text-muted">
              Entrou
            </span>
            <span className="mt-0.5 block truncate font-numeric text-sm font-semibold tabular-nums text-ok">
              {money(model.inCents)}
            </span>
          </div>
          <div className="min-w-0">
            <span className="block text-[0.6875rem] font-medium uppercase tracking-wide text-muted">
              Saiu
            </span>
            <span className="mt-0.5 block truncate font-numeric text-sm font-semibold tabular-nums text-ink">
              {money(model.outCents)}
            </span>
          </div>
          <div className="min-w-0">
            <span className="block text-[0.6875rem] font-medium uppercase tracking-wide text-muted">
              {model.netCents >= 0n ? "Sobrou" : "Faltou"}
            </span>
            <span
              className={`mt-0.5 block truncate font-numeric text-sm font-semibold tabular-nums ${
                model.netCents < 0n ? "text-warn" : "text-ok"
              }`}
            >
              {money(model.netCents >= 0n ? model.netCents : -model.netCents)}
              {model.keptPct !== null ? ` (${model.keptPct}%)` : ""}
            </span>
          </div>
        </div>
      )}

      {expandedNodeId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/50 px-3 py-2 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: expandedColor }}
            />
            <span className="font-medium text-ink">
              Nível aberto: {expandedTitle}
            </span>
            {expandedCategoryName &&
            spendMonths.loading &&
            !spendMonths.ready ? (
              <span className="text-muted">Carregando compras…</span>
            ) : expandedCategoryName &&
              spendMonths.error &&
              !spendMonths.ready ? (
              <span className="inline-flex items-center gap-1.5 text-danger">
                <span>{spendMonths.error}</span>
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={spendMonths.reload}
                >
                  Tentar novamente
                </Button>
              </span>
            ) : model.expandedCount > 0 ? (
              <span className="font-numeric tabular-nums text-muted">
                · {model.expandedCount}{" "}
                {model.expandedCount === 1 ? "item" : "itens"} no fluxo
              </span>
            ) : expandedCategoryName && spendMonths.ready ? (
              <span className="text-muted">
                · Sem compras individuais detalhadas neste recorte.
              </span>
            ) : null}
          </div>
          <Button
            variant="quiet"
            size="sm"
            onClick={() => {
              setExpandedNodeId(null);
              setSelectedId(null);
              setShowAllEntries(false);
            }}
          >
            Fechar nível
          </Button>
        </div>
      )}

      <SankeyChart
        nodes={model.nodes}
        links={model.links}
        selectedNodeId={selectedId}
        onSelectNode={handleSelectNode}
        ariaLabel={`Fluxo do dinheiro em ${periodCaption[period]}: entradas de ${money(model.inCents)} e saídas de ${money(model.outCents)}`}
        emptyText="Ainda não há entradas nem saídas registradas neste período."
      />

      {model.mode === "outflow_only" && (
        <p className="m-0 text-xs text-muted">
          Sem entradas registradas neste recorte — mostrando apenas a distribuição das saídas.
        </p>
      )}

      {model.refundCents > 0n && (
        <p className="m-0 text-xs text-muted">
          Estornos líquidos de {money(model.refundCents)} não aparecem como faixas de saída.
        </p>
      )}

      {selectedDetail ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-2/40 p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-block size-3 shrink-0 rounded-sm"
                style={{ backgroundColor: selectedDetail.color }}
              />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-ink">
                  {selectedDetail.label}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-numeric text-xs tabular-nums text-muted">
                  <span className="font-semibold text-ink-2">
                    {money(selectedDetail.cents)}
                  </span>
                  {selectedDetail.percentOfCategory !== null &&
                    selectedDetail.percentOfCategory !== undefined &&
                    selectedDetail.parentCategory && (
                      <span>
                        · {selectedDetail.percentOfCategory}% de{" "}
                        {selectedDetail.parentCategory}
                      </span>
                    )}
                  {selectedDetail.percentOfOut !== null && (
                    <span>· {selectedDetail.percentOfOut}% das saídas</span>
                  )}
                  {selectedDetail.percentOfIn !== null && (
                    <span>· {selectedDetail.percentOfIn}% das entradas</span>
                  )}
                </div>
              </div>
            </div>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                setSelectedId(null);
                setShowAllEntries(false);
              }}
            >
              Fechar
            </Button>
          </div>

          {(selectedDetail.kind === "category" ||
            selectedDetail.kind === "other_category") && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              {prevDelta !== null && (
                <span>
                  Vs. {copy.prevReading}:{" "}
                  <strong
                    className={`font-numeric font-semibold tabular-nums ${
                      prevDelta > 0n
                        ? "text-warn"
                        : prevDelta < 0n
                          ? "text-ok"
                          : "text-ink"
                    }`}
                  >
                    {prevDelta > 0n
                      ? `+${money(prevDelta)}`
                      : prevDelta < 0n
                        ? `-${money(-prevDelta)}`
                        : "igual"}
                  </strong>
                </span>
              )}
              {selectedHistory && selectedHistory.closedAvgCents > 0n && (
                <span>
                  Média fechada (6 meses):{" "}
                  <strong className="font-numeric font-semibold tabular-nums text-ink">
                    {money(selectedHistory.closedAvgCents)}/mês
                  </strong>
                </span>
              )}
            </div>
          )}

          {selectedDetail.kind === "subitem" && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                {selectedDetail.count !== undefined && (
                  <span className="font-numeric tabular-nums">
                    {selectedDetail.count}{" "}
                    {selectedDetail.count === 1 ? "lançamento" : "lançamentos"}
                  </span>
                )}
                {selectedDetail.avgCents !== undefined && (
                  <span className="font-numeric tabular-nums">
                    · ticket médio{" "}
                    <strong className="font-semibold text-ink">
                      {money(selectedDetail.avgCents)}
                    </strong>
                  </span>
                )}
              </div>

              {visibleEntries.length > 0 && (
                <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-surface px-3 py-1">
                  {visibleEntries.map((entry, idx) => (
                    <div
                      key={`${entry.date}-${idx}`}
                      className="flex items-center justify-between gap-2 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 font-numeric tabular-nums text-muted">
                          {ddmm(entry.date)}
                        </span>
                        <span className="truncate font-medium text-ink">
                          {entry.label}
                        </span>
                        {!entry.confirmed && (
                          <StatusChip tone="warn" label="Pendente" />
                        )}
                      </div>
                      <span className="shrink-0 font-numeric font-semibold tabular-nums text-ink">
                        {money(entry.cents)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {subEntries.length > 6 && (
                <div>
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => setShowAllEntries((v) => !v)}
                  >
                    {showAllEntries
                      ? "Mostrar menos"
                      : `Ver todos (${subEntries.length})`}
                  </Button>
                </div>
              )}
            </div>
          )}

          {selectedDetail.kind === "subother" &&
            selectedDetail.othersSubGroups && (
              <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-surface px-3 py-1">
                {selectedDetail.othersSubGroups.map((group) => (
                  <div
                    key={group.label}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-ink">
                        {group.label}
                      </span>
                      <span className="shrink-0 font-numeric tabular-nums text-muted">
                        {group.count}x · {group.percentOfCategory}%
                      </span>
                    </span>
                    <span className="shrink-0 font-numeric font-semibold tabular-nums text-ink">
                      {money(group.cents)}
                    </span>
                  </div>
                ))}
              </div>
            )}

          {selectedDetail.subRefundCents !== undefined &&
            selectedDetail.subRefundCents > 0n && (
              <p className="m-0 text-[0.6875rem] text-muted">
                Estornos de {money(selectedDetail.subRefundCents)} nesta categoria não entram como faixas de saída.
              </p>
            )}

          {selectedDetail.kind === "income_month" &&
            selectedDetail.monthOutCents !== undefined &&
            selectedDetail.monthNetCents !== undefined && (
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <span className="block text-muted">Entrou</span>
                  <span className="mt-0.5 block truncate font-numeric font-semibold tabular-nums text-ok">
                    {money(selectedDetail.cents)}
                  </span>
                </div>
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <span className="block text-muted">Saiu</span>
                  <span className="mt-0.5 block truncate font-numeric font-semibold tabular-nums text-ink">
                    {money(selectedDetail.monthOutCents)}
                  </span>
                </div>
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <span className="block text-muted">
                    {selectedDetail.monthNetCents >= 0n ? "Sobrou" : "Faltou"}
                  </span>
                  <span
                    className={`mt-0.5 block truncate font-numeric font-semibold tabular-nums ${
                      selectedDetail.monthNetCents < 0n
                        ? "text-warn"
                        : "text-ok"
                    }`}
                  >
                    {money(
                      selectedDetail.monthNetCents >= 0n
                        ? selectedDetail.monthNetCents
                        : -selectedDetail.monthNetCents,
                    )}
                    {selectedDetail.monthKeptPct !== null &&
                    selectedDetail.monthKeptPct !== undefined
                      ? ` (${selectedDetail.monthKeptPct}%)`
                      : ""}
                  </span>
                </div>
              </div>
            )}

          {selectedDetail.kind === "expenses" && period === "month" && (
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-border bg-surface px-3 py-2">
                <span className="block text-muted">Contas fixas</span>
                <span className="mt-0.5 block font-numeric font-semibold tabular-nums text-ink">
                  {money(fixedCents > 0n ? fixedCents : 0n)}
                </span>
              </div>
              <div className="rounded-lg border border-border bg-surface px-3 py-2">
                <span className="block text-muted">Dia a dia</span>
                <span className="mt-0.5 block font-numeric font-semibold tabular-nums text-ink">
                  {money(everydayCents > 0n ? everydayCents : 0n)}
                </span>
              </div>
            </div>
          )}

          {selectedDetail.kind === "others" && selectedDetail.othersItems && (
            <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-surface px-3 py-1">
              {selectedDetail.othersItems.map((item) =>
                onInspectCategory ? (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() =>
                      onInspectCategory(item.name, targetCategoryPeriod)
                    }
                    className="ui-reset-btn flex w-full cursor-pointer items-center justify-between gap-2 py-2 text-left text-xs transition-colors hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="inline-block size-2.5 shrink-0 rounded-sm"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate font-medium text-ink">
                        {item.name}
                      </span>
                      <span className="shrink-0 font-numeric tabular-nums text-muted">
                        {item.percentOfOut}%
                      </span>
                    </span>
                    <span className="shrink-0 font-numeric font-semibold tabular-nums text-ink">
                      {money(item.cents)}
                    </span>
                  </button>
                ) : (
                  <div
                    key={item.name}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="inline-block size-2.5 shrink-0 rounded-sm"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate font-medium text-ink">
                        {item.name}
                      </span>
                      <span className="shrink-0 font-numeric tabular-nums text-muted">
                        {item.percentOfOut}%
                      </span>
                    </span>
                    <span className="shrink-0 font-numeric font-semibold tabular-nums text-ink">
                      {money(item.cents)}
                    </span>
                  </div>
                ),
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
            <div>
              {inspectTargetName && onInspectCategory && (
                <Button
                  variant="quiet"
                  size="sm"
                  icon="right"
                  onClick={() =>
                    onInspectCategory(inspectTargetName, targetCategoryPeriod)
                  }
                >
                  Ver compras em {inspectTargetName}
                </Button>
              )}
            </div>
            <Button
              variant="quiet"
              size="sm"
              icon="sparkle"
              onClick={() => onAskJudite(juditePrompt)}
            >
              Perguntar à Judite
            </Button>
          </div>
        </div>
      ) : (
        model.mode !== "empty" && (
          <div className="flex flex-col gap-1">
            <p className="m-0 text-xs text-muted">
              Toque em uma categoria para abrir o detalhamento dentro do próprio fluxo.
            </p>
            {model.reading && (
              <p className="m-0 text-[0.875rem] leading-relaxed text-ink-2">
                <strong className="font-semibold text-ink">{model.reading}</strong>
              </p>
            )}
          </div>
        )
      )}
    </Panel>
  );
}
