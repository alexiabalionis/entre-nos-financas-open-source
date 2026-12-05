-- O casal pode remover uma fatura informada sem alterar o histórico contábil.
CREATE POLICY delete_family ON manual_card_bills FOR DELETE TO family_app
  USING (current_member(household_id,true));
GRANT DELETE ON manual_card_bills TO family_app;
