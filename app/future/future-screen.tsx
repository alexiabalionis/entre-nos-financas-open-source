"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { Decision, FutureInput } from "../../src/domain/future-months.ts";
import { formatCents, maskMoney } from "../lib/cents.ts";
import { Button, Icon, type IconName } from "../ds/index.ts";
import { Panel } from "../ds/panel.tsx";
import { FutureProvider, useFutureContext } from "./future-context.tsx";
import { FutureDraftBar } from "./future-draft-bar.tsx";
import { GoalLanes } from "./goal-lanes.tsx";
import { Headline } from "./headline.tsx";
import { HorizonSwitch } from "./horizon-switch.tsx";
import { MathReceiptSheet, type ReceiptKind } from "./math-receipt-sheet.tsx";
import { ReservesSection } from "./reserves-section.tsx";
import { Simulator, type SimulatorIntent } from "./simulator.tsx";
import { useDismissed } from "./use-dismissed.ts";
import { useFuture } from "./use-future.ts";
import { horizonSnapshot } from "./view-model.ts";

export type FutureMode = "ver" | "simular";
export type { SimulatorIntent };

const HABITS_PROJECTION = "/panorama?ver=projection";

/**
 * Tela do Futuro em dois modos que dividem o mesmo rascunho: "ver" (manchete,
 * atenção agora, reservas/metas e objetivos no tempo) e "simular" (split 2
 * colunas no desktop, bottom sheet no celular). O pedido para abrir o Simular
 * numa pergunta (`simIntent`) pode vir de fora (controlado) ou ficar aqui dentro.
 */
export function FutureScreen({
  hidden,
  reader,
  mode = "ver",
  onMode,
  simIntent,
  onSimIntent,
}: {
  hidden: boolean;
  reader: boolean;
  mode?: FutureMode;
  onMode?: (m: FutureMode) => void;
  simIntent?: SimulatorIntent | null;
  onSimIntent?: (intent: SimulatorIntent | null) => void;
}) {
  const store = useFuture();
  const [ownIntent, setOwnIntent] = useState<SimulatorIntent | null>(null);
  const controlled = simIntent !== undefined;
  // Link vindo de Hábitos (?aba=simular&goal=<id>): abre o Simular já no objetivo.
  useEffect(() => {
    const url = new URL(window.location.href);
    const goalId = url.searchParams.get("goal");
    if (!goalId) return;
    // O pedido vale uma vez só: sai da URL para não reabrir o objetivo ao recarregar.
    url.searchParams.delete("goal");
    history.replaceState(history.state, "", url);
    if (!controlled) setOwnIntent({ kind: "goal", goalId });
  }, [controlled]);
  const intent = controlled ? simIntent : ownIntent;
  const setIntent = useCallback(
    (next: SimulatorIntent | null) => {
      if (!controlled) setOwnIntent(next);
      onSimIntent?.(next);
    },
    [controlled, onSimIntent],
  );
  return (
    <FutureProvider value={store} hidden={hidden} reader={reader}>
      <FutureBody reload={store.reload} mode={mode} onMode={onMode} intent={intent} setIntent={setIntent} />
    </FutureProvider>
  );
}

function FutureBody({
  reload,
  mode,
  onMode,
  intent,
  setIntent,
}: {
  reload: () => Promise<void>;
  mode: FutureMode;
  onMode?: (m: FutureMode) => void;
  intent: SimulatorIntent | null;
  setIntent: (intent: SimulatorIntent | null) => void;
}) {
  const f = useFutureContext();
  const [reservesSyncKey, setReservesSyncKey] = useState(0);
  const bumpReserves = () => setReservesSyncKey((k) => k + 1);
  const router = useRouter();
  const [receipt, setReceipt] = useState<ReceiptKind>(null);

  const openSimulator = (next: SimulatorIntent) => {
    setIntent(next);
    onMode?.("simular");
  };
  const clearIntent = useCallback(() => setIntent(null), [setIntent]);

  // O mês a mês mora em Hábitos.
  const inspectMonth = () => router.push(HABITS_PROJECTION);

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
  if (mode === "simular")
    return (
      <div className="fut-screen flex flex-col gap-5">
        <Simulator onCommitted={bumpReserves} initialIntent={intent} onIntentConsumed={clearIntent} />
      </div>
    );
  return (
    <div className="fut-screen flex flex-col gap-6">
      <PlanSummary onOpenReceipt={setReceipt} />
      <AttentionNow onSimulate={onMode ? openSimulator : undefined} />
      <ReservesSection
        hidden={f.hidden}
        reader={f.reader}
        syncKey={reservesSyncKey}
        onMutated={() => void reload()}
        showTotalPanel={false}
        collapseMargin
        onPlanGoal={
          onMode ? (goalId: string, targetCents?: bigint) => openSimulator({ kind: "goal", goalId, targetCents }) : undefined
        }
        essentialsMonthly={f.input?.essentialsMonthly}
      />
      <div className="flex flex-col gap-3">
        <div className="max-w-full overflow-x-auto">
          <HorizonSwitch />
        </div>
        <GoalLanes />
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3.5">
          <p className="m-0 text-sm text-ink">
            Quer acompanhar o fluxo mês a mês, faturas futuras e base do saldo?
          </p>
          <Link href={HABITS_PROJECTION} className={pillClass}>
            Abrir em Hábitos →
          </Link>
        </div>
      </div>
      <FutureDraftBar onSaved={bumpReserves} />
      <MathReceiptSheet
        kind={receipt}
        onClose={() => setReceipt(null)}
        onInspectMonth={inspectMonth}
        onPlanGoal={
          onMode ? (goalId) => openSimulator({ kind: "goal", goalId }) : undefined
        }
        onReservesChanged={bumpReserves}
      />
    </div>
  );
}

