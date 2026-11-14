# Pomar

**Planejador de aportes mensais na B3 para manter a carteira na meta.**

App web pessoal para planejar aportes na B3. Você define uma **carteira alvo** — quanto cada
classe (Ações, FIIs, ETFs, BDRs e Renda fixa) deve pesar e, dentro de cada classe, quais itens
a compõem e com que percentual. Ao aportar, você informa quanto tem disponível e o Pomar
responde **quantas cotas comprar de quê** para chegar mais perto dessa carteira.

O app não escolhe ativos por você e não dá nota a ninguém: a seleção é sua, e a recomendação é
aritmética de rebalanceamento por APORTE — quem está mais longe do peso-alvo recebe mais, e
nada precisa ser vendido.

O objeto central é o **canteiro**: a carteira alvo é o leito, a largura de cada cova é o peso
alvo da classe e a altura preenchida é quanto você já tem. Vazio é onde plantar.

As abas são **Plantar** (o aporte), **Carteira** (atual × alvo, rendimento e composição),
**Alvo** (onde a carteira alvo é definida) e **Reserva** (renda fixa). É instalável na tela
inicial do celular.

Métricas de stock-picking — preço-teto de Bazin, Yield on Cost, P/L, P/VP, ROE, proventos por
ano — aparecem só em `/ativo/:ticker` de **ação e FII**, o legado de uma estratégia anterior de
dividendos. Elas não dizem nada sobre um ETF de acumulação, que não tem lucro por ação nem
histórico de dividendo que sustente um teto.

> ⚠️ Conteúdo educativo. **Não é recomendação de investimento.** Confira os dados antes de operar.

