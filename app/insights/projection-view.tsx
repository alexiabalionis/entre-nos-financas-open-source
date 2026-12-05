"use client";
// Hábitos > Projeção e faturas: saldo futuro, mês a mês, fatura do cartão,
// base dos números e alertas de gasto. Usa o mesmo rascunho do Planos.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { maskMoney } from "../lib/cents.ts";
import { useSession } from "../session/session-context";
import { Button } from "../ds/index.ts";
import { FlatPanelsProvider, Panel } from "../ds/panel.tsx";
import { CardBillChart } from "../future/card-bill-chart.tsx";
import { FutureProvider, useFutureContext } from "../future/future-context.tsx";
import { FutureScope } from "../future/future-scope.tsx";
import { Headline } from "../future/headline.tsx";
import { MathReceiptSheet, type ReceiptKind } from "../future/math-receipt-sheet.tsx";
import { MonthStations } from "../future/month-stations.tsx";
import { Premises } from "../future/premises.tsx";
import { useDismissed } from "../future/use-dismissed.ts";
import { useFuture } from "../future/use-future.ts";
import { isCurrentMonthTail } from "../future/view-model.ts";
import type { Decision } from "../../src/domain/future-months.ts";

const STATIONS_ID = "habitos-mes-a-mes";
const ALERTS_SHOWN = 4;

const isHabitAlert = (d: Decision) =>
  d.id === "tight" || d.id === "over" || d.id.startsWith("budget-") || d.id.startsWith("rise-");

const urgent = (d: Decision) => (d.id === "tight" || d.id === "over" ? 0 : 1);

export function ProjectionView({ hidden }: { hidden: boolean }) {
  const session = useSession();
  const store = useFuture();
  return (
    <FutureScope>
      <FutureProvider value={store} hidden={hidden} reader={session.reader}>
        <ProjectionBody reload={store.reload} />
      </FutureProvider>
    </FutureScope>
  );
}

function ProjectionBody({ reload }: { reload: () => Promise<void> }) {
  const f = useFutureContext();
  const router = useRouter();
  const [receipt, setReceipt] = useState<ReceiptKind>(null);
  const [scrollToken, setScrollToken] = useState(0);

  const inspectMonth = (index: number) => {
    if (index >= 0) f.select(index);
    setScrollToken((t) => t + 1);
  };

  useEffect(() => {
    if (scrollToken === 0) return;
    const frame = requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById(STATIONS_ID)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollToken]);

  if (f.status === "error")
    return (
      <div className="fut-screen flex flex-col gap-5">
        <Headline />
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/25 bg-danger-bg px-4 py-3 text-sm font-medium text-danger"
        >
          <span>Não deu para montar o futuro agora.</span>
          <Button variant="quiet" size="sm" onClick={() => void reload()}>
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  if (!f.input)
    return (
      <div className="fut-screen flex flex-col gap-5" aria-busy="true">
        <Headline />
      </div>
    );

  return (
    <div className="fut-screen flex flex-col gap-6">
      <Headline onInspectMonth={inspectMonth} onOpenReceipt={setReceipt} />
      <HabitAlerts onInspectMonth={inspectMonth} />
      <FlatPanelsProvider>
        <div id={STATIONS_ID} className="scroll-mt-6">
          <MonthStations />
        </div>
        <CardBillChart />
        <Premises />
      </FlatPanelsProvider>
      <MathReceiptSheet
        kind={receipt}
        onClose={() => setReceipt(null)}
        onInspectMonth={inspectMonth}
        onPlanGoal={(goalId) => router.push(`/copiloto?aba=simular&goal=${encodeURIComponent(goalId)}`)}
      />
    </div>
  );
}

/** Avisos de caixa e de categoria. As decisões do plano (reserva, aporte) ficam em Planos. */
function HabitAlerts({ onInspectMonth }: { onInspectMonth: (index: number) => void }) {
  const f = useFutureContext();
  const dismissed = useDismissed(!f.reader);
  const [showAll, setShowAll] = useState(false);
  const result = f.draft ?? f.base;
  const input = f.draftInput ?? f.input;
  if (!result || !input) return null;

  const rows = result.rows.slice(0, f.months);
  const tail0 = isCurrentMonthTail(input, rows[0]);
  const realRows = tail0 ? rows.slice(1) : rows;
  const realTightRow = realRows.find((r) => r.free < 0n);
  const dip = realRows.find((r) => r.cash.low.cents < 0n && r.free >= 0n);
  // A manchete já lidera com este aperto: não repete aqui.
  const heroLeadsTight =
    !!realTightRow && !(dip && !realRows.some((r) => r.free < 0n && r.month <= dip.month));
  const tightIndex = realTightRow ? rows.indexOf(realTightRow) : -1;

  const alerts = result.decisions
    .filter((d) => isHabitAlert(d) && !dismissed.hidden(d))
    .filter((d) => !(d.id === "tight" && (tail0 || heroLeadsTight)))
    .sort((a, b) => {
      if (urgent(a) !== urgent(b)) return urgent(a) - urgent(b);
      const ma = a.metric ?? 0n;
      const mb = b.metric ?? 0n;
      return mb > ma ? 1 : mb < ma ? -1 : 0;
    });
  if (alerts.length === 0) return null;

  const shown = showAll ? alerts : alerts.slice(0, ALERTS_SHOWN);
  const money = (s: string) => maskMoney(s, f.hidden);

  return (
    <Panel title="Alertas do mês e do caixa" className="mb-0">
      <ul className="m-0 flex list-none flex-col p-0">
        {shown.map((d) => (
          <li
            key={d.id}
            className="flex flex-col gap-2 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4"
          >
            <div className="grid min-w-0 flex-1 gap-0.5">
              <p className="m-0 text-sm font-semibold leading-snug text-ink">{money(d.title)}</p>
              <p className="m-0 text-[0.8125rem] leading-snug text-muted">{money(d.impact)}</p>
            </div>
            {d.link ? (
              <Link
                href={d.link.href}
                className="inline-flex min-h-[34px] shrink-0 items-center justify-center rounded-full border border-border bg-surface px-3 text-[0.8125rem] font-medium text-ink no-underline transition-colors hover:border-border-strong hover:bg-surface-2"
              >
                {d.link.label}
              </Link>
            ) : tightIndex >= 0 ? (
              <Button variant="secondary" size="sm" icon="calendar" onClick={() => onInspectMonth(tightIndex)}>
                Ver mês a mês
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {alerts.length > ALERTS_SHOWN ? (
        <div className="mt-3 border-t border-border pt-3">
          <Button variant="text" size="sm" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Mostrar menos" : `Ver mais ${alerts.length - ALERTS_SHOWN} alertas`}
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
