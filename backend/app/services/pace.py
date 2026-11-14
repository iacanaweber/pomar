"""Ritmo de aporte: quanto dinheiro novo entra por mês. Puro.

Serve a "em quanto tempo eu chego ao alvo sem vender?" e ao aporte de partida da
Projeção. Dois números, porque respondem coisas diferentes:

* **O ritmo (`pace`) é a MÉDIA dos últimos 12 meses completos**, ou dos que existirem
  enquanto a carteira tem menos de um ano. Um ano inteiro já contém o 13º, as férias e o
  mês fraco, e a média dele é exatamente o que entrou no ano ÷ 12: é o aporte de verdade,
  sem otimismo. A mediana de três meses que vinha antes era refém de um mês só (um agosto
  de venda líquida tirava um terço do ritmo).
* **O ritmo recente (`recent_median`) é a MEDIANA dos três últimos.** É o contraponto
  conservador: diz se o hábito dos últimos meses está abaixo da média do ano, sem que um
  13º aportado de uma vez o puxe para cima.

**Os fluxos são os do TWR** (`twr.normalize_flows` e `twr.fixed_income_flows`): compra
entra positiva com a taxa, venda e resgate negativos, e **provento é SAÍDA**. Somados por
mês, dão o dinheiro LÍQUIDO que entrou (`net`): provento reinvestido aparece como compra e
é anulado pela própria saída, que é o certo, porque não saiu do bolso. Provento que ficou
parado na corretora reduz o `net`, e o ritmo sai menor do que foi. É o lado certo de errar.

`gross` soma o provento de volta. É o que se compara com o aporte habitual que o usuário
digita no Plantar, que também não desconta provento.

**O "mês" é o mês de APORTE, do dia 28 do mês anterior ao dia 27** (`CYCLE_START_DAY`), com
o nome do mês em que termina: novembro vai de 28/10 a 27/11. O salário cai na virada do
mês, e o aporte dele sai ora no dia 28, ora no dia 2. No mês do calendário isso dava um
mês com dois aportes e outro com nenhum, e a média e a mediana liam ruído como hábito.

**Só meses completos.** O mês corrente ainda está acontecendo, e contá-lo puxaria o ritmo
para baixo todo começo de mês. Meses anteriores ao primeiro fluxo da carteira também não
entram: zero ali é "ainda não existia", não "não aportei".

**"Abaixo do habitual" só com dois meses seguidos.** Um mês fraco é ruído (férias, um
aporte adiantado no mês anterior). A regra vem das notas do Sure sobre o próprio
indicador de meta, que acusava atraso depois de um único mês lento.
"""
from __future__ import annotations

from datetime import date, timedelta
from statistics import median
from typing import Any, Dict, Iterable, List, Optional

# Meses na média do ritmo, na mediana recente, na referência e na janela exibida.
PACE_MONTHS = 12
RECENT_MONTHS = 3
REFERENCE_MONTHS = 6
WINDOW_MONTHS = 12
# Abaixo desta fração da referência, o mês conta como lento.
SLOW_FRACTION = 0.75
# Dia em que começa o mês de aporte (1 = mês do calendário). Até 28, para existir em
# todo mês.
CYCLE_START_DAY = 28  # o 27 jogava o depósito de 27/05 para junho e deixava maio vazio