**Fontes:** carteira via [Ghostfolio](https://ghostfol.io) (somente leitura); dados de mercado
via [Fundamentus](https://www.fundamentus.com.br), [StatusInvest](https://statusinvest.com.br) e
[brapi.dev](https://brapi.dev).

---

## Instalação

Requisitos: **Docker** com Compose, uma instância do **Ghostfolio** acessível e um token grátis
da **brapi**.

```bash
git clone git@github.com:iacanaweber/pomar.git
cd pomar
cp .env.example .env      # preencha (veja abaixo)
docker compose up -d --build
```

Acesse **`http://<ip-do-servidor>:3334`** e entre com a sua `APP_PASSWORD`. O celular na mesma
rede abre o mesmo endereço — a interface é mobile-first, com a navegação fixa no rodapé.

### Instalar no celular

No Chrome (Android), menu → **Adicionar à tela inicial**; no Safari (iOS), compartilhar →
**Adicionar à Tela de Início**. O app abre em tela cheia, sem barra do navegador.

Uma ressalva honesta: **não há cache offline.** Service worker exige HTTPS (ou `localhost`), e
servido em `http://<ip-da-lan>:3334` ele nunca registra. A pilha existia e foi removida em vez
de mantida inerte — eram ~150 linhas que jamais executaram. Instalação e modo standalone
seguem funcionando pelo manifest; o que o Chrome cria é um atalho, não um WebAPK. Se um dia o
app for servido por HTTPS, o offline volta como trabalho próprio.

### O mínimo do `.env`

| Variável | Para quê |
|---|---|
| `APP_PASSWORD` | **Obrigatória.** Senha única que protege a API (ela expõe sua carteira). Sem ela, as rotas respondem 503. |
| `GHOSTFOLIO_URL` | Endereço do Ghostfolio alcançável **pelo container** (ex.: `http://192.168.0.10:3333`). |
| `GHOSTFOLIO_ACCESS_TOKEN` | *Security Token* da sua conta Ghostfolio (Settings → Security Token). |
| `BRAPI_TOKEN` | Token grátis em [brapi.dev/dashboard](https://brapi.dev/dashboard). |
| `WEB_PORT` | Porta web pública (padrão **3334**). |
| `COOKIE_SECURE` | `false` em HTTP/LAN (padrão); **`true` só sob HTTPS** — em HTTP, `true` impede o login. |

O `.env.example` documenta as demais (cache, CORS, backup, sessão).

### Primeiro uso

1. Abra a aba **Plantar** → **Montar carteira alvo**.
2. Defina as metas por classe (somando 100%) e, em cada classe, os itens e seus pesos
   (também somando 100%). O botão *"Usar pesos atuais da carteira"* semeia a partir do que você
   já tem no Ghostfolio.
3. Na aba **Reserva**, marque quais contas contam no patrimônio e informe a liquidez de cada
   uma (veja abaixo).
4. Volte ao Plantar, informe o aporte e gere as recomendações.

---

## Como a renda fixa entra na carteira

A renda fixa deixou de ser só um rastreador ao lado da carteira: ela é uma **classe** como as
outras. Três decisões, por conta:

| Campo | O que muda |
|---|---|
| **Conta no patrimônio** | Só contas marcadas entram no total, nos gráficos e no cálculo dos alvos. O padrão é **não** contar — nenhuma conta antiga mudou de comportamento sozinha. |
| **Propósito** | `investimento` ou `reservado para outro fim`. O segundo (a conta que provisiona o IR, por exemplo) **nunca** entra na carteira, mesmo marcado. |
| **Liquidez** | `resgate imediato`, `janela/vencimento` ou `carência`. Só a primeira satisfaz o **piso da reserva**. |

Os itens da cesta de Renda fixa não são tickers: são **tags de indexador** (CDI, Selic, IPCA,
prefixado, LCI, LCA, poupança, ou o que você criar). Um ETF de renda fixa (IMAB11, IRFM11) pode
receber uma tag e ser atribuído ao bucket `RENDA_FIXA` — a atribuição manual tem precedência
sobre a classificação automática.

### Piso da reserva

Não existe reserva de emergência separada: ela mora no mesmo Tesouro Selic que é sua alocação
em renda fixa, e duplicar o conceito faria o mesmo dinheiro aparecer duas vezes. O que existe é
um **piso em reais** dentro da classe:

```
alvo da renda fixa (R$) = max(peso da classe × patrimônio, piso corrigido)
```

Com piso de R$ 30.000, peso de 20% e patrimônio de R$ 100.000, o alvo é R$ 30.000. Conforme o
patrimônio cresce, o piso perde relevância sozinho. Um saque faz o déficit reaparecer, e ele
tem prioridade absoluta no próximo aporte.

**Em R$ ou em meses de custo de vida.** O piso pode ser um valor fixo ou `custo mensal ×
meses` ("seis meses do que eu gasto"), que diz de onde o número vem. Os dois passam pela
mesma correção pelo IPCA, e a data-base do modo meses é a data do custo informado. O
padrão é o valor fixo.

**Só conta de resgate imediato satisfaz o piso.** Uma LCI travada por dois anos soma no peso
percentual da classe, mas não no piso — mostrar a reserva como cumprida enquanto o dinheiro
está preso é exatamente a falha que a reserva existe para evitar.

**Correção pelo IPCA (opcional).** Um piso nominal encolhe: a 4,5% ao ano, R$ 30.000 valem o
equivalente a ~R$ 19.000 em dez anos, e o número na tela nunca avisa. Ligando a correção, o
piso sobe alguns reais por mês (e o plano pede aportes residuais na renda fixa de vez em
quando — é o comportamento correto). Falha do Banco Central não quebra a tela: cada IPCA lido
fica salvo mês a mês no banco, e quando o Banco Central não responde o piso é corrigido pelo
último valor salvo, com a tela dizendo até que mês ele vai. Só sem nada salvo o piso volta ao
nominal, com aviso.

### Ordem de prioridade do aporte

1. **Déficit do piso da reserva** — só cobrível por conta de resgate imediato, e limitado
   pelo *máximo do aporte para o piso* (Plantar → Ajustes avançados). Sem esse teto, um
   déficit grande come aportes inteiros por meses e a bolsa fica parada no período.
2. **O que sobra** é disputado por todas as classes **proporcionalmente ao déficit em R$**
   — a renda fixa concorre em pé de igualdade com ações, FIIs e ETFs, e quem está mais
   defasado leva a maior fatia. A parte que couber à renda fixa é rateada entre as tags de
   indexador.

O teto é teto, não cota: com o piso já composto não há déficit e ele não faz nada. Em 100%
(o padrão) o piso tem a prioridade absoluta de sempre.

Como a compra de renda fixa é manual, a saída é uma instrução em reais (nunca quantidade de
cotas), com atalho para lançar o novo saldo na conta sugerida.

### Quanto falta, em tempo

A coluna **Falta** diz quanto cada classe pede hoje, mas somá-la não dá o aporte
necessário: cada real aportado aumenta o patrimônio, e com ele o alvo das outras classes.
Embaixo da tabela, a linha **"Para chegar ao alvo sem vender"** dá o total certo. Sem
vender, a classe mais acima do peso só volta a ele quando o resto cresce, então o
patrimônio final é `max(capital da classe ÷ peso)`, com o déficit do piso somado à renda
fixa. O total é calculado sobre o capital que segue o alvo: o legado fica de lado e é
informado.

O prazo usa o **ritmo de aporte** real: a média do dinheiro líquido que entrou nos últimos
12 meses completos (ou nos que existirem, enquanto a carteira tem menos de um ano),
contando compras e vendas do Ghostfolio e aportes e resgates da renda fixa, com os
proventos descontados. Um ano inteiro já contém o 13º, as férias e o mês fraco, e a média
dele é o que entrou no ano ÷ 12. Ao lado vem o **ritmo recente**, a mediana dos três
últimos meses: o contraponto conservador, que um 13º aportado de uma vez não infla.
O "mês" do ritmo é o **mês de aporte**, do dia 27 do mês anterior ao dia 26, com o nome do
mês em que termina (novembro = 27/10 a 26/11): o salário cai na virada, e o aporte dele
sai ora no dia 28, ora no dia 2. No mês do calendário isso fazia um mês com dois aportes e
outro com nenhum. O dia de início é a constante `CYCLE_START_DAY` em `services/pace.py`.
O ritmo tem card próprio, logo abaixo do Hoje vs Alvo (na Carteira e no Plantar): o valor,
de quais meses ele sai, as barras mês a mês com a média por cima, e o ritmo recente.

O "máximo do aporte para o piso" dos Ajustes avançados do Plantar vale para o plano que se
calcula, e o diagnóstico ao lado responde a ele na hora. A Carteira usa o padrão salvo; o
Plantar avisa enquanto o ajuste não estiver salvo. Quando o piso tem teto por aporte, o prazo é o maior entre
o do total e o do piso no ritmo dele. Tudo a preço constante, sem projeção de
rentabilidade. "Ritmo abaixo do habitual" só aparece com dois meses lentos seguidos.

---

## Curva de rendimento

Comparar a evolução do VALOR da carteira com o Ibovespa é incorreto: o valor cresce por
aporte, não só por rentabilidade, e sem correção qualquer carteira que aporta "bate o
índice". A aba **Carteira → Rendimento** mostra duas medidas, que respondem perguntas
diferentes:

- **TWR** (ponderado pelo tempo) — "quão boas foram as escolhas". Neutraliza aportes e
  resgates encadeando os retornos entre snapshots semanais, com ponderação por **Dietz
  modificado** (cada fluxo pesa pela fração de dias que passou aplicado). É o único
  comparado com índice, porque índice não recebe aporte.
- **XIRR** (ponderado pelo dinheiro) — "quanto o meu dinheiro rendeu". Sensível a QUANDO
  o dinheiro entrou, e por isso não se compara a índice.

**Nada é anualizado abaixo de um ano.** Com poucas semanas de série, "+6% no período" vira
"+57% a.a." e o número passa a ser lido como projeção. Antes de um ano a tela mostra o
retorno do período ("+6,1% em 7 semanas"), e o XIRR é resolvido com a própria janela como
unidade de tempo. O solver varre a curva inteira em vez de partir de um chute: quando mais
de uma taxa fecha os fluxos, ele devolve a menor e avisa.

**Os fluxos vêm das duas fontes**, porque metade do patrimônio nunca esteve no Ghostfolio:
as transações de renda variável saem do Ghostfolio (`/api/v1/activities`) e os aportes e
resgates de renda fixa dos lançamentos do próprio app. Um dividendo entra como *saída*: o
preço cai ex-dividendo e o dinheiro sai do que é medido, então sem registrar a saída o TWR
leria a queda como prejuízo.

A tela tem três cards sob um seletor de período (3 meses, 6 meses, 1 ano, Tudo) que vale
para os três, com a leitura compartilhada (arrastar o dedo num move a semana dos outros):

- **Sua carteira × referências** — a curva do TWR contra os índices ligados, e quanto a
  carteira ficou acima ou abaixo da **sua estratégia**, em pontos percentuais.
- **Quanto foi aporte, quanto foi rendimento** — o patrimônio, o XIRR e a linha do
  dinheiro líquido que entrou desde o início da janela (a mesma conta do "aporte ×
  rendimento"). O vão entre as duas é o rendimento: verde onde o patrimônio passou do que
  entrou, vermelho onde ficou abaixo.
- **Semana a semana** — o retorno de cada semana em barra, com o CDI médio da janela como
  linha de referência. Uma semana sozinha é ruído; o gráfico serve para achar a semana que
  explica um salto da curva.

Trocar o período mantém a janela anterior na tela até a nova chegar, e as comparações
ligadas ficam lembradas no navegador.

Os gráficos são desenhados na largura real da tela, não num desenho fixo esticado: no
celular o texto continua do tamanho de texto.

**Cada série tem cor e traço fixos**: ligar ou desligar uma comparação nunca repinta as
outras. Nove séries não cabem em matizes que um daltônico separe, então a identidade vem
de três canais juntos: a cor, o traço (sólido, tracejado, pontilhado, traço-ponto) e o
nome escrito na ponta da linha. "Sua estratégia" usa o mesmo verde da carteira,
tracejado, e vem sempre logo depois dela: é o plano ao lado da execução.

### Índices

| Índice | Fonte |
|---|---|
| Ibovespa | brapi `^BVSP` |
| CDI, IPCA, Dólar | Banco Central (SGS 12, 433, 1) |
| IFIX, IMA-B, IRF-M, S&P 500 | **ETF como proxy** (XFIX11, IMAB11, IRFM11, IVVB11) |
| Sua estratégia | pesos da sua própria carteira alvo |

Os quatro marcados como proxy não têm API pública gratuita; um ETF tem taxa de
administração e desvio em relação ao índice, e a tela diz isso. O S&P entra **em reais**
de propósito — é o que você efetivamente ganha, com o câmbio embutido.

O **benchmark composto** ("Sua estratégia") é o único comparável metodologicamente
defensável: confronta a execução da estratégia com a estratégia. O Ibovespa fica como
referência cultural, não como critério.

**Índice sem dado na semana vira lacuna**, como a semana perdida da carteira: um nível de
mais de seis dias é de outra semana, e repeti-lo desenhava um trecho plano que não existiu
(o IPCA, mensal e publicado com atraso, é a exceção). O composto fica em branco na semana
em que um componente falhou, em vez de trocar de receita só naquela semana.

### Captura

Semanal, fechando no domingo, chave `yyyy-Www`. O container pode estar desligado no
domingo, então a captura não é um alarme que se perde: no boot e a cada 6 horas o app
pergunta "a semana corrente já foi gravada?" — e a resposta é idempotente. Captura fora da
janela é marcada como atrasada, e **semana perdida vira lacuna**, nunca valor inventado
com o preço de hoje. Com menos de quatro pontos a tela mostra tabela em vez de gráfico.

**A renda fixa entra projetada até o domingo.** O saldo das contas é lançado à mão, e uma
conta atualizada na quarta entraria no ponto de domingo sem os dias que rendeu desde então.
Na captura, cada conta cujo último saldo é anterior ao domingo é projetada pela taxa
histórica dela mesma (a do "histórico" da aba Reserva), e o ponto guarda o saldo lançado ao
lado do estimado. A curva marca essas semanas com um anel vazado. Quando o saldo real chega,
o ponto já gravado não muda: a diferença entra na semana seguinte, e o TWR acumulado
continua certo, porque o valor de um domingo fecha uma semana e abre a outra. Não há
estimativa para conta com menos de um mês de pregão de histórico, com taxa zero ou negativa,
ou parada há mais de três meses de pregão: aí vale o saldo lançado. É a única exceção ao
"nunca valor inventado", e vale só para semana capturada; semana ausente segue lacuna.

Sem o Ghostfolio a semana **não é gravada**: a renda variável entraria como zero e a série
congelaria uma queda falsa do tamanho da bolsa. A semana fica em aberto para a próxima
tentativa, e se o domingo passar da janela sem captura, a Carteira e o Plantar avisam que
ela está atrasada.

---

## Projeção

A aba **Carteira → Projeção** projeta o patrimônio no prazo escolhido (1, 5, 10, 20 ou 30
anos; até 5 anos o gráfico anda mês a mês, depois ano a ano), sempre em **reais de hoje**: o aporte sobe com a inflação e a taxa é o retorno ACIMA dela. Um número
nominal de 30 anos parece riqueza e não é.

- **Taxas fixas e baixas: 2%, 3,5% e 5% ao ano reais.** Nunca o rendimento realizado da
  carteira: semanas de série não dizem nada sobre décadas, e projeção otimista é o erro que
  só aparece tarde. A faixa entre 2% e 5% fica desenhada; o cenário escolhido, em destaque.
- **O aporte parte do ritmo medido** (a média do dinheiro líquido dos últimos 12 meses, a
  mesma do "Quanto falta, em tempo"), com o ritmo recente a um toque; sem ritmo, do aporte
  habitual. Ele pode ser trocado
  na tela para ver o "e se", sem salvar nada.
- **Renda/mês** é 3,5% ao ano do patrimônio projetado, **sem o piso da reserva** (dinheiro
  de emergência não paga aposentadoria), antes de IR. Retirar de 3% a 4% é convenção
  internacional conservadora; não há estudo brasileiro verificável.
- A linha tracejada é o que saiu do bolso; o vão até a projeção é o rendimento. A frase
  "aportar R$ 500 a mais por mês soma ≈ R$ X" está lá porque a variável que está na mão de
  quem aporta é o aporte, não o retorno.

É linha reta: a bolsa não sobe assim, e a ordem dos anos ruins pesa perto da retirada.

---

## Rótulos por dimensão

Em vez de uma coluna por ideia nova, o app tem rótulos `(dimensão, código)` e atribuições com
peso. Três dimensões hoje:

- **`bucket`** — a cesta em que o ativo é comprado. É a **única** que dirige a compra, e vence
  a classificação automática.
- **`indexer`** — a que indexador a aplicação rende. São os itens da cesta de Renda fixa.
- **`geography`** — Brasil ou Internacional. **Só visualização.**

Metas vinculantes em duas dimensões independentes formam um sistema sobredeterminado, sem
solução para a maioria das combinações — por isso a geografia tem meta *informativa*, com
desvio em p.p., e nenhum efeito sobre o que o app manda comprar.

A geografia tem defaults curados por ticker (`backend/app/data/geography.py`), com fallback por
sufixo, e a tela distingue o rótulo herdado do escolhido por você. A classificação é por
**domicílio do ativo, não por origem da receita**: empresa brasileira com receita majoritariamente
externa continua `BR`.

### Ativos fora do alvo

Uma posição cujo peso-alvo é zero (a classe foi a 0%, ou o ticker saiu da cesta) recebe o
estado `LEGACY` e **não tem razão ao alvo**: sem alvo, "desvio percentual" não é um número
pequeno, é um número que não existe. Ela ganha seção própria na Carteira, com valor em R$ e
participação no patrimônio — nunca uma barra de progresso contra denominador zero.

A preferência **"contar o que está fora do alvo no patrimônio"** (padrão: sim) decide a base
dos alvos em R$. Contando, a carteira fica subalocada até a venda, que é o retrato
aritmeticamente honesto.

### Persistência

Preferências, watchlist, renda fixa e histórico de planos ficam em SQLite no volume Docker
`pomar-data` — sobrevivem a `up --build`. O histórico de planos é gravado e exposto em
`GET /api/plan/history`, mas **nenhuma tela o lê ainda**: o que o Plantar restaura é apenas o
último plano, via `/api/plan/latest`. Backup atômico:

```bash
docker compose exec backend python -c \
  "import sqlite3;s=sqlite3.connect('/app/data/pomar.db');d=sqlite3.connect('/app/data/backup.db');s.backup(d)"
```

---

## Desenvolvimento

```bash
# backend (FastAPI, Python >= 3.10)
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
APP_PASSWORD=dev DEBUG=true uvicorn app.main:app --reload   # http://localhost:8000/docs
pytest

# frontend (React + Vite)
cd frontend
npm install
npm run dev      # http://localhost:5173 (proxy /api -> :8000)
npm test
npm run build
npm run gen:api  # regenera src/api/schema.d.ts a partir do backend em DEBUG
```

```
backend/   FastAPI
  api/          rotas + autenticação por senha
  services/     allocation (rebalanceamento), analysis (fatos do ativo), universe, reserve…
  providers/    Fundamentus · StatusInvest · brapi · Ghostfolio
  repositories/ SQLite com migrações aditivas
frontend/  React + Vite; tipos gerados do OpenAPI
```

**Onde ajustar o comportamento:** a carteira alvo é editável em `/alvo` e é o que define todas
as recomendações; o ticket mínimo fica em "Ajustes avançados" no Plantar e o piso da reserva na
aba Reserva; a watchlist inicial está em `backend/app/data/watchlist.py`, os defaults de
geografia em `backend/app/data/geography.py`, os rótulos embutidos em
`backend/app/data/labels_seed.py` e os textos dos tooltips em `backend/app/data/glossary.py`.

**Ícone:** `cd frontend && node scripts/gen-icons.mjs` regenera os PNGs, o favicon e o SVG a
partir da geometria no próprio script (sem dependência).

**CSS:** `node scripts/css-audit.mjs snapshot` reduz o `index.css` a «seletor -> valor
computado» (aplicando declarações em ordem e deixando shorthand apagar longhand anterior).
Diff vazio entre dois snapshots prova que a cascata por seletor não mudou — é a rede de
segurança para fundir duplicatas ou reordenar seções, já que o projeto não tem regressão
visual. `node scripts/css-audit.mjs dupes` lista os seletores declarados mais de uma vez e
quais propriedades de fato colidem.

**Fontes:** IBM Plex Sans (corpo, UI e todo número) e Fraunces (marca, título de página e
h2) são servidas pelo próprio nginx a partir de `frontend/public/fonts/`, com a versão no
nome do arquivo. Os `.woff2` são commitados, como os PNGs de ícone — subsetar é passo de
AUTORIA, nunca de build: a imagem `node:20-alpine` não tem Python.

Para regerar (só quando a lista de caracteres ou a escolha de eixos mudar):

```bash
# 1. ambiente descartável, FORA do repositório — fonttools não é dependência do projeto
python3 -m venv /tmp/fontenv
/tmp/fontenv/bin/pip install "fonttools[woff]>=4.50" brotli   # brotli é obrigatório p/ woff2

# 2. a lista de codepoints sai do próprio código
cd frontend && node scripts/font-charset.mjs

# 3. fixa os eixos que são escolha estética, mantém os que são função
/tmp/fontenv/bin/fonttools varLib.instancer 'Fraunces[SOFT,WONK,opsz,wght].ttf' \
  SOFT=12 WONK=1 opsz=14:40 wght=400:700 -o fraunces-inst.ttf
/tmp/fontenv/bin/fonttools varLib.instancer 'IBMPlexSans[wdth,wght].ttf' \
  wdth=100 wght=400:700 -o plex-inst.ttf

# 4. subset + compressão
/tmp/fontenv/bin/pyftsubset <arquivo>-inst.ttf \
  --unicodes-file=scripts/font-charset.txt --layout-features='*' \
  --layout-scripts=latn,DFLT --flavor=woff2 --with-zopfli \
  --output-file=public/fonts/<nome>-v1.woff2
```

Depois: **subir o `-v1` no nome**, nunca sobrescrever — é o nome versionado que autoriza o
`Cache-Control: immutable` do `nginx.conf`. E regerar o `unicode-range` do `@font-face` a
partir do cmap do arquivo pronto, em vez de copiar a faixa `latin` do Google (que não tem
`→` nem `−`, usados às dezenas aqui). Orçamento atual: 65,8 KB para as duas.

Duas propriedades das fontes que o CSS depende e que um upgrade pode quebrar em silêncio:
os dígitos da Plex já são tabulares por padrão (avanço 600 para todos), o que sustenta as
declarações `font-variant-numeric: tabular-nums`; e os da Fraunces são **proporcionais**,
por isso ela nunca é aplicada a número.

## Licença

[MIT](LICENSE). Conteúdo educativo; não é recomendação de investimento.
