# Revisão de UI e UX do Pomar (dezembro de 2026)

Duas críticas independentes revisaram o app inteiro:

1. **impeccable**: uma crítica de diretor de design, no modo *Operate*. Ela pontua as 10 heurísticas de Nielsen e avalia carga cognitiva, personas e especificidade, além de rodar um detector automático.
2. **ui-ux-pro-max**: uma auditoria por regra, em dez categorias: acessibilidade, toque, performance, layout, tipografia e cor, animação, formulários, navegação e gráficos. Cada achado foi medido no navegador (área de toque, contraste computado, `scrollWidth`, foco coberto, CLS).

Cada crítico trabalhou sem ver o outro, sobre uma **cópia dos dados reais**. Olharam a 360×780 e a 390×844 (claro e escuro) e a 1440×900, em todas as telas: Login, Plantar, as seis visões da Carteira, Alvo, Reserva, Previdência, ativo e Observando.

O coordenador juntou os dois relatórios e conferiu cada achado no código ou na captura. Depois decidiu o que entrava. O que tirava algo da tela, ou mexia numa decisão já tomada, virou pergunta ao dono do app.

A régua é a de sempre:
- **Alvo:** isso aproxima a carteira do alvo?
- **Legibilidade:** isso torna o desvio mais legível?
- **Correção:** projeção otimista é defeito.

O escopo foi **refinar a identidade**, não redesenhar. Ficaram de fora a troca de paleta, de fontes e a metáfora do canteiro.

> Nenhum valor monetário real aparece aqui.

---

## 1. Resumo

- **105 achados no total:** 49 do impeccable e 56 do ui-ux-pro-max. Quase metade se sobrepõe.
- **A nota do impeccable antes da revisão era 28/40** ("Good"). A heurística mais fraca era *consistência e padrões*, com nota 2/4.
- **Os dois críticos concordaram nos defeitos que mais pesavam:**
  - Na Carteira, **metade das visões ficava fora da tela** no celular, sem pista de rolagem.
  - **Nenhum botão, campo ou select usava a Plex.** O navegador punha a sans dele (Arial no Chromium), inclusive no campo do aporte.
  - **O zero do gráfico de desvio caía num lugar diferente em cada linha.** Barras iguais ficavam com tamanhos diferentes, justo no gráfico que existe para comparar desvios.
  - **A cor das roscas seguia a posição, não a entidade.** A renda fixa saía no verde dos ETFs.
  - **Faltava e sobrava trocavam de cor** entre a tabela do topo e a lista logo abaixo.
  - **As projeções de 30 anos saíam em centavos**, e o cenário conservador (2%) era o texto mais apagado da tela.
- **Três achados de destaque eram artefato da prévia.** Sem o cache Redis e sem resposta do StatusInvest, a cópia classificou ETFs e FIIs como "ações". Em produção a classificação está certa (ver §5).
- **Um achado de dados vale também em produção.** As referências de mercado do Rendimento têm uma semana sem cotação e um salto implausível. É trabalho de backend (ver §4.2). A tela agora avisa a lacuna.

## 2. Perguntas feitas ao dono do app

| Pergunta | Resposta |
|---|---|
| O "← voltar" da Reserva, que hoje é aba de topo, faz `navigate(-1)`. | Só aparece quando se chega pelo atalho do Plantar (`?conta=`). |
| O "Desvio por classe" repete a tabela Hoje × Alvo da mesma tela. | Manter os dois, com cores e casas decimais alinhadas. |
| Recolher a prosa longa: o "Para chegar ao alvo…" e as seções de cada conta da Previdência. | Recolher os dois. A frase do valor e do prazo fica à vista; o porquê vai para um toque. |
| Sinais do legado onde não há compra: a bolinha de risco em ETF e o fundo verde Bazin. | Tirar os dois. A bolinha fica só em ação e FII, com texto, e a frase do desconto continua. |

## 3. O que foi feito

### Lote 1: base do app e Carteira (`42a586f`)

- **Controles com a Plex:** botões, campos e selects herdam a família (`font-family: inherit`).
- **Foco por teclado:** não para mais atrás da barra fixa (`scroll-padding`).
- **Glossário:**
  - O ⓘ ganha 44px de alvo sem mexer no layout.
  - A caixa vai para o `<body>`, com posição fixa medida do gatilho. Dentro do cartão ela era cortada; fora dele, estourava a página.
