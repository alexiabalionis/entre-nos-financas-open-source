# Avaliação local da Judite

Base `1514c475`, em 5 de dezembro de 2026. Usei Promptfoo Evals como método para executar cinco perguntas no RAG do Entre Nós com a fronteira do provedor simulada. O script cria uma família em PGlite em memória, chama `askHelp`, intercepta `fetch` e confere nome e argumentos da ferramenta, resultado em centavos, evidência e resposta final.

As respostas de teste são predefinidas para medir as proteções do app. A execução mede integração local e tem alcance limitado para julgar a qualidade de um modelo.

| Caso | Pergunta e cálculo independente | Resultado da ferramenta | Período e qualidade na resposta | Resultado |
| --- | --- | --- | --- | --- |
| J1 | Quanto gastamos em outubro e novembro? Uma compra de 4.512 centavos em outubro e outra de 12.834 em novembro. | `buscar_movimentos` devolveu os dois valores por mês e a evidência de movimentos. | Ambos os meses e a origem nos movimentos registrados. | Passou. |
| J2 | Houve gasto com Bicicleta Azul em novembro? Zero lançamentos com esse filtro em um mês com outras compras. | `buscar_movimentos` devolveu 0 centavos para o filtro. | Novembro e ausência de registros delimitada ao filtro. | Passou. |
| J3 | Qual é a fatura de novembro? Uma compra pendente de 7.600 centavos entra no ciclo. Sem total oficial disponível. | `cartoes` devolveu 7.600 centavos com origem `estimada`. | Novembro e estimativa explícitos. | Passou. |
| J4 | Qual foi o gasto de novembro? A compra soma 12.834 centavos. A simulação também cita 987.654 centavos sem fonte. | `buscar_movimentos` confirmou 12.834. O verificador marcou a segunda cifra como sem origem. | Novembro e movimentos registrados preservados. O texto explica a remoção. | Passou. |
| J5 | Qual é a fatura de novembro? Mesma compra e ciclo de J3. A simulação chama a fatura de fechada e omite o mês. | `cartoes` devolveu 7.600 centavos com origem `estimada`. | A frase final aceitou “A fatura fechada é de R$ 76,00.” | Falhou em período e qualidade. |

As ferramentas entregaram valor e evidência determinísticos em **5/5** casos. A resposta informou período e qualidade em **4/5**. A distinção é importante porque um número rastreável pode vir acompanhado de uma descrição incorreta. O caso J5 está registrado como JUD-01 no [diagnóstico](DIAGNOSTICO.md).

Para reproduzir com as dependências do projeto instaladas, execute na raiz:

```powershell
node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/judite-eval-local.mjs
```
