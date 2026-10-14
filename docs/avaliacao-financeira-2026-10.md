# Avaliação financeira do Pomar (outubro de 2026)

Este relatório orienta a próxima etapa de desenvolvimento do Pomar. Cinco especialistas avaliaram o app em paralelo:

1. Alocação e rebalanceamento.
2. Renda fixa e reserva.
3. Medição de desempenho.
4. ETFs, câmbio e tributação.
5. Finanças comportamentais e planejamento de aposentadoria.

Cada um trabalhou sobre o código e sobre uma **cópia só-leitura dos dados reais**. Depois, um revisor cético conferiu de forma independente os achados graves contra o código, os dados e fontes externas. Dos 35 achados conferidos, 27 foram **confirmados**, 5 ficaram **plausíveis** e 3 foram **refutados**.

A régua de todo o relatório: o objetivo é acumular para a aposentadoria em ETFs (global e Brasil), renda fixa e reserva. Toda proposta precisa responder a três perguntas:
- **Alvo**: isso aproxima a carteira do alvo?
- **Legibilidade**: isso torna o desvio mais legível?
- **Correção**: o número está certo? Projeção otimista é tratada como defeito.

> Os números de carteira aparecem só em **percentual do patrimônio**, nunca em R$. Nada aqui é recomendação de investimento: as escolhas de alocação continuam sendo do dono da carteira.

---

## 1. Resumo executivo

1. **O motor de aporte está certo e converge.** Simulei 24 meses com a carteira real e um aporte mensal típico, a preço constante. A soma dos desvios por classe cai de 19,6 p.p. para 0,1 p.p. no **7º mês**, e nenhum item da cesta fica sem compra. A heurística ingênua ("compre sempre o item mais abaixo do alvo") converge no 5º mês. Os 2 meses de diferença vêm só do piso da reserva, que é uma escolha consciente. O algoritmo não é o problema.
2. **O número mais perigoso do app é o rendimento anualizado de uma janela curta.** Com 7 semanas de série, a aba Rendimento mostra cerca de +57% a.a. (XIRR em destaque) e cerca de +59% a.a. (TWR). O padrão GIPS proíbe anualizar períodos menores que 1 ano. Para quem planeja aposentadoria com esses números, a correção é prioridade máxima e é barata.
3. **A renda fixa comprada via ETF da cesta (LFTB11/PACB11) não conta como renda fixa.** Pela simulação, a primeira compra deve acontecer por volta do 8º mês. A partir daí o motor **diverge**: em 24 meses a renda fixa fica 6,5 p.p. acima do alvo e os ETFs 5,9 p.p. abaixo. É o único erro que afeta o dinheiro de verdade, e vale em produção. A correção é fazer a cesta definir a classe.
4. **O alvo efetivo da renda fixa é invisível.** O piso da reserva equivale a cerca de 72% do patrimônio, contra uma meta declarada de 45% em renda fixa. A tela diz "RF acima do alvo" e, ao mesmo tempo, manda dinheiro para a RF. Além disso, o README descreve uma regra, `max(peso, piso)`, que o código não usa: `rf_target_amount` é código morto.
5. **Alguns comparativos enganam a favor da carteira:**
   - O benchmark "Sua estratégia" põe 100% dos ETFs no S&P 500 e 0% no Ibovespa, embora cerca de um terço da cesta de ETF seja Brasil. Com isso, a carteira parece bater a própria estratégia por cerca de 6 p.p.
   - O "% do CDI" das contas é calculado contra o CDI de **hoje**, não contra o CDI da janela, e sai inflado em 2 a 4 p.p.
   - O MUND11, maior slot da cesta, entra na exposição como Brasil.
6. **O resíduo da estratégia Bazin ainda atua no Plantar.** Os FIIs aparecem com "Desconto de ~30% sobre o preço-teto" e destaque visual, inclusive o que já está acima do peso-alvo. Com DY-alvo de 6% e CDI acima de 13%, o sinal fica sempre ligado e não informa nada. O glossário diz que o teto "garante" yield. As sugestões de ativo da tela Alvo vêm da watchlist antiga.
7. **Falta o horizonte.** O app não tem nada sobre gasto-alvo, taxa de poupança, patrimônio necessário ou cenário conservador em retorno real. A proposta é um cartão "Horizonte" em R$ de hoje, com faixas de retorno real **fixas e baixas** (2%, 3,5% e 5%), nunca o retorno realizado. Sua mensagem central: a alavanca é a taxa de poupança, não o retorno.