- **Título da aba por tela** ("Carteira · Pomar").
- **Barra de status:** a cor segue o tema escolhido no app.
- **Abas em paisagem:** passam a respeitar a safe area.
- **Segmentado selecionado** marcado por fundo, como a aba.
- **Ritmo:** não cola mais no cartão seguinte no celular.
- **Login:** senha errada diz "Senha incorreta." (dizia "Sessão expirada."). A mensagem tem `role=alert` e o campo volta selecionado.
- **Carteira:**
  - O seletor de visão vira uma grade 3×2 no celular.
  - A visão mora na URL (`?ver=`), então voltar de um ativo devolve a visão de onde se saiu.
- **Desvio:**
  - As linhas dividem as colunas (subgrid), e o zero cai no mesmo x em todas.
  - Falta em seiva, sobra em sereno, como na tabela do topo.
  - Por classe, com 1 casa e com a escala ← │ →.
  - A nota da base não repete o número quando as bases coincidem.
  - O legado agrupado aparece como "inclui X".
- **Roscas:**
  - A cor vem da entidade: a classe, ou a rampa da classe do ativo.
  - O centro diz a base, renda variável ou patrimônio.
  - A legenda perde o cromado de botão do navegador.
- **Rendimento:** avisa as semanas sem cotação de referência.
- **Pequenos ajustes:**
  - Notas do cartão do topo em 14px (estavam maiores que os dados).
  - "−N%" no escuro com contraste AA.
  - Nota longa com medida de 70 caracteres.
  - A nota do interruptor da previdência não empurra mais o seletor.

### Lote 2: Plantar (`1057acb`)

- **Plano restaurado:**
  - Diz de quando é e para quanto.
  - Com 3 dias ou mais, vira aviso: "posições e preços mudaram desde então; calcule de novo antes de comprar".
- **Campo do aporte vazio:** calcula com o aporte do último plano e o mostra no placeholder, que fica apagado e sem negrito.
- **Classe com meta 0% e sem cesta:** nasce desmarcada, como "fora do alvo" e sem o ocre de aviso. Marcada, não fazia nada, e todo plano voltava com "Sem composição".
- **"Por que esse prazo"** recolhido (resposta 3).
- **Sinais do legado (resposta 4):** a bolinha de risco virou o chip do semáforo com texto, só em ação e FII. O fundo Bazin ficou só em cartão com compra.
- **Valores do título das compras** em Plex. A Fraunces tem dígitos proporcionais.
- **"Calculando · N s"** enquanto o plano é calculado.
- **Esqueletos** seguram o lugar do diagnóstico e do ritmo enquanto carregam, para o formulário não pular sob o dedo.
- **Ritmo de aporte:** o ritmo recente ganha um traço na altura da mediana, sobre os meses de onde ela sai.
- **Tabela Hoje × Alvo:** "Renda fixa" quebra com recuo pendente.
- **Rampa por classe:** amplitude menor no escuro, onde os degraus menores sumiam no trilho.
- **Backend:** "2,9 p.p. abaixo do alvo" agora com vírgula.

### Lote 3: Projeção e Previdência (`149c5aa`)

- **Sem centavos no futuro:** projeções de anos à frente saem na forma compacta, e a renda projetada é arredondada à dezena. Hoje segue exato.
- **Faixa de 2–5%** de cada prazo em 13px (era 11).
- **Projeção da Carteira:** quando o ritmo recente é menor que a média, uma linha diz quanto daria nele. A média continua sendo o padrão.
- **Previdência:**
  - "Só inflação" aparece na mesma linha do saldo projetado.
  - A tabela traz o saldo logo depois do prazo. Antes ele era a última coluna, escondido atrás da rolagem.
  - "Crescimento dos aportes" e "Escada" de cada conta ficam recolhidos, com o valor em uso no resumo (resposta 3).
  - O seletor de conta empilha no celular.
  - O subtítulo da conta não corta mais com reticências.
  - "Informar CNPJ" ganha 44px de alvo.
- **Tabelas que rolam** ganham sombra na borda de onde ainda há conteúdo.

### Lote 4: Alvo, Reserva e ativo (`56e5cf9`, `6639bdf`)

- **Alvo:**
  - Os campos das metas ganham borda, 16px e "%".
  - "Salvar metas" vira botão, apagado enquanto não há mudança.
  - O título de cartão fica igual ao dos outros cartões.
  - Classes com meta 0% recuam pela cor, não por opacidade.
  - "+legado" vira "+ agrupar legado".
  - "Metas somam 100%" aparece sem casas decimais quando a soma é inteira.
