"use client";
import { useState, type CSSProperties } from "react";
import { StatBanner } from "../ds/stat-banner.tsx";
import { StatusChip } from "../ds/status-chip.tsx";
import { IconBadge } from "../ds/icon-badge.tsx";
import { Icon } from "../ds/svg-icon.tsx";
import { RowList } from "../ds/row-list.tsx";
import { Button } from "../ds/button.tsx";
import {
  caption,
  chip,
  initial,
  insight,
  monthProgressText,
  movementRow,
  pace,
  railPct,
  reached,
  remaining,
  saved,
  target,
  type Goal,
  requiredMonthlyPace,
  monthlyPlanned,
} from "./model.ts";
import { GOAL_COLORS, type Money } from "./money.ts";
import type { CopilotWire } from "../../src/server/copilot.ts";
import type { CopilotWrite } from "../hooks/use-copilot.ts";
import { GoalHistory } from "./goal-history.tsx";
import { GoalActions } from "./goal-actions.tsx";
import { GoalLocation } from "./goal-location.tsx";

export function GoalCard({
  goal,
  index,
  today,
  money,
  reader,
  copilot,
  write,
  onEdit,
  onPlanGoal,
  essentialsMonthly,
  isPrimaryReserve,
}: {
  goal: Goal;
  index: number;
  today: string;
  money: Money;
  reader: boolean;
  copilot?: CopilotWire;
  write: (w: CopilotWrite) => Promise<void>;
  onEdit: (goal: Goal) => void;
  onPlanGoal?: (goalId: string, targetCents?: bigint) => void;
  essentialsMonthly?: bigint;
  isPrimaryReserve?: boolean;
}) {
  const [message, setMessage] = useState("");
  const [locBusy, setLocBusy] = useState(false);
  const [locError, setLocError] = useState("");
  const status = chip(goal);
  const done = reached(goal);
  const savedCents = saved(goal);
  const note = goal.movements.length ? insight(goal, today, money) : "";
  const verdict = pace(goal, today);
  const recent = goal.movements.slice(0, 2);
  const tone = GOAL_COLORS[index % GOAL_COLORS.length];
  const required = requiredMonthlyPace(goal, today);
  const hasPlan = (monthlyPlanned(goal) ?? 0n) > 0n;
  const showPaceHint = Boolean(required && !hasPlan);
  const showPlanButton = Boolean(
    !reader && onPlanGoal && goal.status === "active" && !done,
  );
  const emergencyBridge =
    Boolean(isPrimaryReserve && done) &&
    essentialsMonthly !== undefined &&
    essentialsMonthly > 0n &&
    savedCents < essentialsMonthly;
  const coveragePct =
    emergencyBridge && essentialsMonthly !== undefined
      ? Math.min(99, Number((savedCents * 100n) / essentialsMonthly))
      : null;
  const hasCardFooter = showPaceHint || showPlanButton || emergencyBridge;

  const primaryPlan = copilot?.goal?.id === goal.id ? copilot.goal.plan : null;

  return (
    <StatBanner
      className={done ? "border-ok/35 bg-ok-bg/25" : undefined}
      eyebrow={
        <span className="inline-flex items-center gap-2 font-semibold text-ink">
          <IconBadge
            icon={initial(goal)}
            size="sm"
            data-cat=""
            style={{ "--tone": tone } as CSSProperties}
          />
          <span className="truncate">{goal.name}</span>
        </span>
      }
      value={money(savedCents)}
      caption={caption(goal, money)}
      trailing={
        <StatusChip
          tone={done ? "ok" : status.tone}
          icon={done ? "✓" : undefined}
          label={status.label}
        />
      }
      rail={railPct(goal)}
      railTone={done ? "ok" : "accent"}
      expand={{
        label: "Ver detalhes e opções",
        content: (
          <div className="flex flex-col gap-3">
            {verdict && (
              <div>
                <StatusChip tone={verdict.tone} label={verdict.label} ghost />
              </div>
            )}
            <dl className="m-0 grid grid-cols-3 gap-2 rounded-xl border border-border bg-surface p-3 text-xs">
              <div className="min-w-0">
                <dt className="text-muted">Meta</dt>
                <dd className="m-0 mt-0.5 font-numeric text-sm font-semibold tabular-nums text-ink">
                  {money(target(goal))}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted">Este mês</dt>
                <dd className="m-0 mt-0.5 font-numeric text-sm font-semibold tabular-nums text-ink">
                  {monthProgressText(goal, today, money)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted">Faltam</dt>
                <dd className="m-0 mt-0.5 font-numeric text-sm font-semibold tabular-nums text-ink">
                  {done ? "Concluído" : money(remaining(goal))}
                </dd>
              </div>
            </dl>
            {message && (
              <p
                className="m-0 rounded-xl border border-info/25 bg-info-bg px-3 py-2 text-xs font-medium text-ink"
                role="status"
              >
                {message}
              </p>
            )}
            {note && (
              <p className="ds-caption m-0 font-medium text-ink">{note}</p>
            )}

            {recent.length > 0 && (
              <RowList
                bordered={false}
                rows={recent.map((m) => movementRow(m, money))}
              />
            )}
            {goal.movements.length > 2 && <GoalHistory goal={goal} money={money} />}
            {!reader &&
              (goal.location === null ? (
                <GoalLocation goal={goal} write={write} />
              ) : (
                <GoalActions
                  goal={goal}
                  money={money}
                  primaryPlan={primaryPlan}
                  write={write}
                  onDone={setMessage}
                />
              ))}
            {goal.location !== null && (
              <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted">
                    {goal.location === "same_account"
                      ? "Na mesma conta · descontado do saldo livre"
                      : "Em outro lugar · fora do saldo da conta"}
                  </span>
                  {!reader && (
                    <Button
                      variant="text"
                      size="sm"
                      busy={locBusy}
                      onClick={() => {
                        const next = goal.location === "same_account" ? "elsewhere" : "same_account";
                        setLocBusy(true);
                        setLocError("");
                        void write({
                          kind: "location",
                          goal_id: goal.id,
                          location: next,
                          version: goal.version,
                        })
                          .then(() => {
                            setMessage(
                              next === "elsewhere"
                                ? "Atualizado: agora fica fora do saldo da conta."
                                : "Atualizado: agora entra como separado na conta.",
                            );
                          })
                          .catch((e: unknown) => {
                            setLocError(e instanceof Error ? e.message : "Não deu para alterar agora.");
                          })
                          .finally(() => setLocBusy(false));
                      }}
                    >
                      {goal.location === "same_account"
                        ? "Está em outro lugar"
                        : "Está na mesma conta"}
                    </Button>
                  )}
                </div>
                {locError && (
                  <p
                    className="m-0 rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-medium text-danger"
                    role="alert"
                  >
                    {locError}
                  </p>
                )}
              </div>
            )}
            {!reader && (
              <div className="border-t border-border pt-2">
                <Button variant="quiet" size="sm" icon="edit" onClick={() => onEdit(goal)}>
                  Editar meta e prazo
                </Button>
              </div>
            )}
          </div>
        ),
      }}
    >
      {hasCardFooter ? (
        <div className="flex flex-col gap-2.5">
          {showPaceHint || showPlanButton ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {required && !hasPlan ? (
                <p className="m-0 font-numeric text-xs leading-snug tabular-nums text-muted">
                  Precisa de ~{money(required.monthly)}/mês · sem aporte
                  planejado
                </p>
              ) : null}
              {!reader && onPlanGoal && goal.status === "active" && !done ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="calendar"
                  onClick={() => onPlanGoal(goal.id)}
                >
                  Planejar aporte
                </Button>
              ) : null}
            </div>
          ) : null}
          {emergencyBridge &&
          essentialsMonthly !== undefined &&
          coveragePct !== null ? (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface px-3 py-2.5">
              <div className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-info-bg text-info"
                >
                  <Icon name="info" size={14} />
                </span>
                <p className="m-0 font-numeric text-xs leading-relaxed tabular-nums text-ink-2">
                  Cobre {coveragePct}% de 1 mês de despesas essenciais (
                  {money(essentialsMonthly)}).
                </p>
              </div>
              {!reader && onPlanGoal ? (
                <div className="pl-8.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="flag"
                    onClick={() => onPlanGoal(goal.id, essentialsMonthly)}
                  >
                    Ajustar meta
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </StatBanner>
  );
}
