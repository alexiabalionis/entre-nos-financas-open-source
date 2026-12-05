"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Wire } from "../../src/server/copilot.ts";
import type { CategorySpend } from "../../src/server/insights.ts";
import { api } from "../lib/api.ts";

export type CategorySpendWire = Wire<CategorySpend>;

const cache = new Map<string, CategorySpendWire>();

/**
 * Busca os gastos detalhados por categoria de um mês (`GET family/spend-by-category`)
 * apenas sob demanda, com cache em memória por `YYYY-MM`.
 */
export function useCategorySpend(month: string | null, enabled: boolean) {
  const [data, setData] = useState<CategorySpendWire | null>(() =>
    month ? (cache.get(month) ?? null) : null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const ticket = useRef(0);

  const fetchMonth = useCallback(
    async (targetMonth: string, force: boolean, signal?: AbortSignal) => {
      if (!force) {
        const cached = cache.get(targetMonth);
        if (cached) {
          setData(cached);
          setLoading(false);
          setError("");
          return;
        }
      }
      const mine = ++ticket.current;
      setLoading(true);
      setError("");
      try {
        const next = await api<CategorySpendWire>(
          `family/spend-by-category?month=${targetMonth}`,
          undefined,
          signal,
        );
        if (mine !== ticket.current || signal?.aborted) return;
        cache.set(targetMonth, next);
        setData(next);
      } catch (e) {
        if (!signal?.aborted && mine === ticket.current) {
          setError((e as Error).message || "Não foi possível carregar as compras.");
        }
      } finally {
        if (mine === ticket.current && !signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!enabled || !month) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    void fetchMonth(month, false, controller.signal);
    return () => controller.abort();
  }, [enabled, month, fetchMonth]);

  const reload = useCallback(() => {
    if (!month) return;
    void fetchMonth(month, true);
  }, [month, fetchMonth]);

  return {
    data: month && data?.month === month ? data : month ? (cache.get(month) ?? null) : null,
    loading,
    error,
    reload,
  };
}

/**
 * Busca os gastos detalhados de vários meses em paralelo sob demanda,
 * reaproveitando o cache em memória compartilhado com `useCategorySpend`.
 */
export function useCategorySpendMonths(
  months: readonly string[],
  enabled: boolean,
) {
  const monthsKey = months.join(",");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [, setVersion] = useState(0);
  const ticket = useRef(0);

  const runFetch = useCallback(
    async (force: boolean, signal?: AbortSignal) => {
      const list = monthsKey ? monthsKey.split(",") : [];
      if (list.length === 0) {
        setLoading(false);
        setError("");
        return;
      }
      const missing = force ? list : list.filter((m) => !cache.has(m));
      if (missing.length === 0) {
        setLoading(false);
        setError("");
        return;
      }
      const mine = ++ticket.current;
      setLoading(true);
      setError("");
      try {
        const results = await Promise.all(
          missing.map((m) =>
            api<CategorySpendWire>(
              `family/spend-by-category?month=${m}`,
              undefined,
              signal,
            ),
          ),
        );
        if (mine !== ticket.current || signal?.aborted) return;
        for (const item of results) {
          cache.set(item.month, item);
        }
        setVersion((v) => v + 1);
      } catch (e) {
        if (!signal?.aborted && mine === ticket.current) {
          setError(
            (e as Error).message || "Não foi possível carregar as compras.",
          );
        }
      } finally {
        if (mine === ticket.current && !signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [monthsKey],
  );

  useEffect(() => {
    if (!enabled || !monthsKey) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    void runFetch(false, controller.signal);
    return () => controller.abort();
  }, [enabled, monthsKey, runFetch]);

  const reload = useCallback(() => {
    void runFetch(true);
  }, [runFetch]);

  const ready = months.length > 0 && months.every((m) => cache.has(m));
  const data: CategorySpendWire[] = [];
  for (const m of months) {
    const hit = cache.get(m);
    if (hit) data.push(hit);
  }

  return {
    data,
    ready,
    loading,
    error,
    reload,
  };
}
