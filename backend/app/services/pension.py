"""Previdência privada — valor, histórico, aportes previstos e crescimento dos aportes. Puro.

**Um modelo só para extrato rico e extrato pobre.** O valor de um "pote" (um fundo, uma
origem do dinheiro) numa data é

    cotas(t) × cota(t)

onde as cotas partem da ÚLTIMA âncora de saldo até a data (saldo de abertura, de
fechamento ou informado) e somam os movimentos depois dela. O Santander dá a quantidade de
cotas em cada linha; o Itaú dá só o saldo e a cota do dia, e aí as cotas saem de
`saldo ÷ cota`. Movimento sem cota é convertido pela cota da curva na data dele.

**A curva de cota** junta a cota diária da CVM (quando o fundo tem CNPJ) com as cotas que
os próprios extratos imprimem. Entre dois pontos, interpolação geométrica; depois do
último, a curva anda pela taxa da própria série (ou, sem série longa, pela rentabilidade
de 12 meses que o extrato informa) — e isso é marcado como ESTIMADO. Fundo sem cota
nenhuma ganha um ponto sintético 1,0 na primeira âncora: o saldo vira "cotas" de R$ 1.

**Origem do dinheiro.** 'employee' (o participante), 'employer' (a empresa) e 'unknown'.
Contribuição sem origem é rateada pela proporção do saldo do fundo por origem na âncora
mais próxima, e marcada como INFERIDA. A contribuição da empresa é APORTE, nunca
rendimento: tratá-la como retorno faria o casamento 1:1 parecer +100%.

**Aportes previstos.** Depois do último dado real, cada pote que vinha contribuindo todo
mês ganha o último valor no dia típico do mês, até hoje. São calculados na leitura e nunca
gravados: o extrato seguinte os substitui. Como entram no valor e no fluxo ao mesmo tempo,
não mexem no retorno medido.

**Crescimento dos aportes.** Os degraus do aporte mensal são os REAJUSTES. Degraus a menos
de 90 dias viram um só; degrau acima de 20% parece mudança do percentual de contribuição e
fica fora da inferência. O padrão da projeção é 0% real (o aporte só repõe a inflação) até
a conta ter dois reajustes ou 24 meses de dado: um degrau só, anualizado até a
aposentadoria, é exatamente a projeção otimista que não se quer. O primeiro aporte de um
pote, quando menor que o segundo, é mês quebrado (o plano começou no meio do mês) e não
conta como degrau.

**Escada do percentual.** Há plano em que o percentual de contribuição sobe sozinho (1 p.p.
por ano até 8% do salário, e a empresa acompanha). A escada é da conta: o percentual de
hoje, desde quando vale, o degrau e o teto. O aporte previsto e o projetado escalam pela
razão entre o percentual do mês e o do último aporte real — que é o de hoje quando o
degrau já aparece no extrato, e o anterior quando ainda não.
"""
from __future__ import annotations

import bisect
import calendar
import statistics
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple

from app.util import from_cents, to_cents

ORIGINS = ("employee", "employer", "unknown")
# Fluxos: dinheiro que entra ou sai do que é medido. Taxa NÃO é fluxo — é custo, e o custo
# tem de aparecer no rendimento, não sumir como "saída".
FLOW_KINDS = ("contribution", "portability_in", "withdrawal", "other")

STALE_QUOTE_DAYS = 4  # cota mais velha que isso, projetada adiante, é estimativa
ACTIVE_GAP_DAYS = 62  # pote sem contribuição há mais que isso parou de contribuir
STEP_TOLERANCE = 0.005  # variação menor que 0,5% no aporte é arredondamento, não degrau
MERGE_DAYS = 90  # degraus mais próximos que isso são um reajuste só
RATE_CHANGE = 0.20  # degrau maior que isso parece mudança do percentual de contribuição
MIN_REAJUSTES = 2
MIN_MONTHS = 24
LADDER_TOLERANCE = 0.06  # degrau da escada no extrato: razão esperada ± 6% (reajuste junto)


def _d(v: Any) -> date:
    return v if isinstance(v, date) else date.fromisoformat(str(v)[:10])


def _round2(v: float) -> float:
    return round(v + 0.0, 2)


