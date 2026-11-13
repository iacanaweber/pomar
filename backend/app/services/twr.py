"""Retorno da carteira — tempo-ponderado (TWR) e dinheiro-ponderado (XIRR). Puro.

**Por que não basta plotar o valor da carteira.** O patrimônio cresce por aporte, não só
por rentabilidade. Sem neutralizar os fluxos, qualquer carteira que recebe aporte "bate o
Ibovespa" e o gráfico não significa nada. As duas medidas abaixo respondem perguntas
diferentes e as duas são legítimas:

* **TWR** — "quão boas foram as escolhas". Neutraliza aporte e resgate, então é o único
  comparável com um índice, que por definição não recebe aporte.
* **XIRR** — "quanto o MEU dinheiro rendeu". Pondera pelo capital efetivamente exposto, e
  por isso é sensível a QUANDO o dinheiro entrou. Não se compara com índice.

**Convenção de ponderação dentro do período: Dietz modificado**, com peso pela fração de
DIAS CORRIDOS restantes até o fim do período:

    r_i = (V_fim − V_inicio − fluxo_liquido) / (V_inicio + Σ fluxo_j × w_j)
    w_j = (dias de d_j até o fim) / (dias do período)

Dias corridos e não dias úteis: o valor da carteira é medido em datas de calendário e a
série é semanal, então dia útil aqui só acrescentaria uma dependência de feriário sem
mudar o resultado de forma material.

**Sinal dos fluxos, e é aqui que dá errado com facilidade.** O que medimos como patrimônio
são as POSIÇÕES (Ghostfolio) mais os saldos de renda fixa marcados. Caixa parado fora
disso não é medido. Então:

* compra: entrada `+(valor + taxa)` — a taxa também saiu do seu bolso, e contá-la é o que
  faz o custo aparecer como perda em vez de sumir;
* venda: saída `−(valor − taxa)`;
* **dividendo: saída** `−valor`. Parece contraintuitivo, mas é o que credita o provento
  como RETORNO: o preço cai ex-dividendo e o dinheiro sai do que é medido, então sem
  registrar a saída o TWR leria a queda como prejuízo. Reinvestir gera uma compra logo em
  seguida, que entra como aporte — e o par se anula corretamente.

Tudo aqui é função pura sobre listas de dicts. A orquestração (Ghostfolio, banco) fica em
`services/weekly.py`.
"""
from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any, Dict, Iterable, List, Optional, Sequence

# Tipos de transação do Ghostfolio que movem dinheiro para dentro / para fora do que é
# medido como patrimônio.
INFLOW_TYPES = ("BUY",)
OUTFLOW_TYPES = ("SELL", "DIVIDEND")