---

## 2. Erros e riscos confirmados

Em cada item: o que está errado, onde está, a correção e o teste que provaria o erro. Os ids entre parênteses remetem aos relatórios dos especialistas: o primeiro número é o especialista, seguido do número do achado.

### 2.1 Anualização de janela curta (3.A1 = 5.A3, 3.A8)
- **Onde:**
  - `backend/app/services/twr.py:160-168` anualiza a partir de 30 dias.
  - O XIRR não tem piso (`api/routes_performance.py:121-144`).
  - `frontend/src/components/PerformanceChart.tsx:183-191` mostra o XIRR anualizado em destaque.
  - A janela "12 meses" exibe as 7 semanas que existem sem avisar.
- **Correção:**
  - Não anualizar nada abaixo de 365 dias. Mostrar "+x% em N semanas" e, para o XIRR, o MWR do período.
  - Avisar quando a janela pedida for maior que a série.
  - Ajustar `tests/test_twr.py:152`, que hoje aceita anualizar 182 dias.
- **Teste:** com 49 dias de série, `twr_annualized` e `xirr` devem vir `None`, e a resposta deve trazer o aviso de janela.

### 2.2 A cesta não define a classe da posição (1.A1, com 1.A6 e 4.A1/1.A8 como robustez)
- **Onde:** `services/classify.py:70` só aceita a dica ETF/FII/BDR, e `routes_plan.py:321` usa a classe da posição para somar a renda fixa. Com o StatusInvest no ar, LFTB11 vira `ETF`. Sem ele, vira `STOCK` com lote 100. Nos dois casos fica fora de `RENDA_FIXA`. O front marca a posição como LEGACY (`lib/comparison.ts:132`) e o back a trata como alvo (`legacy.py:36`).
- **Correção:**
  - Pertencer a uma cesta, incluindo os `also` dos grupos, passa a ser o passo logo depois do rótulo manual em `classify_ticker`. Isso vale para carteira, exposição, universo e ativo, não só para o plano.
  - Para ativos fora das cestas, adicionar um fallback pelo nome do Ghostfolio: "FUNDO DE ÍNDICE" vira ETF, "IMOBILI" vira FII.
  - Usar o cache vencido quando o StatusInvest falhar.
- **Teste:** uma posição LFTB11 na cesta RF faz `rf_classe` incluí-la e o déficit da RF cair. Uma queda do provedor não muda a classe exibida.
- **Nota:** o revisor confirmou que, em produção, os ETFs aparecem como ETF. O "Ações 44%" visto na avaliação foi um artefato do ambiente, porque o StatusInvest bloqueia este host. A fragilidade é real: uma queda pontual do provedor reclassifica tudo na hora.

### 2.3 Alvo efetivo da RF e regra da reserva (1.A3 = 2.A4 = 5.A10)
- **Onde:**
  - `routes_plan.py:338` usa como alvo da RF `0,45 × total`.
  - O piso vive em outro bloco, com teto de 15% do aporte (`cascade.py`).
  - `services/reserve.py:84` (`rf_target_amount`) só aparece nos testes.
  - O README promete `max(peso × patrimônio, piso)`.
- **Correção:**
  - Expor `rf_effective_target_pct = max(peso, piso/patrimônio)` no plano e mostrar "RF: alvo 45%, efetivo X% enquanto o piso não se dilui; volta a 45% quando o patrimônio passar de piso/0,45".
  - Alinhar o README à cascata real ou ligar o código à função, e apagar o código morto.
  - Não trocar a cascata pelo `max`: sem o teto de 15%, a carteira **se afasta** do alvo por 4 meses (simulação 1).

### 2.4 Benchmark "Sua estratégia" (3.A2, 3.A7)
- **Onde:** `routes_performance.py:89-98` conta rótulos de geografia em vez de ponderar pela cesta. Como só o VWRA11 tem rótulo, o resultado é `{SP500BRL: 0,5, CDI: 0,45, IFIX: 0,05}`.
- **Correção:**
  - Derivar a geografia da **cesta-alvo** ponderada, o que dá cerca de S&P/global 31% e Ibovespa 19%.
  - Usar um proxy all-world em BRL no lugar do S&P 500 para o slot global.
  - Exibir `composite_weights`.
  - Avisar quando houver item sem geografia.
