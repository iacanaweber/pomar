"""Ritmo de aporte: quanto dinheiro novo entra por mês. Puro.

Serve à pergunta "em quanto tempo eu chego ao alvo sem vender?", e por isso é medido do
lado conservador. Um ritmo inflado encurta o prazo na tela, e prazo otimista é defeito
aqui: quem planeja com ele planeja aposentadoria.

**Os fluxos são os do TWR** (`twr.normalize_flows` e `twr.fixed_income_flows`): compra
entra positiva com a taxa, venda e resgate negativos, e **provento é SAÍDA**. Somados por
mês, dão o dinheiro LÍQUIDO que entrou (`net`): provento reinvestido aparece como compra e
é anulado pela própria saída, que é o certo, porque não saiu do bolso. Provento que ficou
parado na corretora reduz o `net`, e o ritmo sai menor do que foi. É o lado certo de errar.

`gross` soma o provento de volta. É o que se compara com o aporte habitual que o usuário
digita no Plantar, que também não desconta provento.

**Só meses completos.** O mês corrente ainda está acontecendo, e contá-lo puxaria o ritmo
para baixo todo começo de mês. Meses anteriores ao primeiro fluxo da carteira também não
entram: zero ali é "ainda não existia", não "não aportei".

**"Abaixo do habitual" só com dois meses seguidos.** Um mês fraco é ruído (férias, um
aporte adiantado no mês anterior). A regra vem das notas do Sure sobre o próprio
indicador de meta, que acusava atraso depois de um único mês lento.
"""
from __future__ import annotations

from datetime import date
from statistics import median
from typing import Any, Dict, Iterable, List, Optional

# Meses usados na mediana do ritmo e na janela exibida.
PACE_MONTHS = 3
WINDOW_MONTHS = 6
# Abaixo desta fração da referência, o mês conta como lento.
SLOW_FRACTION = 0.75


def _mes(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def _mes_anterior(ano: int, mes: int) -> tuple[int, int]:
    return (ano - 1, 12) if mes == 1 else (ano, mes - 1)


def monthly_contributions(
    flows: Iterable[Dict[str, Any]], hoje: date, n: int = WINDOW_MONTHS
) -> List[Dict[str, Any]]:
    """Os últimos `n` meses COMPLETOS, do mais antigo ao mais recente, desde o primeiro
    fluxo: `[{'month', 'net', 'dividends', 'gross'}]`, em R$."""
    por_mes: Dict[str, Dict[str, int]] = {}
    primeiro: Optional[str] = None
    for f in flows:
        try:
            d = date.fromisoformat(str(f["date"])[:10])
            centavos = round(float(f["amount"]) * 100)
        except (KeyError, TypeError, ValueError):
            continue
        m = _mes(d)
        primeiro = m if primeiro is None or m < primeiro else primeiro
        acc = por_mes.setdefault(m, {"net": 0, "dividends": 0})
        acc["net"] += centavos
        if str(f.get("kind", "")).upper() == "DIVIDEND":
            acc["dividends"] += abs(centavos)
    if primeiro is None:
        return []

    meses: List[str] = []
    ano, mes = _mes_anterior(hoje.year, hoje.month)
    while len(meses) < n:
        m = f"{ano:04d}-{mes:02d}"
        if m < primeiro:
            break
        meses.append(m)
        ano, mes = _mes_anterior(ano, mes)

    out = []
    for m in reversed(meses):
        acc = por_mes.get(m, {"net": 0, "dividends": 0})
        out.append({
            "month": m,
            "net": acc["net"] / 100,
            "dividends": acc["dividends"] / 100,
            "gross": (acc["net"] + acc["dividends"]) / 100,
        })
    return out


def pace(series: List[Dict[str, Any]], k: int = PACE_MONTHS) -> Optional[float]:
    """MEDIANA do dinheiro líquido dos últimos `k` meses (ou dos que existirem). `None` sem
    mês completo, ou quando ela não é positiva: sem dinheiro entrando, prazo não existe.

    Mediana e não média por causa do mês atípico: um 13º salário ou uma transferência de
    reserva aportada de uma vez puxaria a média para cima por três meses, e o prazo na
    tela encurtaria sem que o hábito tivesse mudado.
    """
    ultimos = series[-k:]
    if not ultimos:
        return None
    mediana = round(median(m["net"] for m in ultimos), 2)
    return mediana if mediana > 0 else None


def reference(
    series: List[Dict[str, Any]], aporte_default: Optional[float]
) -> tuple[Optional[float], Optional[str]]:
    """O aporte "habitual": o que o usuário declarou no Plantar ou, sem isso, a mediana dos
    meses exibidos. Devolve `(valor, origem)`."""
    if aporte_default is not None and aporte_default > 0:
        return round(float(aporte_default), 2), "aporte_default"
    brutos = [m["gross"] for m in series]
    if not brutos:
        return None, None
    med = round(median(brutos), 2)
    return (med, "median") if med > 0 else (None, None)


def is_slow(series: List[Dict[str, Any]], ref: Optional[float]) -> bool:
    """Os DOIS últimos meses completos abaixo de `SLOW_FRACTION` da referência."""
    if not ref or ref <= 0 or len(series) < 2:
        return False
    return all(m["gross"] < SLOW_FRACTION * ref for m in series[-2:])