def normalize_flows(activities: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Transações do Ghostfolio -> fluxos com sinal. Ver a convenção na docstring do módulo."""
    out: List[Dict[str, Any]] = []
    for a in activities:
        tipo = (a.get("type") or "").upper()
        valor = float(a.get("value") or 0.0)
        taxa = float(a.get("fee") or 0.0)
        if tipo in INFLOW_TYPES:
            amount = valor + taxa
        elif tipo in OUTFLOW_TYPES:
            amount = -(valor - taxa)
        else:
            continue  # tipo que não move caixa (ex.: ITEM/LIABILITY) não é fluxo
        if amount == 0:
            continue
        out.append({
            "date": str(a.get("date"))[:10],
            "amount": round(amount, 2),
            "source": "rv",
            "kind": tipo,
            "ticker": a.get("ticker"),
        })
    return out


def fixed_income_flows(entries: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Lançamentos da renda fixa -> fluxos. `balance` NÃO é fluxo: é medição de valor.

    Confundir os dois é o erro clássico aqui — um saldo atualizado de 10.000 para 10.120
    não é um aporte de 120, é o rendimento que a série quer justamente medir.
    """
    out: List[Dict[str, Any]] = []
    for e in entries:
        kind = (e.get("kind") or "").lower()
        if kind not in ("deposit", "withdrawal"):
            continue
        amount = float(e.get("amount") or 0.0)
        out.append({
            "date": str(e.get("entry_date"))[:10],
            "amount": round(amount if kind == "deposit" else -amount, 2),
            "source": "rf",
            "kind": kind,
            "account_id": e.get("account_id"),
        })
    return out


def flows_between(
    flows: Iterable[Dict[str, Any]], start: date, end: date
) -> List[Dict[str, Any]]:
    """Fluxos no intervalo (start, end] — abre exclusivo, fecha inclusivo.

    A convenção evita contar o mesmo fluxo em duas semanas seguidas: o que acontece no dia
    do fechamento pertence à semana que fecha, não à seguinte.
    """
    out = []
    for f in flows:
        try:
            d = date.fromisoformat(str(f["date"])[:10])
        except (ValueError, KeyError, TypeError):
            continue
        if start < d <= end:
            out.append({**f, "date": d.isoformat()})
    return sorted(out, key=lambda f: f["date"])


def period_return(
    start_value: float,
    end_value: float,
    flows: Sequence[Dict[str, Any]],
    start: date,
    end: date,
) -> Dict[str, Any]:
    """Retorno de UM período por Dietz modificado.

    Devolve `{'net', 'weighted', 'r'}`. `r` é `None` quando não há capital exposto — sem
    denominador não existe taxa, e devolver 0.0 diria "rendeu nada", que é outra coisa.
    """
    dias = (end - start).days
    net = 0.0
    weighted = 0.0
    for f in flows:
        amount = float(f["amount"])
        net += amount
        if dias > 0:
            d = date.fromisoformat(str(f["date"])[:10])
            peso = min(1.0, max(0.0, (end - d).days / dias))
        else:
            peso = 0.0
        weighted += amount * peso

    base = start_value + weighted
    ganho = end_value - start_value - net
    r = round(ganho / base, 8) if base > 0 else None
    return {"net": round(net, 2), "weighted": round(weighted, 2), "r": r}


def chain(returns: Iterable[Optional[float]]) -> Optional[float]:
    """Encadeia retornos de período: Π(1+r) − 1. Períodos sem taxa são pulados."""
    growth = 1.0
    visto = False
    for r in returns:
        if r is None:
            continue
        if r <= -1:  # período que zerou o capital: taxa não faz sentido
            continue
        growth *= 1.0 + r
        visto = True
    return round(growth - 1.0, 8) if visto else None


# Abaixo de um ano não se anualiza nada. É a regra do GIPS, e é a que separa uma medida de
# uma projeção: com 7 semanas de série, +6% no período viravam "+57% a.a." em destaque, e
# quem planeja aposentadoria com esse número planeja com ficção. Abaixo disso a tela mostra
# o retorno DO PERÍODO ("+6% em 7 semanas"), que é o que de fato aconteceu.
MIN_ANNUAL_DAYS = 365


def annualize(cumulative: Optional[float], days: int) -> Optional[float]:
    """Retorno acumulado -> equivalente anual. `None` abaixo de `MIN_ANNUAL_DAYS`."""
    if cumulative is None or days < MIN_ANNUAL_DAYS or cumulative <= -1:
        return None
    return round((1.0 + cumulative) ** (365.0 / days) - 1.0, 6)


# --- XIRR ---------------------------------------------------------------------------

def _npv(
    rate: float, cashflows: Sequence[tuple[date, float]], base: date, unit_days: float = 365.0
) -> Optional[float]:
    """Valor presente com o tempo medido em `unit_days`. `None` quando não é finito.

    `unit_days=365` dá a taxa anual; `unit_days=dias da janela` dá a taxa DO PERÍODO — a
    mesma equação, com outra régua de tempo, e é assim que se mede o dinheiro numa janela
    curta sem anualizar. Perto de r = −1 o desconto explode: em Python `**` levanta
    OverflowError e a divisão vira inf, então os dois casos viram "sem valor" aqui, e quem
    varre a curva trata o ponto como fora do domínio.
    """
    g = 1.0 + rate
    total = 0.0
    try:
        for d, amount in cashflows:
            total += amount / (g ** ((d - base).days / unit_days))
    except (OverflowError, ZeroDivisionError):
        return None
    return total if math.isfinite(total) else None


# Grade da varredura em g = 1 + r: de −99,9999% a +99.999.900% no período, em passos
# geométricos. Geométrica porque é na escala de (1+r) que o desconto é suave; 600 pontos
# separam raízes que diferem em ~5% de g, folga de sobra para fluxo de carteira real.
_G_MIN, _G_MAX, _G_PASSOS = 1e-6, 1e6, 600


def xirr_solve(
    cashflows: Sequence[tuple[date, float]], unit_days: float = 365.0
) -> Optional[Dict[str, Any]]:
    """Taxa interna de retorno com datas irregulares: `{'rate', 'ambiguous'}` ou `None`.

    Convenção do sinal: aporte é NEGATIVO (saiu do seu bolso) e o valor final é POSITIVO.
    `None` quando não há solução, o que acontece de verdade e não é erro: uma série sem
    troca de sinal (só aportes, sem valor final) não tem taxa.

    **Varredura em vez de Newton.** O Newton com bisseção de reserva partia de um chute e
    achava UMA raiz, qualquer que fosse, num intervalo fixo de −99,99% a +1.000%. A
    varredura percorre a curva inteira, bisecta cada troca de sinal e por isso sabe quantas
    raízes existem. É determinística e custa ~600 × nº de fluxos, irrelevante aqui.

    **A menor raiz, e `ambiguous` só com raiz de verdade.** Fluxos que trocam de sinal mais
    de uma vez podem ter mais de uma taxa que zera o valor presente. Contar trocas de sinal
    (regra de Descartes) acusaria toda série com dividendo no meio, que quase sempre tem
    taxa única, e o aviso viraria ruído. Aqui o aviso só liga quando a varredura ACHOU duas
    raízes, e a taxa devolvida é a menor delas: entre duas respostas certas, a menos
    otimista.

    **Tolerância relativa:** |VP| ≤ 1e-12 × Σ|fluxos|. Uma tolerância absoluta fixa é
    folgada demais para fluxos de centavos e estreita demais para milhões.
    """
    fluxos = [(d, float(a)) for d, a in cashflows if a]
    if len(fluxos) < 2:
        return None
    if not (any(a > 0 for _, a in fluxos) and any(a < 0 for _, a in fluxos)):
        return None  # sem troca de sinal não existe raiz
    base = min(d for d, _ in fluxos)
    if all(d == base for d, _ in fluxos):
        return None  # sem duração não existe taxa
    tol = 1e-12 * sum(abs(a) for _, a in fluxos)

    def vp(g: float) -> Optional[float]:
        return _npv(g - 1.0, fluxos, base, unit_days)

    passo = (_G_MAX / _G_MIN) ** (1.0 / (_G_PASSOS - 1))
    grade = [_G_MIN * passo ** k for k in range(_G_PASSOS)]
    valores = [vp(g) for g in grade]

    def bissecta(lo: float, hi: float, f_lo: float) -> Optional[float]:
        for _ in range(200):
            mid = math.sqrt(lo * hi)
            f_mid = vp(mid)
            if f_mid is None:
                return None
            if abs(f_mid) <= tol or hi / lo - 1.0 < 1e-15:
                return mid
            if f_lo * f_mid < 0:
                hi = mid
            else:
                lo, f_lo = mid, f_mid
        return math.sqrt(lo * hi)

    raizes: List[float] = []
    for i in range(len(grade) - 1):
        f_lo, f_hi = valores[i], valores[i + 1]
        if f_lo is None or f_hi is None:
            continue  # fora do domínio numérico: o piso efetivo sai da própria varredura
        if f_lo == 0:
            raizes.append(grade[i])
            continue
        # Zero exato na ponta de cima é contado no intervalo seguinte, como `f_lo == 0`;
        # contá-lo aqui também faria uma raiz só parecer duas.
        if f_hi == 0 or f_lo * f_hi > 0:
            continue
        raiz = bissecta(grade[i], grade[i + 1], f_lo)
        if raiz is not None:
            raizes.append(raiz)
    if valores[-1] == 0:
        raizes.append(grade[-1])

    if not raizes:
        return None  # a raiz não está na faixa: melhor nenhum número que um errado
    return {"rate": round(min(raizes) - 1.0, 6), "ambiguous": len(raizes) > 1}


def xirr(
    cashflows: Sequence[tuple[date, float]], unit_days: float = 365.0
) -> Optional[float]:
    """A taxa de `xirr_solve`, sem o diagnóstico. Anual por padrão."""
    res = xirr_solve(cashflows, unit_days)
    return res["rate"] if res else None


def _cashflows(
    flows: Sequence[Dict[str, Any]], final_value: float, final_date: date,
    initial_value: float, initial_date: Optional[date],
) -> List[tuple[date, float]]:
    """Fluxos da carteira -> fluxos do investidor, com o sinal do XIRR.

    A conversão de sinal acontece aqui: para o XIRR, o dinheiro que ENTRA na carteira é
    saída do seu bolso e entra negativo.
    """
    cash: List[tuple[date, float]] = []
    if initial_value > 0 and initial_date is not None:
        cash.append((initial_date, -initial_value))
    for f in flows:
        try:
            d = date.fromisoformat(str(f["date"])[:10])
        except (ValueError, KeyError, TypeError):
            continue
        cash.append((d, -float(f["amount"])))
    cash.append((final_date, float(final_value)))
    return cash


def money_weighted_detail(
    flows: Sequence[Dict[str, Any]], final_value: float, final_date: date,
    initial_value: float = 0.0, initial_date: Optional[date] = None,
    unit_days: float = 365.0,
) -> Optional[Dict[str, Any]]:
    """`{'rate', 'ambiguous'}` do dinheiro da carteira. `flows` no sinal deste módulo
    (aporte positivo). Com `unit_days` = dias da janela, a taxa é a DO PERÍODO."""
    return xirr_solve(
        _cashflows(flows, final_value, final_date, initial_value, initial_date), unit_days
    )


def money_weighted_return(
    flows: Sequence[Dict[str, Any]], final_value: float, final_date: date,
    initial_value: float = 0.0, initial_date: Optional[date] = None,
) -> Optional[float]:
    """XIRR anualizado da carteira. `flows` no sinal deste módulo (aporte positivo)."""
    res = money_weighted_detail(flows, final_value, final_date, initial_value, initial_date)
    return res["rate"] if res else None


# --- semana ISO ---------------------------------------------------------------------

def week_key(d: date) -> str:
    """Chave 'yyyy-Www' da semana ISO — espelha o 'yyyy-mm' dos snapshots mensais."""
    ano, semana, _ = d.isocalendar()
    return f"{ano}-W{semana:02d}"


def week_end(d: date) -> date:
    """Domingo que FECHA a semana ISO de `d` (ISO: segunda=1 … domingo=7)."""
    return d + timedelta(days=7 - d.isoweekday())


def weeks_between(start: date, end: date) -> List[date]:
    """Domingos de fechamento entre duas datas, inclusive."""
    cur = week_end(start)
    out = []
    while cur <= end:
        out.append(cur)
        cur += timedelta(days=7)
    return out