- **Teste:** com a cesta atual, os pesos do composto refletem os pesos da cesta, não a contagem de rótulos.

### 2.5 "% do CDI" contra o CDI de hoje (2.A1)
- **Onde:** `routes_fixed_income.py:36` com `SgsClient.cdi_annual()`, que usa só o último valor do SGS 12.
- **Correção:** usar o CDI acumulado na mesma janela, com `series_range(12, …)`, que já existe. Fixar uma convenção: razão de taxas diárias. Manter o CDI de hoje só como referência.
- **Efeito medido:** as contas turbinadas caem de cerca de 123% para cerca de 119 a 122% do CDI.

### 2.6 Primeiro saldo de conta nova vira rendimento (3.A4)
- **Onde:** `twr.py:74-93` e a captura semanal tratam o primeiro `balance` de uma conta sem valor anterior como medição, não como fluxo. Isso **já aconteceu**: uma conta cadastrada logo depois de uma captura inflou o TWR daquela semana em cerca de 0,3 p.p.
- **Correção:**
  - Daqui para frente, o primeiro `balance` passa a valer como `deposit` implícito, e entrar ou sair de "conta na carteira" passa a contar como fluxo.
  - O ponto já gravado na série congelada exige **correção retroativa** de dado: precisa de aprovação, backup e migração.

### 2.7 Geografia do MUND11 (4.A2)
- **Onde:** `data/geography.py:28-31` não lista MUND11 nem VWRA11, e a linha 90 faz fallback para BR. A exposição internacional aparece como cerca de 25% quando é cerca de 28%, e o erro cresce a cada aporte, porque o MUND11 é 62% da cesta de ETF.
- **Correção:**
  - Incluir os feeders globais.
  - Melhor ainda: derivar a geografia da cesta, numa fonte única compartilhada com o 2.4.
  - Trocar o texto "por domicílio" por "por exposição".

### 2.8 Sinal Bazin no Plantar e glossário (5.A1, 5.A2)
- **Onde:**
  - Razões montadas em `routes_plan.py:86-87`.
  - Ordenação pela margem em `:657-667`.
  - `card-discount` em `RankedList.tsx:61-63`.
  - `glossary.py:46,56` ("garante") e `:33,51` (citam um "score" que não existe mais).
- **Correção:**
  - Tirar a razão Bazin do plano e ordenar "sem compra" pelo déficit da cesta. O teto fica só em `/ativo/:ticker`.
  - Reescrever o glossário como estimativa, sem garantia.
- *Muda funcionalidade: precisa de aprovação.*

### 2.9 O piso cai quando o SGS falha (2.A7)
- **Onde:** `reserve_service.py:20-41` e `sgs_bcb.py:124-140`. Sem IPCA, o piso volta ao valor nominal. O próprio dossiê da avaliação foi capturado assim, e o déficit saiu cerca de 3% menor. A docstring diz que errar para menos "é o lado certo", mas num piso de emergência é o lado arriscado.
- **Correção:** guardar o último fator de IPCA obtido e usá-lo quando o SGS falhar, com o aviso "IPCA até mês X".

### 2.10 Defeitos latentes, cada um de custo P
| Achado | Onde | Quando dispara |
|---|---|---|
| Rebase do nível de CDI/IPCA a cada ano (3.A5) | `weekly.py:124-134` | A partir de jan/2030, a janela "Tudo" subestima o CDI em cerca de 20 p.p. |
| IPCA datado no dia 1 do mês, ou seja, usa dado futuro (3.A6c) | `benchmarks.py:127-147` | Já está ativo. O nível do dia 1 já contém a inflação do mês. |
| Fluxo lançado com data retroativa numa semana congelada vira rendimento (3.A3) | `weekly.py:198` | Na primeira compra lançada no Ghostfolio depois da captura. Custo M. |
| `also_tickers` chamado com o tipo errado; cópia rasa das cestas (1.A5) | `routes_plan.py:161-162` | Inofensivo hoje, mas corrigir só o tipo injetaria peso 0. |
| `or acumulado` some com o zero; `{weight, also}` na cesta RF derruba `/performance` (3.A11) | `routes_performance.py:63`, `benchmarks.py:104` | Num acumulado exatamente 0, ou num grupo na cesta RF. |
| IRRF do JCP passou a 17,5% em 2026 (LC 224/2025); o código usa 0,85 (4.A4) | `providers/statusinvest.py:58-63` | Só afeta o legado. Hoje o efeito é nulo. |