def month_key(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def _months_between(a: date, b: date) -> int:
    return (b.year - a.year) * 12 + (b.month - a.month)


# --- curva de cota ------------------------------------------------------------------


@dataclass
class Curve:
    points: List[Tuple[date, float]] = field(default_factory=list)
    sources: List[str] = field(default_factory=list)  # 'cvm' | 'statement' | 'synthetic'
    rate: float = 0.0  # anual, para andar além dos pontos

    @property
    def synthetic(self) -> bool:
        return bool(self.sources) and all(s == "synthetic" for s in self.sources)


def build_curve(
    cvm: Sequence[Tuple[date, float]],
    statement: Sequence[Tuple[date, float]],
    fallback_rate: Optional[float] = None,
) -> Curve:
    """Junta a cota da CVM com as dos extratos. Dentro do intervalo coberto pela CVM vale
    só ela (é diária e oficial); fora dele, as dos extratos completam."""
    pts: Dict[date, Tuple[float, str]] = {}
    cvm_sorted = sorted((_d(d), float(q)) for d, q in cvm if q and q > 0)
    lo = cvm_sorted[0][0] if cvm_sorted else None
    hi = cvm_sorted[-1][0] if cvm_sorted else None
    for d, q in statement:
        d = _d(d)
        if not q or q <= 0:
            continue
        if lo is not None and lo <= d <= hi:
            continue
        pts.setdefault(d, (float(q), "statement"))
    for d, q in cvm_sorted:
        pts[d] = (q, "cvm")
    datas = sorted(pts)
    curve = Curve(
        points=[(d, pts[d][0]) for d in datas],
        sources=[pts[d][1] for d in datas],
    )
    curve.rate = _trailing_rate(curve.points)
    if curve.rate is None:
        curve.rate = float(fallback_rate or 0.0)
    return curve


def _trailing_rate(points: Sequence[Tuple[date, float]]) -> Optional[float]:
    """Taxa anual dos últimos até 365 dias da própria série. Só com 180 dias ou mais:
    menos que isso, um mês bom anualizado vira promessa."""
    if len(points) < 2:
        return None
    fim_d, fim_q = points[-1]
    alvo = fim_d - timedelta(days=365)
    ref = next(((d, q) for d, q in points if d >= alvo), points[0])
    dias = (fim_d - ref[0]).days
    if dias < 180 or ref[1] <= 0:
        return None
    return (fim_q / ref[1]) ** (365.0 / dias) - 1.0


def synthetic_curve(anchor_date: date, fallback_rate: Optional[float]) -> Curve:
    """Fundo sem cota nenhuma: o saldo vira cotas de R$ 1 a partir da primeira âncora."""
    return Curve(points=[(anchor_date, 1.0)], sources=["synthetic"],
                 rate=float(fallback_rate or 0.0))


@dataclass
class Quote:
    value: float
    estimated: bool
    source: str  # 'cvm' | 'statement' | 'synthetic'
    as_of: date  # data do ponto real mais próximo usado


def quote_at(curve: Curve, t: date) -> Optional[Quote]:
    if not curve.points:
        return None
    datas = [d for d, _ in curve.points]
    i = bisect.bisect_right(datas, t)
    if i == 0:  # antes do primeiro ponto: volta pela taxa
        d0, q0 = curve.points[0]
        q = q0 * (1.0 + curve.rate) ** (-(d0 - t).days / 365.0)
        return Quote(q, True, curve.sources[0], d0)
    d1, q1 = curve.points[i - 1]
    if d1 == t:
        return Quote(q1, False, curve.sources[i - 1], d1)
    if i == len(datas):  # depois do último: anda pela taxa
        dias = (t - d1).days
        q = q1 * (1.0 + curve.rate) ** (dias / 365.0)
        return Quote(q, dias > STALE_QUOTE_DAYS, curve.sources[i - 1], d1)
    d2, q2 = curve.points[i]
    frac = (t - d1).days / (d2 - d1).days
    q = q1 * (q2 / q1) ** frac
    fonte = "cvm" if curve.sources[i - 1] == curve.sources[i] == "cvm" else curve.sources[i - 1]
    return Quote(q, False, fonte, d1)


# --- movimentos ---------------------------------------------------------------------


def eff_date(m: Dict[str, Any]) -> date:
    """Data em que o movimento vira cota. O dinheiro conta a partir dela."""
    return _d(m.get("quota_date") or m["date"])


def _breakdowns(balances: Sequence[Dict[str, Any]]) -> List[Tuple[date, Dict[str, float]]]:
    """Âncoras com saldo POR ORIGEM conhecida, por data."""
    por_data: Dict[date, Dict[str, float]] = {}
    for b in balances:
        por_data.setdefault(_d(b["date"]), {})[b["origin"]] = float(b["amount"])
    out = []
    for d in sorted(por_data):
        conhecidas = {o: v for o, v in por_data[d].items() if o != "unknown" and v > 0}
        if conhecidas and por_data[d].get("unknown", 0.0) <= 0:
            out.append((d, conhecidas))
    return out


def split_unknown(
    movements: Sequence[Dict[str, Any]], balances: Sequence[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Rateia o movimento sem origem pela proporção do saldo do fundo por origem.

    Usa a âncora mais recente até a data do movimento; sem nenhuma antes, a primeira
    depois. Sem âncora com origem, o movimento fica 'unknown'. O que é rateado leva
    `inferred=True`, e a tela diz isso.
    """
    ancoras = _breakdowns(balances)
    out: List[Dict[str, Any]] = []
    for m in movements:
        if m["origin"] != "unknown" or not ancoras:
            out.append(m)
            continue
        d = _d(m["date"])
        antes = [a for a in ancoras if a[0] <= d]
        _, saldo = antes[-1] if antes else ancoras[0]
        total = sum(saldo.values())
        origens = sorted(saldo)
        restante = round(float(m["amount"]), 2)
        for k, o in enumerate(origens):
            parte = saldo[o] / total
            valor = restante if k == len(origens) - 1 else round(float(m["amount"]) * parte, 2)
            restante = round(restante - valor, 2)
            novo = {**m, "origin": o, "amount": valor, "inferred": True}
            if m.get("quotas") is not None:
                novo["quotas"] = float(m["quotas"]) * parte
            out.append(novo)
    return out


def projected_contributions(
    movements: Sequence[Dict[str, Any]], data_until: date, today: date,
    retirement: Optional[date] = None,
    factor: Optional[Callable[[str], float]] = None,
) -> List[Dict[str, Any]]:
    """Aportes previstos de UM fundo, por origem, entre o último dado real e hoje.

    `factor(mês)` escala o último valor real — a escada do percentual."""
    out: List[Dict[str, Any]] = []
    for origem in ORIGINS:
        contribs = sorted(
            (m for m in movements
             if m["origin"] == origem and m["kind"] == "contribution"
             and not m.get("aggregate") and not m.get("projected")),
            key=lambda m: _d(m["date"]),
        )
        if len(contribs) < 2:
            continue
        ultimo = contribs[-1]
        ultima_data = _d(ultimo["date"])
        if (data_until - ultima_data).days > ACTIVE_GAP_DAYS:
            continue  # parou de contribuir
        dia = int(statistics.median(_d(m["date"]).day for m in contribs[-6:]))
        ano, mes = ultima_data.year, ultima_data.month
        while True:
            ano, mes = (ano + 1, 1) if mes == 12 else (ano, mes + 1)
            quando = date(ano, mes, min(dia, calendar.monthrange(ano, mes)[1]))
            if quando > today or (retirement and quando > retirement):
                break
            if quando <= data_until:
                continue  # dentro do período já coberto por extrato: não se inventa passado
            out.append({
                "origin": origem, "kind": "contribution", "date": quando.isoformat(),
                "quota_date": None,
                "amount": _round2(float(ultimo["amount"]) * (factor(month_key(quando))
                                                              if factor else 1.0)),
                "quota": None,
                "quotas": None, "aggregate": False, "projected": True,
                "inferred": bool(ultimo.get("inferred")),
            })
    return out


# --- conta preparada ----------------------------------------------------------------


@dataclass
class Pot:
    fund_id: int
    origin: str
    balances: List[Dict[str, Any]]
    movements: List[Dict[str, Any]]  # sem agregados, com previstos
    curve: Curve

    @property
    def first_anchor(self) -> Optional[Dict[str, Any]]:
        return self.balances[0] if self.balances else None


@dataclass
class Prepared:
    account: Dict[str, Any]
    pots: List[Pot]
    curves: Dict[int, Curve]  # por fundo
    movements: List[Dict[str, Any]]  # todos (com agregados e previstos), com fund_id
    data_until: Optional[date]
    today: Optional[date] = None


def statement_quotes(
    balances: Iterable[Dict[str, Any]], movements: Iterable[Dict[str, Any]]
) -> List[Tuple[date, float]]:
    out = []
    for b in balances:
        if b.get("quota"):
            out.append((_d(b["date"]), float(b["quota"])))
    for m in movements:
        if m.get("quota") and not m.get("aggregate"):
            out.append((eff_date(m), float(m["quota"])))
    return out


def prepare(
    account: Dict[str, Any],
    funds: Sequence[Dict[str, Any]],
    today: date,
) -> Prepared:
    """Monta os potes de uma conta.

    `funds`: `[{'fund': {...}, 'balances': [...], 'movements': [...], 'cvm': [(d, q)],
    'statements': [...]}]` — linhas cruas do banco.
    """
    retirement = _d(account["retirement_date"]) if account.get("retirement_date") else None
    fins: List[date] = []
    for f in funds:
        fins += [_d(b["date"]) for b in f["balances"]]
        fins += [_d(m["date"]) for m in f["movements"]]
        fins += [_d(s["period_end"]) for s in f.get("statements", [])]
    data_until = max(fins) if fins else None

    reais = [
        split_unknown([{**m, "fund_id": f["fund"]["id"]} for m in f["movements"]], f["balances"])
        for f in funds
    ]
    fator = ladder_factor(account, [m for ms in reais for m in ms])

    pots: List[Pot] = []
    curves: Dict[int, Curve] = {}
    todos: List[Dict[str, Any]] = []
    for f, movs in zip(funds, reais):
        fund = f["fund"]
        if data_until is not None:
            movs = movs + [
                {**m, "fund_id": fund["id"]}
                for m in projected_contributions(movs, data_until, today, retirement, fator)
            ]
        fallback = (fund.get("returns") or {}).get("12m")
        curve = build_curve(f.get("cvm", []), statement_quotes(f["balances"], movs), fallback)
        if not curve.points:
            datas = sorted(_d(b["date"]) for b in f["balances"])
            if datas:
                curve = synthetic_curve(datas[0], fallback)
        curves[fund["id"]] = curve
        todos += movs
        inicio_fundo = min((_d(b["date"]) for b in f["balances"]), default=None)
        for origem in ORIGINS:
            bals = sorted((b for b in f["balances"] if b["origin"] == origem),
                          key=lambda b: _d(b["date"]))
            mv = sorted((m for m in movs if m["origin"] == origem and not m.get("aggregate")),
                        key=eff_date)
            # Origem que começa a contribuir num fundo já acompanhado (a empresa que passa
            # a casar depois da abertura) parte de ZERO naquela abertura. Sem isso o pote
            # não teria âncora e os aportes dele sumiriam do valor.
            if not bals and mv and inicio_fundo is not None and inicio_fundo < eff_date(mv[0]):
                bals = [{"origin": origem, "date": inicio_fundo.isoformat(), "amount": 0.0,
                         "quota": None, "quotas": 0.0, "role": "opening"}]
            if bals or mv:
                pots.append(Pot(fund["id"], origem, bals, mv, curve))
    return Prepared(account, pots, curves, todos, data_until, today)


def _units(b: Dict[str, Any], curve: Curve) -> Optional[float]:
    if b.get("quotas") is not None:
        return float(b["quotas"])
    if b.get("quota"):
        return float(b["amount"]) / float(b["quota"])
    q = quote_at(curve, _d(b["date"]))
    return float(b["amount"]) / q.value if q and q.value > 0 else None


def pot_value(pot: Pot, t: date) -> Optional[Dict[str, Any]]:
    """Valor do pote em `t`, ou None antes da primeira âncora (não se reconstrói o
    passado de trás para frente)."""
    ancoras = [b for b in pot.balances if _d(b["date"]) <= t]
    if not ancoras:
        return None
    a = ancoras[-1]
    unidades = _units(a, pot.curve)
    if unidades is None:
        return None
    estimado = False
    ad = _d(a["date"])
    for m in pot.movements:
        e = eff_date(m)
        if not (ad < e <= t):
            continue
        if m.get("quotas") is not None:
            unidades += float(m["quotas"])
        else:
            q = quote_at(pot.curve, e)
            if q is None or q.value <= 0:
                continue
            unidades += float(m["amount"]) / q.value
        estimado = estimado or bool(m.get("projected"))
    q = quote_at(pot.curve, t)
    if q is None:
        return None
    return {"value": unidades * q.value, "estimated": estimado or q.estimated}


def pot_breakdown(pot: Pot, t: date) -> Optional[Dict[str, Any]]:
    """Valor em `t` separado em abertura (saldo da primeira âncora), aporte líquido depois
    dela e rendimento (o resto)."""
    st = pot_value(pot, t)
    if st is None:
        return None
    primeira = pot.first_anchor
    abertura = float(primeira["amount"])
    pd = _d(primeira["date"])
    aporte = sum(
        float(m["amount"]) for m in pot.movements
        if m["kind"] in FLOW_KINDS and pd < eff_date(m) <= t
    )
    return {
        "value": st["value"], "estimated": st["estimated"],
        "opening": abertura, "contributed": aporte,
        "returns": st["value"] - abertura - aporte,
    }


def _zero() -> Dict[str, float]:
    return {o: 0.0 for o in ORIGINS}


def breakdown(prepared: Sequence[Prepared], t: date) -> Optional[Dict[str, Any]]:
    """Soma das contas em `t`. None quando nenhuma conta tem valor ainda.

    Em centavos inteiros, pote a pote: o total de "Todas" tem de ser exatamente a soma dos
    totais de cada conta que a tela mostra, e arredondar só no fim dava um centavo de
    diferença entre os dois."""
    valor, est, visto = 0, False, False
    abertura = {o: 0 for o in ORIGINS}
    aporte = {o: 0 for o in ORIGINS}
    por_origem = {o: 0 for o in ORIGINS}
    for p in prepared:
        for pot in p.pots:
            b = pot_breakdown(pot, t)
            if b is None:
                continue
            visto = True
            v = to_cents(b["value"])
            valor += v
            est = est or b["estimated"]
            abertura[pot.origin] += to_cents(b["opening"])
            aporte[pot.origin] += to_cents(b["contributed"])
            por_origem[pot.origin] += v
    if not visto:
        return None
    rend = valor - sum(abertura.values()) - sum(aporte.values())
    return {
        "value": from_cents(valor),
        "returns": from_cents(rend),
        "estimated": est,
        "opening": {o: from_cents(v) for o, v in abertura.items()},
        "contributed": {o: from_cents(v) for o, v in aporte.items()},
        "by_origin": {o: from_cents(v) for o, v in por_origem.items()},
    }


def tracked_since(p: Prepared) -> Optional[date]:
    datas = [_d(pot.first_anchor["date"]) for pot in p.pots if pot.first_anchor]
    return min(datas) if datas else None


def month_ends(start: date, end: date) -> List[date]:
    """Último dia de cada mês de `start` a `end`, mais o próprio `end`."""
    out: List[date] = []
    ano, mes = start.year, start.month
    while True:
        fim = date(ano, mes, calendar.monthrange(ano, mes)[1])
        if fim >= end:
            break
        if fim >= start:
            out.append(fim)
        ano, mes = (ano + 1, 1) if mes == 12 else (ano, mes + 1)
    out.append(end)
    return out


def history(prepared: Sequence[Prepared], today: date) -> List[Dict[str, Any]]:
    inicios = [d for d in (tracked_since(p) for p in prepared) if d is not None]
    if not inicios:
        return []
    pontos = []
    for t in [min(inicios)] + month_ends(min(inicios), today):
        b = breakdown(prepared, t)
        if b is not None and (not pontos or pontos[-1]["date"] != t.isoformat()):
            por_conta = {}
            for p in prepared:
                bp = breakdown([p], t)
                if bp is not None:
                    por_conta[str(p.account["id"])] = bp["value"]
            pontos.append({"date": t.isoformat(), **b, "by_account": por_conta})
    return pontos


def monthly_contributions(prepared: Sequence[Prepared]) -> List[Dict[str, Any]]:
    """Contribuições por mês e origem — as reais (antes ou depois da âncora) e as
    previstas. Os agregados ficam fora: não têm mês."""
    meses: Dict[str, Dict[str, Any]] = {}
    for p in prepared:
        for m in p.movements:
            if m["kind"] != "contribution" or m.get("aggregate"):
                continue
            k = month_key(_d(m["date"]))
            linha = meses.setdefault(k, {"month": k, "by_origin": _zero(), "by_account": {},
                                         "projected": False, "inferred": False})
            linha["by_origin"][m["origin"]] += float(m["amount"])
            conta = str(p.account["id"])
            linha["by_account"][conta] = linha["by_account"].get(conta, 0.0) + float(m["amount"])
            linha["projected"] = linha["projected"] or bool(m.get("projected"))
            linha["inferred"] = linha["inferred"] or bool(m.get("inferred"))
    out = []
    for k in sorted(meses):
        linha = meses[k]
        linha["by_origin"] = {o: _round2(v) for o, v in linha["by_origin"].items()}
        linha["by_account"] = {c: _round2(v) for c, v in linha["by_account"].items()}
        out.append(linha)
    return out


def monthly_level(p: Prepared) -> Dict[str, float]:
    """Aporte mensal atual por origem: o último valor de cada pote que segue ativo — no
    percentual de hoje, quando a conta tem escada."""
    out = _zero()
    if p.data_until is None:
        return out
    fator = ladder_factor(p.account, p.movements)
    escala = fator(month_key(p.today or p.data_until)) if fator else 1.0
    aposentou = (
        p.account.get("retirement_date")
        and _d(p.account["retirement_date"]) <= p.data_until
    )
    if aposentou:
        return out
    for pot in p.pots:
        reais = [m for m in pot.movements
                 if m["kind"] == "contribution" and not m.get("projected")]
        if not reais:
            continue
        ultimo = max(reais, key=lambda m: _d(m["date"]))
        if (p.data_until - _d(ultimo["date"])).days <= ACTIVE_GAP_DAYS:
            out[pot.origin] += float(ultimo["amount"]) * escala
    return {o: _round2(v) for o, v in out.items()}


def flows(prepared: Sequence[Prepared]) -> List[Dict[str, Any]]:
    """Fluxos da previdência no sinal do TWR (entrada positiva).

    A primeira âncora de cada pote entra como APORTE na data dela: antes dela o pote não
    tem valor, e sem o fluxo o dinheiro que "aparece" viraria retorno. Movimento anterior
    à âncora já está dentro dela e não é fluxo.
    """
    out: List[Dict[str, Any]] = []
    for p in prepared:
        for pot in p.pots:
            primeira = pot.first_anchor
            if primeira is None:
                continue
            pd = _d(primeira["date"])
            if float(primeira["amount"]) > 0:
                out.append({"date": pd.isoformat(), "amount": _round2(float(primeira["amount"])),
                            "source": "prev", "kind": "PENSION_OPENING"})
            for m in pot.movements:
                if m["kind"] not in FLOW_KINDS or eff_date(m) <= pd:
                    continue
                out.append({"date": eff_date(m).isoformat(), "amount": _round2(float(m["amount"])),
                            "source": "prev", "kind": "PENSION"})
    return sorted(out, key=lambda f: f["date"])


def value_at(prepared: Sequence[Prepared], t: date) -> float:
    b = breakdown(prepared, t)
    return b["value"] if b else 0.0


# --- reajustes e crescimento --------------------------------------------------------


def _level_series(movements: Sequence[Dict[str, Any]]) -> List[Tuple[date, float]]:
    """Nível do aporte mensal da conta em cada data de contribuição: a soma, por pote, do
    último valor contribuído — de potes que seguem ativos naquela data."""
    reais = sorted(
        (m for m in movements
         if m["kind"] == "contribution" and not m.get("aggregate") and not m.get("projected")),
        key=lambda m: _d(m["date"]),
    )
    # Mês quebrado: o primeiro aporte de um pote menor que o segundo é o plano começando
    # no meio do mês (26/31 do valor cheio), não um reajuste logo no segundo mês.
    por_pote: Dict[Tuple[Any, str], List[Dict[str, Any]]] = {}
    for m in reais:
        por_pote.setdefault((m.get("fund_id"), m["origin"]), []).append(m)
    quebrados = {
        id(ms[0]) for ms in por_pote.values()
        if len(ms) >= 2
        and float(ms[0]["amount"]) < float(ms[1]["amount"]) * (1.0 - STEP_TOLERANCE)
    }
    reais = [m for m in reais if id(m) not in quebrados]
    ultimo: Dict[Tuple[Any, str], Tuple[date, float]] = {}
    serie: List[Tuple[date, float]] = []
    for d in sorted({_d(m["date"]) for m in reais}):
        for m in reais:
            if _d(m["date"]) == d:
                ultimo[(m.get("fund_id"), m["origin"])] = (d, float(m["amount"]))
        nivel = sum(v for (dd, v) in ultimo.values() if (d - dd).days <= ACTIVE_GAP_DAYS)
        serie.append((d, round(nivel, 2)))
    return serie


def ipca_between(monthly: Dict[str, float], start: str, end: str) -> Optional[float]:
    """Fator do IPCA dos meses em (start, end]. Meses finais ainda não publicados são
    tolerados; buraco no meio devolve None."""
    meses = sorted(m for m in monthly if start < m <= end)
    if not meses:
        return 1.0 if start >= end else None
    ano, mes = int(start[:4]), int(start[5:7])
    fator = 1.0
    while True:
        ano, mes = (ano + 1, 1) if mes == 12 else (ano, mes + 1)
        k = f"{ano:04d}-{mes:02d}"
        if k > meses[-1]:
            break
        if k not in monthly:
            return None
        fator *= 1.0 + float(monthly[k]) / 100.0
    return fator


def _prev_month(k: str, n: int = 1) -> str:
    ano, mes = int(k[:4]), int(k[5:7])
    for _ in range(n):
        ano, mes = (ano - 1, 12) if mes == 1 else (ano, mes - 1)
    return f"{ano:04d}-{mes:02d}"


def reajustes(
    movements: Sequence[Dict[str, Any]], ipca_monthly: Dict[str, float],
    account: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    lad = ladder(account) if account else None
    serie = _level_series(movements)
    degraus: List[Tuple[date, float, float]] = []
    for (d0, v0), (d1, v1) in zip(serie, serie[1:]):
        if v0 > 0 and abs(v1 / v0 - 1.0) > STEP_TOLERANCE:
            degraus.append((d1, v0, v1))
    # degraus próximos viram um só: do nível antes do primeiro ao depois do último
    juntos: List[Tuple[date, float, float, date]] = []
    for d, antes, depois in degraus:
        if juntos and (d - juntos[-1][3]).days <= MERGE_DAYS:
            ini, a0, _, _ = juntos[-1]
            juntos[-1] = (ini, a0, depois, d)
        else:
            juntos.append((d, antes, depois, d))
    out = []
    for d, antes, depois, _ in juntos:
        pct = depois / antes - 1.0
        k = month_key(d)
        ipca = ipca_between(ipca_monthly, _prev_month(k, 13), _prev_month(k, 1))
        meses_ipca = len([m for m in ipca_monthly if _prev_month(k, 13) < m <= _prev_month(k, 1)])
        ipca12 = ipca - 1.0 if ipca is not None and meses_ipca >= 10 else None
        out.append({
            "month": k, "before": _round2(antes), "after": _round2(depois),
            "pct": round(pct, 6),
            "ipca_12m": round(ipca12, 6) if ipca12 is not None else None,
            "real": round((1.0 + pct) / (1.0 + ipca12) - 1.0, 6) if ipca12 is not None else None,
            "rate_change": abs(pct) > RATE_CHANGE or _is_ladder_step(lad, k, 1.0 + pct),
        })
    return out


def growth(
    account: Dict[str, Any], movements: Sequence[Dict[str, Any]],
    ipca_monthly: Dict[str, float],
) -> Dict[str, Any]:
    """Crescimento REAL ao ano do aporte, e qual deles a projeção usa."""
    serie = _level_series(movements)
    rs = reajustes(movements, ipca_monthly, account)
    meses = _months_between(serie[0][0], serie[-1][0]) + 1 if serie else 0
    validos = [r for r in rs if not r["rate_change"]]

    inferido: Optional[float] = None
    if validos and all(r["real"] is not None for r in validos):
        # Cada reajuste já vem comparado ao IPCA dos 12 meses antes dele. A média dos
        # ganhos reais, contando no máximo um reajuste por ano, não anualiza de mais: as
        # pontas da série (do 1º aporte ao último) pegam dois reajustes e só ~21 meses de
        # inflação, e isso inflava o crescimento em mais de 1 p.p. ao ano.
        fator = 1.0
        for r in validos:
            fator *= 1.0 + r["real"]
        anos = max(len(validos), meses / 12.0)
        inferido = round(fator ** (1.0 / anos) - 1.0, 6)
    elif len(serie) >= 2 and meses >= 2:
        primeiro, ultimo = serie[0][1], serie[-1][1]
        for r in rs:  # mudança de percentual não é crescimento: tira o degrau dela
            if r["rate_change"]:
                ultimo /= 1.0 + r["pct"]
        ipca = ipca_between(ipca_monthly, month_key(serie[0][0]), month_key(serie[-1][0]))
        if primeiro > 0 and ipca is not None:
            real_total = (ultimo / primeiro) / ipca
            inferido = round(real_total ** (12.0 / max(meses - 1, 12)) - 1.0, 6)

    modo = account.get("growth_mode") or "auto"
    custom = account.get("growth_custom")
    if modo == "custom" and custom is not None:
        usado, motivo = float(custom), "valor escolhido por você"
    elif modo == "zero":
        usado, motivo = 0.0, "só repõe a inflação, por escolha sua"
    elif inferido is not None and (len(validos) >= MIN_REAJUSTES or meses >= MIN_MONTHS):
        usado = inferido
        motivo = f"inferido de {len(validos)} reajuste(s) em {meses} meses de aporte"
    elif inferido is None and (len(validos) >= MIN_REAJUSTES or meses >= MIN_MONTHS):
        usado = 0.0
        motivo = "sem o IPCA não dá para separar o reajuste da inflação; supõe que o aporte só repõe a inflação"
    else:
        usado = 0.0
        n = len(validos)
        motivo = (
            f"{n} reajuste{'s' if n != 1 else ''} em {meses} meses de aporte: até haver "
            f"{MIN_REAJUSTES} reajustes ou {MIN_MONTHS} meses, a projeção supõe que o aporte "
            "só repõe a inflação"
        )
    return {
        "mode": modo, "used": round(usado, 6), "inferred": inferido,
        "custom": custom, "reason": motivo, "reajustes": rs, "months_of_data": meses,
    }


# --- escada do percentual -----------------------------------------------------------


def _ym(k: str) -> int:
    return int(k[:4]) * 12 + int(k[5:7]) - 1


def _ym_key(n: int) -> str:
    return f"{n // 12:04d}-{n % 12 + 1:02d}"


def ladder(account: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """A escada da conta (percentuais em %: 3.0 é 3% do salário), ou None."""
    if not account or account.get("ladder_rate") is None or not account.get("ladder_since"):
        return None
    rate = float(account["ladder_rate"])
    return {
        "rate": rate, "since": str(account["ladder_since"])[:7],
        "step": float(account.get("ladder_step") or 0.0),
        "cap": max(rate, float(account.get("ladder_cap") or rate)),
    }


def ladder_rate_at(lad: Dict[str, Any], k: str) -> float:
    """Percentual do mês `k`: sobe `step` a cada 12 meses de `since`, até o teto. Antes de
    `since`, desce pela mesma escada."""
    n = (_ym(k) - _ym(lad["since"])) // 12
    return max(0.0, min(lad["cap"], lad["rate"] + lad["step"] * n))


def _is_ladder_step(lad: Optional[Dict[str, Any]], month: str, ratio: float) -> bool:
    """O degrau do aporte é um degrau da escada? Tem de cair a até 2 meses de um degrau
    programado e ter a razão dele (3%→4% é ×4/3): um reajuste de salário de 8% não é."""
    if not lad or lad["step"] <= 0:
        return False
    n = round((_ym(month) - _ym(lad["since"])) / 12)
    programado = _ym(lad["since"]) + 12 * n
    if abs(_ym(month) - programado) > 2:
        return False
    antes = ladder_rate_at(lad, _ym_key(programado - 1))
    depois = ladder_rate_at(lad, _ym_key(programado))
    if antes <= 0 or depois <= antes:
        return False
    return abs(ratio / (depois / antes) - 1.0) <= LADDER_TOLERANCE


def ladder_data_rate(lad: Dict[str, Any], serie: Sequence[Tuple[date, float]]) -> Optional[float]:
    """Percentual em que saiu o último aporte REAL. O degrau programado mais recente só
    conta se aparece no extrato: o aporte do mês do degrau ainda pode sair no percentual
    velho (sobe para 3% num mês e o aporte daquele mês ainda sai a 2%)."""
    if not serie:
        return None
    k = month_key(serie[-1][0])
    agora = ladder_rate_at(lad, k)
    n = (_ym(k) - _ym(lad["since"])) // 12
    degrau = _ym(lad["since"]) + 12 * n
    antes = ladder_rate_at(lad, _ym_key(degrau - 1))
    if antes <= 0 or antes >= agora:
        return agora or None
    esperado = agora / antes
    for (_, v0), (d1, v1) in zip(serie, serie[1:]):
        if (_ym(month_key(d1)) >= degrau - 1 and v0 > 0
                and abs((v1 / v0) / esperado - 1.0) <= LADDER_TOLERANCE):
            return agora
    return antes


def ladder_factor(
    account: Optional[Dict[str, Any]], movements: Sequence[Dict[str, Any]]
) -> Optional[Callable[[str], float]]:
    """Mês -> quanto o aporte daquele mês é do último aporte real (1,5 de 2% para 3%)."""
    lad = ladder(account)
    if lad is None:
        return None
    base = ladder_data_rate(lad, _level_series(movements))
    if not base:
        return None
    return lambda k: ladder_rate_at(lad, k) / base


def ladder_summary(p: Prepared, today: date) -> Optional[Dict[str, Any]]:
    """A escada como a tela e a projeção precisam: o percentual de hoje, o do último
    aporte real e os degraus daqui até o teto."""
    lad = ladder(p.account)
    if lad is None:
        return None
    serie = _level_series(p.movements)
    hoje = month_key(today)
    agora = ladder_rate_at(lad, hoje)
    degraus = []
    if lad["step"] > 0:
        n = (_ym(hoje) - _ym(lad["since"])) // 12 + 1
        r = agora
        while r < lad["cap"] and len(degraus) < 100:
            k = _ym_key(_ym(lad["since"]) + 12 * n)
            r = ladder_rate_at(lad, k)
            degraus.append({"month": k, "rate": r})
            n += 1
    return {
        **lad, "now": agora,
        "data_rate": ladder_data_rate(lad, serie),
        "data_month": month_key(serie[-1][0]) if serie else None,
        "steps": degraus,
    }


def fund_return_12m(curve: Curve, today: date) -> Optional[float]:
    """Retorno de 12 meses pela curva — só quando ela tem cota real nas duas pontas."""
    if not curve.points or curve.synthetic:
        return None
    inicio = today - timedelta(days=365)
    if curve.points[0][0] > inicio + timedelta(days=7):
        return None
    a, b = quote_at(curve, inicio), quote_at(curve, today)
    if a is None or b is None or a.value <= 0 or b.estimated:
        return None
    return round(b.value / a.value - 1.0, 6)


def tax_year(prepared: Sequence[Prepared], year: int) -> Dict[str, Any]:
    """Contribuições do participante no ano — a base da dedução do PGBL no IR."""
    total, inferido = 0.0, 0.0
    for p in prepared:
        for m in p.movements:
            if (m["origin"] != "employee" or m["kind"] != "contribution"
                    or m.get("projected") or _d(m["date"]).year != year):
                continue
            total += float(m["amount"])
            if m.get("inferred"):
                inferido += float(m["amount"])
    return {"year": year, "employee": _round2(total), "inferred": _round2(inferido)}