- **Reserva:**
  - O título é "Reserva", como a aba.
  - "Voltar" condicional (resposta 1).
  - "Arquivar" recua para o cinza: é reversível. O vermelho fica para a lixeira, que apaga.
  - Lixeira com 44px.
  - Métricas em grade de 3.
- **Ativo:**
  - Classe pelo nome do app, sem o setor repetido.
  - Fundamentos com vírgula e meses "ago/2026".
  - Os selects empilham em vez de cortar a opção.
  - "Voltar" sem histórico cai na Carteira por ativo.
- **Alvos de toque:** o prazo da Projeção e o "Sair" ganham 44px.

### Conferência pelos críticos (`0df2a23`)

Cada crítico conferiu, na mesma prévia, o que tinha sido implementado da sua lista.

- **ui-ux-pro-max:** 44 dos 45 itens confirmados. O que faltava era o trio da Reserva, que ainda quebrava (UX-47).
- **impeccable:** 31 dos 41 itens corrigidos e o resto parcial. Dos parciais, 4 eram parciais por escopo combinado.

Os dois acharam regressões novas, todas corrigidas neste commit:

- **Rótulos do eixo Y (P2).** A plaqueta da cor do card, posta para separar o rótulo das barras, cobria as linhas e a origem das curvas. Voltou o halo, e a calha de rótulos ficou como ideia (§4.1).
- **Trio da Reserva.** Ele começa sempre numa fileira própria, e os valores se alinham pela base.
- **Aviso de plano velho.** Encostava no cartão seguinte, e o ícone ficava sozinho na primeira linha.
- **Tabela da Projeção.** Com a faixa em 13px, ela voltou a rolar. A faixa virou "1,2–1,9 mi" numa linha, e o ⓘ do cabeçalho não passa mais da última coluna.
- **Tooltip.** Descia sobre a barra de abas do celular.
- **Sombra de rolagem.** Em preto, sumia no tema escuro.
- **Selo de risco.** Usava o triângulo do semáforo, que no app quer dizer posição contra o preço-teto.
- **Ajustes pequenos:**
  - "Editar" do piso ficou com 39px de largura.
  - Fatias de ETF quase iguais no escuro, sem separador.
  - Botão desabilitado com o cursor de espera.

## 4. Ideias que ficaram para depois

### 4.1 Interface

| Ideia | Por que ficou | Esforço | O que destrava |
|---|---|---|---|
| **Hierarquia de títulos** (F43, UX-39). Os títulos de cartão são `h3` logo abaixo do `h1`, sem `h2`. | É mecânico (cerca de 30 títulos e uma classe de título de cartão) e não muda nada na tela. O ganho é para leitor de tela, que o dono não usa hoje. | M | Uma passada de acessibilidade dedicada. |
| **Peso atual × alvo no /ativo** (F6). Uma linha "na cesta: N% → alvo N% · falta R$ X" no detalhe de cada ativo da cesta. | É feature nova, e o detalhe do ativo é tela pouco visitada. | P–M | Reusar a linha de `PortfolioVsTarget`. |
| **"Inclui X" também no cartão do plano** (F16, parte). O Plantar não diz que o ticker de compra soma o legado agrupado. | O cartão vem do backend, e o plano não carrega o `also`. | P–M | O backend devolver os tickers agrupados em cada item. |
| **Taxa na ponta de cada linha da Projeção** (F34). | Não cabe na margem de 66px do celular. A taxa escolhida já aparece na leitura. | P | Uma legenda curta sob o gráfico, ou aumentar a margem só no desktop. |
| **"Só inflação" como linha no gráfico da Previdência** (F36, parte). | O número já está na leitura. A linha pede um traço sobre a área empilhada. | M | Um modo de série tracejada no `StackedArea`. |
| **Agrupar as 10 pílulas de série do Rendimento** (F41). | É reorganização média de um controle que o dono já usa e lembra. | M | Subtítulos "Bolsa / Renda fixa / Preços", mantendo cor e traço fixos. |
| **Retorno negativo sem o vermelho de erro** (F40). No app, vermelho quer dizer erro; no mercado, quer dizer queda. | É questão de gosto e de hábito, que cabe ao dono decidir. | P | Uma resposta dele. |
| **Esqueleto também na Carteira** (UX-15, parte). | O pulo que importava era o do Plantar, onde o foco está no campo do aporte. | P | Repetir o padrão do Plantar. |
| **Tabela Hoje × Alvo em 13px no celular** (UX-35). | A 360px, com 13px, a coluna Falta sai cortada. Hoje são 13px só a partir de 420px. | P | Encurtar a célula "sobra R$ X" ou o rótulo da classe. |
| **Tirar a coluna constante "Antes do 1º extrato"** da tabela da Previdência (UX-12). | Tiraria algo da tela, então precisaria de pergunta. O saldo já foi para a 2ª coluna e há sombra de rolagem. A tabela ainda rola no celular. | P | Uma resposta do dono. |
| **Calha para os rótulos do eixo Y** (F19, UX-24). Os rótulos ficam dentro da área do gráfico, só com halo, e se misturam às barras saturadas. | A plaqueta opaca cobria os dados (regressão P2) e foi desfeita. Uma calha de cerca de 44px custa largura de gráfico no celular, onde ela é curta. | M | Decidir entre a calha só nos gráficos de barra e a calha em todos. |
| **Cores fixas na rosca por geografia** (F5, parte). Ela ainda colore pela posição. | Geografia não tem matiz própria, e as cinco matizes que existem são das classes. | P | Um par de cores para Brasil e exterior no `lib/viz.ts`. |
| **Tocar no texto sublinhado abre o glossário** (F25, parte). Hoje só o ⓘ abre. | O texto ancorado às vezes está dentro de um `<label>`, onde o toque também focaria o campo. | P | Abrir pela âncora só quando ela não está num rótulo de campo. |
| **Esqueleto do tamanho do conteúdo** (UX-15, parte). O CLS do Plantar caiu de 0,94 para 0,54. | O bloco reserva menos altura que o diagnóstico real. | P | Um bloco de esqueleto com a altura do Hoje × Alvo. |
| **"Só inflação" aparece duas vezes na Previdência** (conferência, R7): na leitura e na frase logo abaixo. | Tirar a frase seria tirar algo da tela. A da leitura acompanha o mês lido; a frase dá o fim. | P | Uma resposta do dono. |