---

## 3. Roteiro priorizado

Na coluna Régua, A é alvo, L é legibilidade e C é correção. O custo vai de P (pequeno) a G (grande). **Aprovação** marca o que muda funcionalidade e, pela regra do projeto, precisa de ok antes de ser feito.

### Agora: correção de número, custo baixo
| # | Item | Régua | Custo | Aprovação | Achados |
|---|---|---|---|---|---|
| 1 | Não anualizar abaixo de 1 ano; avisar janela curta | C, L | P | sim (some o "a.a.") | 3.A1, 3.A8, 5.A3 |
| 2 | A cesta define a classe; fallback pelo nome; cache vencido no StatusInvest | A, C | P | não | 1.A1, 1.A6, 4.A1 |
| 3 | Alvo efetivo da RF visível; README e código morto alinhados | L | P | não | 1.A3, 2.A4, 5.A10 |
| 4 | "Sua estratégia" ponderada pela cesta e com proxy all-world | C, L | P/M | não | 3.A2, 3.A7 |
| 5 | "% do CDI" contra o CDI da janela | C | P | não | 2.A1 |
| 6 | Geografia derivada da cesta (MUND11) | C, L | P | não | 4.A2 |
| 7 | Último IPCA conhecido quando o SGS falhar | C | P | não | 2.A7 |
| 8 | Primeiro saldo vira depósito implícito (daqui para frente) | C | P | não | 3.A4 |
| 9 | Defeitos latentes da tabela 2.10 | C | P | não | 3.A5, 3.A6c, 1.A5, 3.A11, 4.A4 |

### Próximo: legibilidade e decisões que hoje ficam escondidas
| # | Item | Régua | Custo | Aprovação | Achados |
|---|---|---|---|---|---|
| 10 | Tirar o sinal Bazin do Plantar e corrigir o glossário | A, C | P | **sim** | 5.A1, 5.A2 |
| 11 | "Falta" substituída por "aporte necessário sem vender ≈ N meses", mais a coluna "depois deste plano" | L | M | não | 1.A2 |
| 12 | Retorno real (TWR/RF descontados do IPCA), benchmark IPCA+X e efeito câmbio na fatia global | L, C | M | sim (métricas novas) | 3.A6, 3.A7, 2.A8 |
| 13 | Separar o piso da composição da cesta RF; parar de mostrar razões contraditórias ("70 p.p. abaixo" e "no alvo" no mesmo card) | L | P/M | sim, em parte | 1.A4, 2.A9 |
| 14 | Fluxo retroativo detectado na captura | C | M | não | 3.A3 |
| 15 | Custo de migrar o legado do slot: ganho latente, IR estimado e economia de taxa; "vender cobriria X%" líquido de IR | A, L | M | **sim** | 4.A3, 5.A7 |
| 16 | Watchlist e radar: remover o radar; sugestões do Alvo passam a vir das posições sem cesta | A | M | **sim** | 5.A5 |
| 17 | "Por ativo" mostra desvio do alvo em vez de lucro em verde ou vermelho; YoC rebaixado | A, L | P | **sim** | 5.A4, 5.A6 |
| 18 | Separar "Simular" de "Aporte do mês"; mostrar o que mudou desde o último plano; aviso ao pular uma classe abaixo do alvo | A | M | **sim** | 5.A11, 5.A12 |
| 19 | Taxa média ponderada (TER) e exposição cambial sem hedge na Carteira; etiqueta distribui/acumula | L | P/M | sim (informativo) | 4.A5, 4.A6, 4.A7 |
| 20 | Valor líquido de resgate (IR e IOF) por conta; indexador por conta; RF "caixa" separada da RF de duration longa | C, L | M | **sim** | 2.A2, 2.A3, 4.A7 |
| 21 | Instituição normalizada; concentração e limite do FGC | C | M | **sim** | 2.A5 |