def _mes(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def _mes_anterior(ano: int, mes: int) -> tuple[int, int]:
    return (ano - 1, 12) if mes == 1 else (ano, mes - 1)


def _mes_seguinte(ano: int, mes: int) -> tuple[int, int]:
    return (ano + 1, 1) if mes == 12 else (ano, mes + 1)


def cycle_of(d: date, inicio: int = CYCLE_START_DAY) -> str:
    """O mês de aporte de uma data, 'yyyy-mm', com o nome do mês em que ele TERMINA: com
    início no dia 28, 28/10 e 27/11 são ambos de novembro."""
    if inicio > 1 and d.day >= inicio:
        return "%04d-%02d" % _mes_seguinte(d.year, d.month)
    return _mes(d)


def cycle_bounds(month: str, inicio: int = CYCLE_START_DAY) -> tuple[date, date]:
    """Primeiro e último dia do mês de aporte `month`."""
    ano, mes = (int(x) for x in month.split("-"))
    if inicio <= 1:
        pa, pm = _mes_seguinte(ano, mes)
        return date(ano, mes, 1), date(pa, pm, 1) - timedelta(days=1)
    pa, pm = _mes_anterior(ano, mes)
    return date(pa, pm, inicio), date(ano, mes, inicio - 1)


def monthly_contributions(
    flows: Iterable[Dict[str, Any]], hoje: date, n: int = WINDOW_MONTHS
) -> List[Dict[str, Any]]:
    """Os últimos `n` meses de aporte COMPLETOS, do mais antigo ao mais recente, desde o
    primeiro fluxo: `[{'month', 'start', 'end', 'net', 'dividends', 'gross'}]`, em R$."""
    por_mes: Dict[str, Dict[str, int]] = {}
    primeiro: Optional[str] = None
    for f in flows:
        try:
            d = date.fromisoformat(str(f["date"])[:10])
            centavos = round(float(f["amount"]) * 100)
        except (KeyError, TypeError, ValueError):
            continue
        m = cycle_of(d)
        primeiro = m if primeiro is None or m < primeiro else primeiro
        acc = por_mes.setdefault(m, {"net": 0, "dividends": 0})
        acc["net"] += centavos
        if str(f.get("kind", "")).upper() == "DIVIDEND":
            acc["dividends"] += abs(centavos)
    if primeiro is None:
        return []

    meses: List[str] = []
    corrente = cycle_of(hoje)
    ano, mes = _mes_anterior(*(int(x) for x in corrente.split("-")))
    while len(meses) < n:
        m = f"{ano:04d}-{mes:02d}"
        if m < primeiro:
            break
        meses.append(m)
        ano, mes = _mes_anterior(ano, mes)

    out = []
    for m in reversed(meses):
        acc = por_mes.get(m, {"net": 0, "dividends": 0})
        inicio, fim = cycle_bounds(m)
        out.append({
            "month": m,
            "start": inicio.isoformat(),
            "end": fim.isoformat(),
            "net": acc["net"] / 100,
            "dividends": acc["dividends"] / 100,
            "gross": (acc["net"] + acc["dividends"]) / 100,
        })
    return out


def pace(series: List[Dict[str, Any]], k: int = PACE_MONTHS) -> Optional[float]:
    """MÉDIA do dinheiro líquido dos últimos `k` meses (ou dos que existirem), em
    centavos. `None` sem mês completo, ou quando ela não é positiva: sem dinheiro
    entrando, prazo não existe."""
    ultimos = series[-k:]
    if not ultimos:
        return None
    centavos = sum(round(m["net"] * 100) for m in ultimos)
    media = round(centavos / len(ultimos)) / 100
    return media if media > 0 else None


def recent_median(series: List[Dict[str, Any]], k: int = RECENT_MONTHS) -> Optional[float]:
    """MEDIANA do dinheiro líquido dos últimos `k` meses: o ritmo recente, que um 13º
    aportado de uma vez não infla. Mesmas regras de `None` do `pace`."""
    ultimos = series[-k:]
    if not ultimos:
        return None
    mediana = round(median(m["net"] for m in ultimos), 2)
    return mediana if mediana > 0 else None


def reference(
    series: List[Dict[str, Any]], aporte_default: Optional[float]
) -> tuple[Optional[float], Optional[str]]:
    """O aporte "habitual": o que o usuário declarou no Plantar ou, sem isso, a mediana
    dos últimos `REFERENCE_MONTHS` meses (seis, como sempre foi: a janela exibida cresceu
    para doze, e o "abaixo do habitual" não devia mudar de sentido com ela). Devolve
    `(valor, origem)`."""
    if aporte_default is not None and aporte_default > 0:
        return round(float(aporte_default), 2), "aporte_default"
    brutos = [m["gross"] for m in series[-REFERENCE_MONTHS:]]
    if not brutos:
        return None, None
    med = round(median(brutos), 2)
    return (med, "median") if med > 0 else (None, None)


def is_slow(series: List[Dict[str, Any]], ref: Optional[float]) -> bool:
    """Os DOIS últimos meses completos abaixo de `SLOW_FRACTION` da referência."""
    if not ref or ref <= 0 or len(series) < 2:
        return False
    return all(m["gross"] < SLOW_FRACTION * ref for m in series[-2:])
