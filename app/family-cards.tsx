"use client";
import { useCallback, useState } from "react";
import { cardOverview } from "../src/domain/card-overview";
import { formatted } from "../src/domain/format.ts";
import { Panel } from "./ds/panel";
import { CardRow } from "./family-cards-row.tsx";
import { CardsSummaryBar } from "./family-cards-summary-bar.tsx";
import {
  useCardProjection,
  useRevealCardFromHash,
} from "./family-cards-hooks.ts";
import {
  resolveCardBills,
  summaryView,
  type Cards,
  type Money,
} from "./family-cards-model.ts";
export function CardsPanel({
  cards,
  month,
  hidden,
  onReview,
  onRefresh,
  reader = false,
}: {
  cards: Cards;
  month: string;
  hidden: boolean;
  onReview: (account: string) => void;
  onRefresh: () => Promise<void>;
  reader?: boolean;
}) {
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const overview = cardOverview(cards);
  const projection = useCardProjection(month);
  useRevealCardFromHash(
    cards,
    useCallback((id: string) => setExpandedCard(id), []),
  );
  const money: Money = (v) =>
    hidden ? "••••" : v === null ? "Não informado" : formatted(v, "BRL");
  if (!cards.length) return null;
  const rowById = new Map(overview.rows.map((r) => [r.id, r]));
  const totalLabel =
    overview.unknown === cards.length
      ? "A conferir"
      : money(overview.total_cents);
  return (
    <div role="region" aria-label="Compras e faturas do cartão" className="credit-overview flex flex-col gap-3">
      <Panel
        title="Cartões do mês"
        meta={totalLabel}
        className="mb-0"
      >
      <CardsSummaryBar
        rows={overview.rows}
        hidden={hidden}
        hasEstimates={overview.hasEstimates}
        unknown={overview.unknown}
      />
      {cards.map((c, i) => (
        <CardRow
          key={c.id}
          card={c}
          colorIndex={i}
          summary={summaryView(rowById.get(c.id)!, money)}
          open={expandedCard === c.id}
          onToggle={() =>
            setExpandedCard((old) => (old === c.id ? null : c.id))
          }
          bills={resolveCardBills(c, projection, month, money)}
          money={money}
          hidden={hidden}
          month={month}
          reader={reader}
          onReview={onReview}
          onRefresh={onRefresh}
        />
      ))}
      </Panel>
    </div>
  );
}