### Depois: produto novo e refinamentos
| # | Item | Régua | Custo | Aprovação | Achados |
|---|---|---|---|---|---|
| 22 | Cartão **Horizonte**: R$ de hoje, retirada de 3–3,5%, faixas fixas de 2/3,5/5% real, aporte corrigido pelo IPCA, piso excluído do capital | A, L | M/G | **sim** | 5.A9 |
| 23 | Correção retroativa do ponto da série já contaminado pelo item 8 | C | P | **sim** (mexe em dado gravado: backup e migração) | 3.A4 |
| 24 | Sobra da RV vai para a conta de RF | A | P | sim | 1.A7 |
| 25 | Banda "no alvo" híbrida: `max(0,5 p.p.; 10–20% do alvo)` | L | P | não | 1.A9 |
| 26 | Calendário ANBIMA ou contagem de observações do SGS | C | P | não | 2.A6 |
| 27 | Alinhar a data da captura com o valor; avisar fluxo grande; RF estimada entre atualizações | C | M | não | 3.A9, 3.A10, 3.A12 |
| 28 | Verbete "Como cada classe é tributada", com data de vigência. **Não** apurar IR nem DARF no app | L | P | não | 4.A8 |

**Ordem sugerida:** 1 → 2 → 3 → 5 → 4/6, que fecham os números que enganam. Depois 10 e 11, que tornam o Plantar honesto. O item 22 fica para quando os retornos reais (12) existirem.

---

## 4. Decisões que são do dono da carteira, não do código

O relatório não decide nada disto. Os especialistas apontaram que o app deveria **mostrar** os dados de cada decisão. Hoje elas ficam invisíveis ou são tomadas por inércia.

- **FIIs: manter ou sair.** Eles têm meta de 5% e continuam recebendo aporte, então não são legado para o app. Há duas saídas coerentes:
  - manter como decisão consciente, rotulada como tal e sem o teto Bazin;
  - sair enquanto o ganho latente é pequeno, com IR de 20% sem isenção.

  O especialista em comportamento considera pior o meio-termo: alvo zero sem vender, com o legado diluindo por anos e o maquinário Bazin visível.
- **Legado do slot global.** Enquanto o ETF legado do slot (VWRA11) estiver com **prejuízo** latente, migrar para o ticker de compra (MUND11) não gera IR e reduz a taxa total. Se ele voltar ao lucro, a janela se fecha. Conferir liquidez e spread do MUND11 antes, porque ele é recém-listado.
- **Sobreposição na cesta Brasil.** Quatro ETFs brasileiros de 8% cada se sobrepõem bastante. O UTLL11 distribui rendimentos tributados e é o menos eficiente para acumular.
- **Tamanho do piso.** Hoje ele está em R$ fixo. Dimensioná-lo por "custo mensal × meses" o ancoraria no custo de vida. Hoje ele domina a alocação de RF até o patrimônio crescer cerca de 1,6 vez.
- **Duration longa dentro de "renda fixa".** O PACB11 tem 30% da cesta RF, duration acima de 14 anos e risco de marcação a mercado alto. É uma escolha legítima para a aposentadoria, mas é um risco diferente do de uma conta D+0.

---

## 5. O que preservar

Todos os especialistas validaram estas decisões. Elas não devem ser perdidas em refatorações:

- **Rebalanceamento só por aporte, sem score e sem sugestão de venda.** Elimina giro e custo fiscal.
- **Divisão entre classes pelo déficit sobre a carteira resultante.** A mesma fórmula serve à cascata e à explicação, e as invariantes `floor + rf + rv == aporte` e `spent + sobra == aporte` são testadas em centavos.
- **Capital "alinhado".** O legado não conta como progresso.
- **Grupos `also` (MUND11 + VWRA11).** São somados uma vez só, de forma consistente entre motor, Carteira e legado.
- **Teto do piso em 15% do aporte.** Sem ele, a carteira se afastaria do alvo por meses.
- **Só liquidez imediata satisfaz o piso.** Contas *earmarked* nunca entram na carteira.
- **Piso corrigido pelo IPCA** apenas pelos meses fechados.
- **Modified Dietz encadeado na renda fixa**, com fronteira posicional. O "% do CDI" não é calculado quando o rendimento é negativo.
- **Fail-closed sem a carteira**, com a opção explícita de planejar sem ela.
- **TWR e XIRR separados**, com a nota de que índice não recebe aporte.
- **Série semanal congelada**, que mostra lacuna como lacuna. A ideia de um composto ponderado pelo próprio alvo é a certa: só a geografia está errada.
- **Métricas de stock-picking escondidas para ETF.** Falta estender a mesma lógica ao Plantar e à tela Alvo.
- **A precedência da cesta sobre a natureza jurídica** (ETF de RF na cesta RF) é a decisão certa. O item 2 do roteiro só a estende para fora do plano.

