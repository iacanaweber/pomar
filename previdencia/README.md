# Previdência: como capturar um extrato

Este é o guia para transformar um extrato de previdência privada (PGBL/VGBL) nos dados da aba
**Previdência** do Pomar. Serve para quem lê o extrato, você ou o Claude.

O caminho é sempre o mesmo:

```
extrato (PDF/HTML)  →  previdencia/extratos/<conta>/
leitura, campo a campo  →  previdencia/dados/<conta>/<período>.json
POST /api/pension/import?dry_run=true  →  conferências
POST /api/pension/import  →  grava; a aba mostra
```

## Privacidade: o repositório é público

- `previdencia/extratos/` e `previdencia/dados/` estão no `.gitignore`. **Nunca** force um
  `git add` neles.
- O JSON **não leva** CPF, endereço, nome, RG nem e-mail. Leva só o que a aba usa: valores,
  datas, cotas, nome do plano e do fundo.
- Os exemplos deste arquivo são inventados. Número real de extrato não entra aqui.

## Onde guardar

- `extratos/<conta>/AAAA-MM-DD_<fonte>_<o-que-é>.<ext>`, onde a data é a de emissão.
  - Exemplo: `extratos/santander/2026-12-04_santander_extrato-2025-12-a-2026-12.pdf`.
- `dados/<conta>/<período>.json`: um JSON por extrato.
- Quando o banco entrega o PDF com senha, guarde-o como veio (`…_com-senha.pdf`) e peça a
  senha ao dono da conta na hora de ler. A senha nunca vai para este repositório, nem
  para o JSON, nem para nenhuma nota. Antes de supor que dois PDFs são o mesmo extrato,
  abra os dois e compare o período: o Santander manda um por ano.

## Conceitos

- **Origem** do dinheiro: `employee` (você, o participante), `employer` (a empresa) e
  `unknown` (o extrato não diz).
  - A contribuição da empresa é aporte, não rendimento.
  - Sem origem, a aba rateia pela proporção do saldo do fundo e mostra "origem inferida".
- **Saldo** (`balances`) é uma medição. Os papéis são:
  - `opening`: o saldo anterior;
  - `closing`: o saldo final;
  - `reported`: um saldo do dia, sem período.
- **Movimento** (`movements`) é fluxo, com sinal: entrada positiva, saída negativa.
  - Tipos: `contribution`, `portability_in`, `withdrawal`, `fee`, `other`.
  - Taxa (`fee`) não é fluxo: é custo, e aparece no rendimento.
- **Cota.** Quando o extrato traz a cota e a quantidade de cotas, capture as duas, porque
  são elas que fazem o valor andar certo entre um extrato e outro.
  - Com o CNPJ do fundo, a aba busca a cota diária na CVM sozinha.
- **Agregado.** Um total de período sem o detalhe mensal vira um movimento com
  `"aggregate": true` e `period_start`.
  - Exemplo: "contribuições do ano anterior: R$ X".
  - Quando o detalhe chegar, ele substitui o total.

## Por fonte

### Santander (Zurich Santander), PDF

São quatro páginas:

1. **Resumo.**
   - Certificado: só vai em `account.key`, como `santander-<número>`.
   - Plano e contratação.
   - O período: "período de referência", ou seja, `period_start` e `period_end`.
   - A tabela "movimentações do período", com colunas Participante, Empresa e Total:
     - as linhas de contribuição vão para `check.contributions_by_origin`;
     - "Rendimento e outros mov." vai para `check.returns_by_origin`.
2. **Extrato detalhado**, um bloco por conta. "Conta Básica Participante" é `employee` e
   "Conta Básica Empresa" é `employer`. Cada linha traz data da movimentação, data da cota,
   descrição, valor, valor da cota e quantidade de cotas.
   - "Saldo Anterior" é um `opening` com valor, cota e cotas.
   - "Saldo Final" é um `closing` com valor, cota e cotas.
   - "Contribuição" é um `contribution`; a data da movimentação vai em `date` e a da cota
     em `quota_date`.
   - "Rendimento e outros mov." **não** é linha: é resíduo, e só confere o total.