// ------------------------------------------------------------------ atenção agora

const isPlanDecision = (d: Decision) =>
  d.id === "cover" || d.id.startsWith("compete-") || d.id === "card-end";

/** Ordem das sugestões do plano no painel. */
function rank(id: string): number {
  if (id === "cover") return 0;
  if (id.startsWith("compete-")) return 1;
  return 2;
}

/**
 * Duas entradas de auditoria ao lado das reservas: de onde vem o saldo livre
 * (reservas na conta já descontadas) e quantas metas fecham no horizonte.
 */
function PlanSummary({ onOpenReceipt }: { onOpenReceipt: (kind: ReceiptKind) => void }) {
  const f = useFutureContext();
  const result = f.draft ?? f.base;
  const input = f.draftInput;
  if (!result || !input) return null;
  const goals = horizonSnapshot(input, result, f.months, f.hidden).goalsProgress;
  const cell =
    "flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-xl border border-border bg-surface px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <button type="button" className={cell} onClick={() => onOpenReceipt("balance")}>
        <span className="text-xs text-muted">Saldo livre hoje</span>
        <span className="font-numeric text-lg font-semibold tabular-nums text-ink">
          {formatCents(input.startBalance, f.hidden)}
        </span>
        <span className="text-xs font-medium text-accent-ink">Como chegamos no saldo?</span>
      </button>
      <button type="button" className={cell} onClick={() => onOpenReceipt("goals")}>
        <span className="text-xs text-muted">{goals.label}</span>
        <span className="font-numeric text-lg font-semibold tabular-nums text-ink">{goals.value}</span>
        <span className="text-xs text-muted">{goals.sub}</span>
      </button>
    </div>
  );
}

/** Mesmo critério de reserva do motor: o objetivo não pausado de maior prioridade. */
function reserveOf(input: FutureInput) {
  return [...input.goals].filter((g) => g.status !== "paused").sort((a, b) => a.priority - b.priority)[0] ?? null;
}

const toneChip: Record<Decision["tone"], { icon: IconName; className: string }> = {
  atencao: { icon: "alert", className: "bg-danger-bg text-danger" },
  oportunidade: { icon: "sparkle", className: "bg-ok-bg text-ok" },
  info: { icon: "info", className: "bg-info-bg text-info" },
};

const pillClass =
  "inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[0.8125rem] font-medium text-ink no-underline transition-colors hover:border-border-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Até três sugestões do motor, cada uma com uma ação de verdade (ajustar a meta,
 * planejar aporte, testar no Simular ou ir ao Mês). Não repete o aperto que a
 * manchete já está mostrando.
 */
function AttentionNow({ onSimulate }: { onSimulate?: (intent: SimulatorIntent) => void }) {
  const f = useFutureContext();
  const dismissed = useDismissed(!f.reader);
  const result = f.draft ?? f.base;
  const input = f.draftInput ?? f.input;
  if (!result || !input) return null;

  // Só decisões do plano. Avisos de caixa e de categoria ficam em Hábitos.
  const all = result.decisions.filter((d) => isPlanDecision(d) && !dismissed.hidden(d));
  if (all.length === 0) return null;

  const shown = all
    .map((d, i) => ({ d, i }))
    .sort((a, b) => rank(a.d.id) - rank(b.d.id) || a.i - b.i)
    .map(({ d }) => d)
    .slice(0, 3);
  const money = (s: string) => maskMoney(s, f.hidden);

  const reserve = reserveOf(input);
  const actionFor = (d: Decision) => {
    if (d.link)
      return (
        <Link href={d.link.href} className={pillClass}>
          {d.link.label}
        </Link>
      );
    if (!onSimulate) return null;
    if (d.id === "cover" && reserve && input.essentialsMonthly > 0n && reserve.target < input.essentialsMonthly)
      return (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onSimulate({ kind: "goal", goalId: reserve.id, targetCents: input.essentialsMonthly })}
        >
          Ajustar meta
        </Button>
      );
    if (d.edit?.kind === "contribution") {
      const goalId = d.edit.goalId;
      return (
        <Button variant="secondary" size="sm" onClick={() => onSimulate({ kind: "goal", goalId })}>
          Planejar aporte
        </Button>
      );
    }
    if (d.edit?.kind === "freed" || d.action)
      return (
        <Button variant="secondary" size="sm" onClick={() => onSimulate({ kind: "suggestions" })}>
          Testar no simulador
        </Button>
      );
    return null;
  };

  return (
    <Panel title="Atenção agora" className="mb-0">
      <ul className="m-0 flex list-none flex-col p-0">
        {shown.map((d) => {
          const chip = toneChip[d.tone];
          const action = actionFor(d);
          return (
            <li
              key={d.id}
              className="flex flex-col gap-2.5 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  aria-hidden="true"
                  className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg ${chip.className}`}
                >
                  <Icon name={chip.icon} size={15} />
                </span>
                <div className="grid min-w-0 gap-0.5">
                  <p className="m-0 text-sm font-semibold leading-snug text-ink">{money(d.title)}</p>
                  <p className="m-0 line-clamp-2 text-[0.8125rem] leading-snug text-muted">{money(d.impact)}</p>
                </div>
              </div>
              {action ? <div className="shrink-0 pl-10 sm:pl-0">{action}</div> : null}
            </li>
          );
        })}
      </ul>
      {onSimulate && all.length > shown.length ? (
        <div className="mt-3 border-t border-border pt-3">
          <Button variant="text" size="sm" onClick={() => onSimulate({ kind: "suggestions" })}>
            Ver todas as {all.length} sugestões →
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