---

## 6. Anexos

### 6.1 Metodologia
- Os dados reais foram copiados pela API de backup do SQLite, com a produção aberta em `mode=ro`. A cópia alimentou um backend de avaliação numa porta separada. O Ghostfolio foi usado só para leitura, e a produção não foi tocada.
- Um dossiê comum reuniu os JSON das rotas GET, três planos simulados (aporte pequeno, típico e grande), os lançamentos de RF, os detalhes por ativo e o `openapi.json`.
- Os cinco especialistas trabalharam em paralelo, só leitura, com evidência obrigatória em `arquivo:linha` ou no JSON. Regra legal só valia com fonte web datada.
- O revisor cético releu as linhas citadas, reproduziu os números-chave e fez buscas legais próprias.
- Ao final, a cópia do banco e o dossiê foram apagados.

### 6.2 Situação legal verificada (13/10/2026)
- **MP 1303/2025:** retirada de pauta (251 a 193) e **caducada em 08/10/2025**. Nada dela vigora. Fontes: [Agência Câmara](https://www.camara.leg.br/noticias/1209479-MP-SOBRE-TRIBUTACAO-DE-INVESTIMENTOS-E-RETIRADA-DE-PAUTA-E-PERDE-A-VALIDADE), [COAD](https://coad.com.br/home/noticias-detalhe/134038/mp-sobre-tributacao-de-investimentos-e-retirada-de-pauta-e-perde-a-validade).
- **LC 224/2025:** IRRF do JCP passou de 15% para **17,5%** a partir de 01/01/2026. Fonte: [PwC Tax Intelligence ed. 42](https://www.pwc.com.br/pt/thinking-about-taxes/tax-intelligence/2025/tax-intelligence-express-ed42-publicacao-da-lc-n224-25.pdf).
- **Lei 15.270/2025:** retenção sobre dividendos acima de R$ 50 mil/mês e IRPFM. Não alcança este perfil. O texto oficial não foi lido; a fonte é secundária.
- **ETF de renda variável na B3:** 15% sobre o ganho, **sem** a isenção de R$ 20 mil, que vale só para ações. Fonte: [B3 Bora Investir](https://borainvestir.b3.com.br/noticias/imposto-de-renda/renda-variavel-imposto-de-renda/de-lucros-a-dividendos-como-declarar-etfs-no-imposto-de-renda-2026-sem-erro/).
- **Distribuição de ETF de renda variável:** 15% retido. *Plausível*, porque a fonte é de gestora.
- **FII:** rendimento isento para pessoa física, nas condições usuais. Venda tributada em 20% sem isenção.
- **Renda fixa:** tabela regressiva de IR (22,5% a 15%) e IOF regressivo até 30 dias, sem mudança.
- **FGC:** R$ 250 mil por CPF e por conglomerado, com teto de R$ 1 milhão a cada 4 anos. A fonte é secundária.

### 6.3 Achados refutados
- **"ETFs e FIIs aparecem como Ações 44% na Carteira" (1.A8, 4.A1, 5.A8):** é artefato do ambiente de avaliação. O StatusInvest responde 403 a este host. A produção classificou certo em todos os 46 planos e nas 8 capturas semanais. O que sobra é robustez, tratada no item 2 do roteiro.
- **Causa "classe crua do Ghostfolio em `exposure.py`" (5.A8):** errada. As posições já chegam classificadas por `classify_ticker`.
- **"A cascata e o `max(peso, piso)` são equivalentes" (2.A4):** errado. Com o teto de 15%, o piso recebe só 15% do aporte. A regra `max` mandaria tudo para o piso.

### 6.4 Limitações
- As simulações supõem preço constante, sem custos nem IR. A divergência do item 2.2 foi simulada, não observada em produção, porque a compra ainda não ocorreu.
- Os níveis do Ibovespa e do IMA-B na janela e as taxas e composições dos ETFs vêm de agregadores. Não foram conferidos nos regulamentos.
- Não houve estudo brasileiro verificável sobre taxa de retirada segura. A faixa de 3 a 4% é uma convenção internacional conservadora.
- Com 7 semanas de série, nada aqui conclui sobre o **desempenho** da carteira em si, só sobre como ele é medido e exibido.
- A frequência de quedas do StatusInvest em produção foi inferida pela ausência de sintomas. Os logs do container não foram lidos.
