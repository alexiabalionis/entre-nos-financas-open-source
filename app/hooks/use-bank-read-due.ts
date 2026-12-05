"use client";
/**
 * Leitura dos bancos vencidos (`banks/read-due`): ao habilitar e a cada 30 min,
 * repete até 5x e para quando checked e failed são 0. Chama `onChecked` quando
 * algum banco foi lido. Quem usa decide o que fazer (normalmente
 * `notifyBanksUpdated`, que dispara `family-banks-updated`).
 *
 * Proteções contra rajadas (HTTP 429): uma leitura por vez no módulo
 * (`inFlight`), um intervalo mínimo entre leituras (`COOLDOWN_MS`, também em
 * `sessionStorage` para sobreviver a recarregamentos) e, ao receber 429, para
 * na hora e só tenta de novo depois de `BACKOFF_429_MS`.
 */
import { useEffect, useRef } from "react";
import { api, ApiError } from "../lib/api.ts";
import { BANKS_UPDATED_EVENT } from "./use-refresh-on-return.ts";

const COOLDOWN_MS = 2 * 60 * 1000;
const BACKOFF_429_MS = 5 * 60 * 1000;
const STORAGE_KEY = "entre-nos:bank-read-due:last";

/** Leitura em andamento, compartilhada entre montagens (StrictMode, navegação rápida). */
let inFlight: Promise<void> | null = null;
/** Instante (ms) da última leitura; pode estar no futuro para representar um backoff maior. */
let lastRun = 0;
/** Quem quer saber quando algum banco foi lido (uma entrada por montagem do hook). */
const listeners = new Set<() => void>();

function readLast(): number {
  if (lastRun) return lastRun;
  try {
    const stored = Number(window.sessionStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(stored)) lastRun = stored;
  } catch {
    // SSR ou modo privado: vale só o valor em memória.
  }
  return lastRun;
}

function writeLast(value: number): void {
  lastRun = value;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    // SSR ou modo privado: vale só o valor em memória.
  }
}

async function readDue(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    let result: { checked: number; failed: number };
    try {
      result = await api<{ checked: number; failed: number }>("banks/read-due", {});
    } catch (e) {
      // Servidor pediu calma: não insiste e adia a próxima tentativa.
      if (e instanceof ApiError && e.status === 429) writeLast(Date.now() + BACKOFF_429_MS - COOLDOWN_MS);
      break;
    }
    if (!result.checked && !result.failed) break;
    if (result.checked) listeners.forEach((fn) => fn());
  }
}

function runReadDue(): void {
  if (inFlight) return;
  if (Date.now() - readLast() < COOLDOWN_MS) return;
  writeLast(Date.now());
  inFlight = readDue().finally(() => {
    inFlight = null;
  });
}

export function notifyBanksUpdated(): void {
  window.dispatchEvent(new Event(BANKS_UPDATED_EVENT));
}

export function useBankReadDue(enabled: boolean, onChecked: () => void): void {
  const onCheckedRef = useRef(onChecked);

  useEffect(() => {
    onCheckedRef.current = onChecked;
  }, [onChecked]);

  useEffect(() => {
    if (!enabled) return;
    const listener = () => onCheckedRef.current();
    listeners.add(listener);
    runReadDue();
    const timer = window.setInterval(runReadDue, 30 * 60 * 1000);
    return () => {
      listeners.delete(listener);
      window.clearInterval(timer);
    };
  }, [enabled]);
}