3. **Detalhes do plano.**
   - Nome do fundo, CNPJ (`cnpj`) e taxa de administração (`admin_fee`, em fração: 0,70% vira
     0.007).
   - A rentabilidade do fundo (mês, no ano, 12, 24 e 36 meses) vai em `returns`, em fração.
   - O tipo e o fator de renda vão em `income_type` e `income_factor`.
   - A data de saída vai em `retirement_date`, e o regime de tributação em `tax_regime`.
4. **Informações legais.** Nada a capturar.

Armadilhas:

- A cota impressa vem truncada em 6 casas ("4,30961300"); capture como está.
- O **saldo anterior pode não bater com cotas × cota** por alguns reais, porque a cota da
  abertura vem impressa com só 4 casas (com a cota da CVM do mesmo dia, o saldo fecha no
  centavo). Capture como está: a importação avisa, não recusa, e a
  cota diária da CVM corrige o valor.
- As duas contas básicas podem ter números idênticos (casamento 1:1). Capture as duas assim
  mesmo.

### Itaú, HTML do Itaucard (Previdência)

O Itaú mostra **só um ano para trás**, então salve as páginas todo mês para não perder
histórico. Salve com "Salvar página como…" (HTML completo); da pasta `_files` ao lado, só
o `.html` interessa.

1. **Página inicial da previdência ("Meus planos de previdência").**
   - Lista os produtos (cada um é um fundo, com o número do plano como `key`), com
     rentabilidade do mês e de 12 meses e o saldo.
   - O total vai em `check.balance_total`.
   - **Confira o sinal da rentabilidade do mês**: já veio −1,41 numa página e 1,41 na
     outra, e em caso de dúvida deixe em branco.
   - Se o saldo aparecer R$ 0,00, ele estava escondido. Salve de novo com o saldo à mostra.
2. **"Detalhar" de cada produto (Detalhamento do saldo).** É a página mais valiosa.
   - Traz a cota do dia e o saldo separado em Empresa e Participante.
   - Cada lado vira um `balance` `reported`, com `quota` e a data da cota. Inclua a empresa
     mesmo quando ela é 0,00: o zero diz que todo aporte daquele fundo é seu.
3. **Extrato de contribuições de cada produto.**
   - Data e valor por mês do ano corrente. A linha "Contribuicao Renda" vira
     `contribution`, `origin: "unknown"`, porque o Itaú não diz de quem é.
   - O total do ano vai em `check.fund_totals`.
   - O ano anterior vem só somado e vira um agregado datado em 31/12, com `period_start`
     em 01/01.
4. A cota do Itaú **não está** no informe da CVM: procurei 01–03/12/2026 e não achei.
   Deixe `cnpj` vazio. Entre um "detalhar" e outro, o valor anda pela rentabilidade de
   12 meses e a aba o marca como estimado.

## Formato `pomar-pension/1`

```json
{
  "format": "pomar-pension/1",
  "source": "santander_pdf",
  "account": {
    "key": "banco-x-000000",
    "name": "Banco X · Empresa",
    "institution": "Banco X Previdência",
    "sponsor": "Empresa",
    "plan_type": "PGBL",
    "tax_regime": "progressivo",
    "start_date": "2024-03-01",
    "retirement_date": "2055-01-01",
    "income_type": "Renda mensal vitalícia",
    "income_factor": 0.0031
  },
  "statement": {
    "period_start": "2025-01-01",
    "period_end": "2025-12-31",
    "issued": "2026-01-05",
    "file": "extratos/banco-x/2026-01-05_banco-x_extrato-2025.pdf"
  },
  "funds": [
    {
      "key": "fundo-x-rf",
      "name": "FUNDO X RF",
      "cnpj": "00.000.000/0001-00",
      "admin_fee": 0.008,
      "returns": { "as_of": "2025-12-31", "month": 0.009, "12m": 0.11 },
      "balances": [
        { "origin": "employee", "date": "2024-12-31", "amount": 1000.00,
          "quota": 2.0, "quotas": 500.0, "role": "opening" },
        { "origin": "employee", "date": "2025-12-31", "amount": 1340.95,
          "quota": 2.2, "quotas": 609.52380952, "role": "closing" }
      ],
      "movements": [
        { "origin": "employee", "kind": "contribution", "date": "2025-06-20",
          "quota_date": "2025-06-21", "amount": 230.00, "quota": 2.1,
          "quotas": 109.52380952, "description": "Contribuição" }
      ]
    }
  ],
  "check": {
    "contributions_by_origin": { "employee": 230.00 },
    "returns_by_origin": { "employee": 110.95 },
    "fund_totals": [],
    "balance_total": null
  }
}
```

