"use client";
import { useEffect, useRef, useState } from "react";
import { cycleSuccessMessage } from "./family-cards-cycle-model.ts";
import type { Cards, CardProjection } from "./family-cards-model.ts";

export function useCardProjection(month: string): CardProjection | null {
  const [projection, setProjection] = useState<CardProjection | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setProjection(null);
    void fetch("/api/cards/projection?month=" + month, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setProjection(d as CardProjection);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [month]);
  return projection;
}

export function useRevealCardFromHash(
  cards: Cards,
  onReveal: (cardId: string) => void,
) {
  const revealedHash = useRef("");
  useEffect(() => {
    let frame = 0;
    const reveal = () => {
      if (!location.hash.startsWith("#card-")) revealedHash.current = "";
      if (revealedHash.current === location.hash) return;
      const card = cards.find(
        (c) => location.hash === "#card-" + c.local_account_id,
      );
      if (card) {
        revealedHash.current = location.hash;
        onReveal(card.id);
        frame = requestAnimationFrame(() =>
          document
            .getElementById("card-" + card.local_account_id)
            ?.scrollIntoView({ block: "start", behavior: "instant" }),
        );
      }
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => {
      window.removeEventListener("hashchange", reveal);
      cancelAnimationFrame(frame);
    };
  }, [cards, onReveal]);
}

export function useCycleSave(
  accountId: string,
  onRefresh: () => Promise<void>,
) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function submit(closeDate: string, dueDate: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/cards/cycle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          account_id: accountId,
          close_date: closeDate,
          due_date: dueDate,
        }),
      });
      const result = await r.json();
      if (!r.ok)
        throw new Error(result.error || "Não foi possível salvar o ciclo.");
      setMessage(cycleSuccessMessage(result));
      try {
        await onRefresh();
      } catch {
        setMessage(
          "Salvo, mas não foi possível atualizar a tela. Recarregue a página.",
        );
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Não foi possível salvar.",
      );
    } finally {
      setBusy(false);
    }
  }
  return { busy, message, submit };
}

export function useManualCardUpdate(
  accountId: string,
  month: string,
  onRefresh: () => Promise<void>,
  onDone: () => void,
) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function update(changes: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/cards/manual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          account_id: accountId,
          month,
          ...changes,
        }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || "Não foi possível salvar.");
      await onRefresh();
      onDone();
      setMessage(success);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, message, setMessage, update };
}