### 4.2 Dados e backend

- **Referências de mercado do Rendimento (F18).**
  - *O que se viu:* as séries do brapi (Ibovespa, IFIX, IMA-B e IRF-M) não têm a semana de 23/10/2026. Na semana de 9/10, quatro delas saltam vários pontos percentuais juntas, e o salto se desfaz duas semanas depois. Um IMA-B que sobe cerca de 5% numa semana é implausível. O CDI, o IPCA e o dólar (BCB) estão íntegros. O servidor devolve `warnings: []`, e o "Contra sua estratégia" é calculado em cima dessas séries.
  - *O que fazer:* preencher a semana faltante pela série histórica do brapi. Detectar salto atípico (por exemplo, mais de 3 desvios-padrão contra a própria série) e emitir `warnings`. Conferir a semana suspeita contra outra fonte.
  - *Esforço:* M, backend.
- **Classe do ativo dependente do StatusInvest e do cache.** Na prévia, sem Redis e sem resposta do StatusInvest, ETFs e FIIs viraram "STOCK". O resultado foi a visão Por classe contradizendo o Alvo, e o /ativo de um ETF mostrando preço-teto de Bazin. Em produção isso aconteceria se a fonte e o cache caíssem juntos.
  - *O que fazer:* classificar pela cesta do alvo antes da fonte, ou guardar a última classe conhecida (a tabela `last_known` já existe).
  - *Esforço:* M, backend.

## 5. Recusadas

| Achado | Motivo |
|---|---|
| F4, F6, F8, UX-04, UX-18: ETF tratado como ação ("Por classe", Bazin no ETF, "STOCK" no cabeçalho). | Artefato da prévia. Em produção a classificação está certa. A fragilidade virou ideia (§4.2). |
| F29: fundir "Conta na carteira" e "Reserva líquida" quando têm o mesmo valor. | São conceitos diferentes que hoje coincidem. A linha mudaria de forma conforme os dados. |
| UX-42 (parte): focar `#conteudo` a cada troca de tela. | Roubaria o autofoco do campo do aporte no Plantar. |
| UX-23 (parte): o ticker do `h1` do ativo em Plex. | O ticker é identificador, não número de coluna. A regra dos dígitos proporcionais vale para números alinhados. |
| Detector do impeccable: Fraunces e a borda de `.tab`. | Falsos positivos. A Fraunces é escolha da identidade, e a borda tem raio 0. |
