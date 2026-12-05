import { z } from "zod";
import { asUser, recordAudit, type Database } from "./db.ts";
import type { Identity } from "./auth.ts";
import { dateOnly, inputCents } from "../domain/finance.ts";
import { UserError } from "./imports.ts";

const billVersion = z.object({ amount_cents: z.string(), due_date: z.string(), paid: z.boolean() }).strict();
type BillVersion = z.infer<typeof billVersion>;

// A bill is a liability reminder, never a second expense or a bank posting.
export async function saveManualCard(db: Database, u: Identity, raw: unknown) {
  if (!["owner", "editor"].includes(u.role))
    throw new UserError("Seu acesso é somente para leitura.");
  const v = z
    .object({
      account_id: z.uuid(),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      limit: z.string().max(30).optional(),
      amount: z.string().max(30).optional(),
      due_date: z.string().max(10).optional(),
      paid: z.boolean().optional(),
      remove_bill: z.boolean().default(false),
      expected_limit: z.string().nullable().optional(),
      expected_bill: billVersion.nullable().optional(),
    })
    .strict()
    .parse(raw);
  dateOnly(v.month + "-01");
  const editBill = v.amount !== undefined || v.due_date !== undefined || v.paid !== undefined;
  const amount = v.amount?.trim() ? inputCents(v.amount) : null,
    limit = v.limit?.trim() ? inputCents(v.limit) : null;
  if (v.remove_bill && (editBill || v.expected_bill === undefined))
    throw new UserError("Atualize a fatura e use a opção Remover fatura.");
  if ((amount !== null && amount < 0n) || (limit !== null && limit < 0n))
    throw new UserError("Use valores iguais ou maiores que zero.");
  if ((amount === null) !== !v.due_date)
    throw new UserError("Informe o valor da fatura e seu vencimento juntos.");
  if (v.paid && amount === null)
    throw new UserError("Informe a fatura antes de marcar como paga.");
  if (v.due_date) {
    dateOnly(v.due_date);
    if (!v.due_date.startsWith(v.month + "-"))
      throw new UserError("O vencimento deve pertencer ao mês escolhido.");
  }
  return asUser(db, u.userId, async (tx) => {
    const account = (
      await tx.query(
        "SELECT id FROM accounts WHERE id=$1 AND household_id=$2 AND kind='card' AND currency='BRL' FOR UPDATE",
        [v.account_id, u.familyId],
      )
    ).rows[0];
    if (!account) throw new UserError("Escolha um cartão da família em reais.");
    if (
      (
        await tx.query(
          "SELECT id FROM bank_accounts WHERE household_id=$1 AND local_account_id=$2 AND account_type='CREDIT' AND active",
          [u.familyId, v.account_id],
        )
      ).rows.length
    )
      throw new UserError(
        "Este cartão já recebe dados do banco. Confira a integração para evitar informações sobrepostas.",
      );
    const conflict = () => new UserError("Outra pessoa alterou este cartão. Atualize os dados antes de salvar.");
    const month = v.month + "-01";
    if (editBill || v.remove_bill) {
      const current = (await tx.query<BillVersion>(
        "SELECT amount_cents::text,due_date::text,paid FROM manual_card_bills WHERE household_id=$1 AND account_id=$2 AND month=$3",
        [u.familyId, v.account_id, month],
      )).rows[0];
      const expected = v.expected_bill;
      if (expected !== undefined && (
        expected?.amount_cents !== current?.amount_cents ||
        expected?.due_date !== current?.due_date || expected?.paid !== current?.paid
      )) throw conflict();
      if (current && amount === null && !v.remove_bill)
        throw new UserError("Para apagar valor e vencimento, use Remover fatura.");
      // Uma aba com o formulário antigo não pode desfazer uma quitação.
      if (current?.paid && v.paid !== true && expected === undefined)
        throw conflict();
    }
    if (v.limit !== undefined) {
      if (v.expected_limit !== undefined) {
        const current = (await tx.query<{ limit_cents: string | null }>(
          "SELECT limit_cents::text FROM manual_card_settings WHERE household_id=$1 AND account_id=$2",
          [u.familyId, v.account_id],
        )).rows[0]?.limit_cents ?? null;
        if (current !== v.expected_limit) throw conflict();
      }
      await tx.query(
        `INSERT INTO manual_card_settings(household_id,account_id,limit_cents,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(household_id,account_id) DO UPDATE SET limit_cents=excluded.limit_cents,updated_by=excluded.updated_by,updated_at=now()`,
        [u.familyId, v.account_id, limit?.toString() ?? null, u.userId],
      );
    }
    if (v.remove_bill)
      await tx.query("DELETE FROM manual_card_bills WHERE household_id=$1 AND account_id=$2 AND month=$3", [u.familyId, v.account_id, month]);
    if (amount !== null)
      await tx.query(
        `INSERT INTO manual_card_bills(household_id,account_id,month,amount_cents,due_date,paid,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(household_id,account_id,month) DO UPDATE SET amount_cents=excluded.amount_cents,due_date=excluded.due_date,paid=excluded.paid,updated_by=excluded.updated_by,updated_at=now()`,
        [
          u.familyId,
          v.account_id,
          month,
          amount.toString(),
          v.due_date,
          v.paid ?? false,
          u.userId,
        ],
      );
    await recordAudit(tx, u.familyId, u.userId, "card.manual", v.account_id, {
      month: v.month,
      source: "family",
      bill_updated: amount !== null,
      bill_removed: v.remove_bill,
      financial_events_created: 0,
    });
    return { ok: true };
  });
}