Regras:

- Datas em `aaaa-mm-dd`, valores com ponto decimal, porcentagens em **fração**.
- `account.key` identifica a conta entre importações.
  - Mude-o e nasce outra conta.
  - Campos que você editou na aba (nome, data de saída, fator) nunca são sobrescritos por
    um extrato novo.
- `funds[].key` identifica o fundo dentro da conta: o número do plano no Itaú, um apelido
  do fundo no Santander.
- O `check` é opcional, mas é o que pega erro de digitação: preencha tudo o que o extrato
  imprime.

## Conferências da importação

Bloqueiam, e nada é gravado:

- cotas de abertura + cotas dos movimentos ≠ cotas de fechamento (por origem e fundo);
- valor ÷ cota ≠ cotas numa linha;
- saldo de **fechamento** ≠ cotas × cota (± 1 centavo);
- contribuições por origem, rendimento, total do ano por fundo ou saldo total diferentes do
  impresso no `check`;
- sinal errado (entrada negativa, saída positiva), data no futuro ou fora do período, CNPJ
  sem 14 dígitos.

Só avisam: saldo de **abertura** ≠ cotas × cota, e extrato sem nenhum saldo.

Reimportar o mesmo extrato não duplica nada: a resposta conta o que era novo e o que já
estava lá.

## Como importar

Pela aba **Previdência**, botão "Importar extrato (.json)". Ele valida primeiro, mostra o
relatório e só grava depois da confirmação.

Ou pela API, com a senha do `.env` (`APP_PASSWORD`):

```bash
curl -s -c /tmp/pomar.cookie -H 'Content-Type: application/json' \
     -d "{\"password\": \"$APP_PASSWORD\"}" http://localhost:3334/api/login
curl -s -b /tmp/pomar.cookie -H 'Content-Type: application/json' \
     --data @previdencia/dados/<conta>/<período>.json \
     'http://localhost:3334/api/pension/import?dry_run=true'
# conferiu? sem o dry_run grava
```

Errou? `DELETE /api/pension/statements/<id>` desfaz a importação inteira; o `id` volta no
relatório e aparece na aba. Depois é só reimportar o JSON corrigido.

## Escada do percentual

Há plano em que o percentual de contribuição sobe sozinho todo ano (por exemplo, 1 p.p.
por ano até 8% do salário, com a empresa acompanhando). Isso não vem no extrato: é da
conta, e se informa na aba, no cartão da conta ("O percentual sobe todo ano?"), ou pela API:

```
PATCH /api/pension/accounts/<id>
{"ladder": {"rate": 3, "since": "2030-11", "step": 1, "cap": 8}}
```

`rate` é o percentual de hoje e `since` o mês em que ele passou a valer; `{"ladder": null}`
tira a escada. Se o extrato ainda mostra o aporte no percentual anterior, o Pomar percebe
(o degrau não aparece nos aportes) e escala os previstos e a projeção a partir dali.

## O que pedir à instituição

- **Desde a contratação.** Toda conta começa do zero; sem o extrato do começo, o primeiro
  saldo importado aparece como "antes do 1º extrato", sem separar aporte de rendimento.
- **Depois, mensal ou anual.** Entre extratos, os aportes seguem previstos (o último
  valor, no dia de costume) e a aba diz isso.
- **Itaú**: o "detalhar" de cada produto, uma vez por mês.
