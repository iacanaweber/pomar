"""Orquestração da previdência: banco + CVM + SGS -> resumo, histórico e fluxos.

O cálculo é todo de `services/pension.py`; aqui só se busca o que ele precisa.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence

from app.clients.sgs_bcb import IPCA_SERIES, monthly_from
from app.repositories import last_known_repo
from app.repositories import pension_repo as repo
from app.repositories.db import Database
from app.services import pension as pen
from app.util import from_cents, to_cents

log = logging.getLogger("pomar.pension")

REFRESH_KEY = "pension:cvm_refresh"
REFRESH_HOURS = 20  # o informe da CVM muda uma vez por dia útil
BACKFILL_DAYS = 400  # um ano de cota antes do primeiro dado dá o retorno de 12 meses

_refresh_task: Optional[asyncio.Task] = None


def _months(start: date, end: date) -> List[date]:
    out, ano, mes = [], start.year, start.month
    while (ano, mes) <= (end.year, end.month):
        out.append(date(ano, mes, 1))
        ano, mes = (ano + 1, 1) if mes == 12 else (ano, mes + 1)
    return out


async def refresh_quotes(db: Database, cvm, today: Optional[date] = None) -> Dict[str, Any]:
    """Baixa da CVM as cotas que faltam: do último dia gravado (ou de um ano antes do
    primeiro dado) até hoje. O mês corrente é sempre relido, porque cresce todo dia."""
    today = today or date.today()
    cnpjs = await repo.tracked_cnpjs(db)
    if not cnpjs:
        return {"months": 0, "quotes": 0}
    ultimos = await repo.last_quote_dates(db)
    por_mes: Dict[date, set] = {}
    for cnpj in cnpjs:
        if cnpj in ultimos:
            inicio = date.fromisoformat(ultimos[cnpj])
        else:
            primeiro = await repo.earliest_data_date(db, cnpj)
            base = date.fromisoformat(primeiro) if primeiro else today
            inicio = min(base, today) - timedelta(days=BACKFILL_DAYS)
        for m in _months(inicio, today):
            por_mes.setdefault(m, set()).add(cnpj)
    gravadas = 0
    for mes in sorted(por_mes):
        try:
            linhas = await cvm.month_quotes(mes, por_mes[mes])
        except Exception as exc:  # noqa: BLE001 — a fonte cair não derruba nada
            log.warning("CVM indisponível em %s: %r", mes.strftime("%Y-%m"), exc)
            break
        gravadas += await repo.save_quotes(db, linhas)
    await last_known_repo.put(
        db, REFRESH_KEY, {"at": datetime.now(timezone.utc).isoformat(), "quotes": gravadas},
        source="cvm",
    )
    return {"months": len(por_mes), "quotes": gravadas}


async def last_refresh(db: Database) -> Optional[str]:
    row = await last_known_repo.get(db, REFRESH_KEY)
    if not row:
        return None
    valor = row.get("value") or {}
    return valor.get("at") if isinstance(valor, dict) else None


def schedule_refresh(db: Database, cvm, force: bool = False) -> None:
    """Atualiza as cotas em segundo plano, sem segurar a resposta. Uma de cada vez."""
    global _refresh_task
    if _refresh_task is not None and not _refresh_task.done():
        return

    async def run() -> None:
        try:
            if not force:
                quando = await last_refresh(db)
                if quando:
                    idade = datetime.now(timezone.utc) - datetime.fromisoformat(quando)
                    if idade < timedelta(hours=REFRESH_HOURS):
                        return
            await refresh_quotes(db, cvm)
        except Exception as exc:  # noqa: BLE001
            log.warning("atualização das cotas da CVM falhou: %r", exc)

    _refresh_task = asyncio.get_running_loop().create_task(run())


async def prepared_accounts(
    db: Database, today: date, account_id: Optional[int] = None,
    include_archived: bool = False,
) -> List[pen.Prepared]:
    contas = await repo.list_accounts(db, include_archived=include_archived)
    if account_id is not None:
        contas = [c for c in contas if c["id"] == account_id]
    return [pen.prepare(c, await repo.load_account(db, c), today) for c in contas]


async def ipca_monthly(sgs, since: date) -> Dict[str, float]:
    try:
        obs = await sgs.series_range(IPCA_SERIES, since)
    except Exception:  # noqa: BLE001
        obs = None
    return monthly_from(obs) if obs else {}


async def cdi_12m(sgs, today: date) -> Optional[float]:
    try:
        obs = await sgs.series_range(12, today - timedelta(days=365), today)
    except Exception:  # noqa: BLE001
        return None
    if not obs:
        return None
    fator = 1.0
    for o in obs:
        fator *= 1.0 + float(o["value"]) / 100.0
    return round(fator - 1.0, 6)


def _fund_out(fund: Dict[str, Any], pots: Sequence[pen.Pot], curve: pen.Curve,
              today: date, cdi: Optional[float]) -> Dict[str, Any]:
    # Em centavos, pote a pote, como `pen.breakdown`: senão o fundo e a conta, que a tela
    # mostra lado a lado, divergem em um centavo.
    por_origem = {o: 0 for o in pen.ORIGINS}
    for pot in pots:
        b = pen.pot_breakdown(pot, today)
        if b is not None:
            por_origem[pot.origin] += to_cents(b["value"])
    q = pen.quote_at(curve, today) if curve.points and not curve.synthetic else None
    if q is None:
        fonte = "none"
    elif q.estimated:
        fonte = "estimated"
    else:
        fonte = "cvm" if q.source == "cvm" else "statement"
    reportado = fund.get("returns") or {}
    r12 = pen.fund_return_12m(curve, today)
    r12_fonte = "quotas" if r12 is not None else None
    if r12 is None and reportado.get("12m") is not None:
        r12, r12_fonte = float(reportado["12m"]), "statement"
    return {
        "id": fund["id"], "key": fund["key"], "name": fund["name"], "cnpj": fund.get("cnpj"),
        "admin_fee": fund.get("admin_fee"),
        "value": from_cents(sum(por_origem.values())),
        "by_origin": {o: from_cents(v) for o, v in por_origem.items()},
        # A cota do DIA do ponto real, não a projetada até hoje: o rótulo diz "cota de
        # 03/12", e o valor tem de ser o daquele dia.
        "quota": (
            next((v for d, v in curve.points if d == q.as_of), round(q.value, 8)) if q else None
        ),
        "quota_date": q.as_of.isoformat() if q else None,
        "quota_source": fonte,
        "return_12m": r12, "return_12m_source": r12_fonte,
        "cdi_12m": cdi,
        "pct_cdi": round(r12 / cdi, 4) if (r12 is not None and cdi) else None,
        "reported_returns": {k: v for k, v in reportado.items() if k != "as_of"},
    }


async def summary(db: Database, sgs, today: Optional[date] = None) -> Dict[str, Any]:
    today = today or date.today()
    preparadas = await prepared_accounts(db, today, include_archived=True)
    if not preparadas:
        return {"accounts": [], "total": 0.0, "by_origin": {}, "monthly": {},
                "tax_year": None, "quotes_refreshed_at": await last_refresh(db), "warnings": []}

    primeira = min(
        (pen._d(m["date"]) for p in preparadas for m in p.movements), default=today
    )
    ipca = await ipca_monthly(sgs, date(primeira.year - 1, 1, 1))
    cdi = await cdi_12m(sgs, today)
    avisos: List[str] = []
    if not ipca:
        avisos.append("IPCA indisponível: os reajustes saem sem a comparação com a inflação.")

    contas = []
    for p in preparadas:
        acc = p.account
        b = pen.breakdown([p], today)
        fundos_db = await repo.load_account(db, acc)
        fundos = [
            _fund_out(f["fund"], [pot for pot in p.pots if pot.fund_id == f["fund"]["id"]],
                      p.curves.get(f["fund"]["id"], pen.Curve()), today, cdi)
            for f in fundos_db
        ]
        previstos = sum(float(m["amount"]) for m in p.movements if m.get("projected"))
        contas.append({
            **{k: acc.get(k) for k in (
                "id", "key", "name", "institution", "sponsor", "plan_type", "tax_regime",
                "start_date", "retirement_date", "income_type", "income_factor")},
            "archived": bool(acc.get("archived")),
            "value": b["value"] if b else 0.0,
            "by_origin": b["by_origin"] if b else {},
            "opening": b["opening"] if b else {},
            "contributed": b["contributed"] if b else {},
            "returns": b["returns"] if b else 0.0,
            "tracked_since": (pen.tracked_since(p).isoformat() if pen.tracked_since(p) else None),
            "data_until": p.data_until.isoformat() if p.data_until else None,
            "estimated": bool(b and b["estimated"]),
            "projected_contributions": round(previstos, 2),
            "inferred_origin": any(m.get("inferred") for m in p.movements),
            "monthly": pen.monthly_level(p),
            "growth": pen.growth(acc, p.movements, ipca),
            "ladder": pen.ladder_summary(p, today),
            "funds": fundos,
            "statements": await repo.list_statements(db, acc["id"]),
        })

    ativas = [c for c in contas if not c["archived"]]
    ativas_prep = [p for p in preparadas if not p.account.get("archived")]
    total = round(sum(c["value"] for c in ativas), 2)
    por_origem = {o: round(sum(c["by_origin"].get(o, 0.0) for c in ativas), 2)
                  for o in pen.ORIGINS}
    mensal = {o: round(sum(c["monthly"].get(o, 0.0) for c in ativas), 2) for o in pen.ORIGINS}
    return {
        "accounts": contas,
        "total": total,
        "by_origin": por_origem,
        "monthly": mensal,
        "tax_year": pen.tax_year(ativas_prep, today.year),
        "quotes_refreshed_at": await last_refresh(db),
        "warnings": avisos,
    }


async def history(
    db: Database, today: Optional[date] = None, account_id: Optional[int] = None
) -> Dict[str, Any]:
    today = today or date.today()
    preparadas = await prepared_accounts(db, today, account_id=account_id)
    return {
        "points": pen.history(preparadas, today),
        "contributions": pen.monthly_contributions(preparadas),
    }


async def overlay(db: Database, dates: Sequence[date]) -> Dict[str, Any]:
    """O que o Rendimento precisa para somar a previdência: o valor em cada data e os
    fluxos (aportes, inclusive os da empresa, e a primeira âncora de cada pote)."""
    hoje = max(dates) if dates else date.today()
    preparadas = await prepared_accounts(db, max(hoje, date.today()))
    return {
        "values": {d.isoformat(): pen.value_at(preparadas, d) for d in dates},
        "flows": pen.flows(preparadas),
        "any": bool(preparadas),
    }


async def current_value(db: Database, today: Optional[date] = None) -> float:
    preparadas = await prepared_accounts(db, today or date.today())
    return pen.value_at(preparadas, today or date.today())
