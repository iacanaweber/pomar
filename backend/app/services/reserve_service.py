"""Orquestração do piso da reserva: junta preferências, IPCA e reserva líquida.

`services/reserve.py` é aritmética pura e não fala com ninguém. Este módulo é a camada
fina que busca o fator do IPCA e devolve o status pronto — mesma divisão que existe entre
`services/analytics.py` e `services/portfolio_service.py`.

Existe para que a aba Reserva e o Plantar mostrem o MESMO piso corrigido. Duplicar a
resolução nas duas rotas garantiria que um dia elas divergissem, e um piso que muda de
valor conforme a tela é pior que nenhum piso.

**Último IPCA conhecido.** Quando o Banco Central não responde, o piso usava o valor
nominal: menor que o devido, e num piso de emergência esse é o lado ARRISCADO de errar
(avaliação 2.9). Agora toda leitura bem-sucedida do IPCA fica salva mês a mês na tabela
`last_known`, e na falha o fator sai da série salva, com a tela dizendo até que mês ela
vai. O cliente SGS continua sem banco, como os outros clientes: guardar e recuperar é
decisão deste módulo.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any, Dict, List, Optional

from app.clients.sgs_bcb import IPCA_SERIES, SgsClient, ipca_factor_from, monthly_from
from app.repositories import last_known_repo
from app.repositories.db import Database
from app.services import reserve as reserve_svc

log = logging.getLogger("pomar.reserve")

IPCA_KEY = "sgs:433:monthly"


async def remember_ipca(db: Optional[Database], obs: Optional[List[dict]]) -> None:
    """Funde as variações mensais lidas na série salva. Só escreve quando algo mudou."""
    if db is None or not obs:
        return
    salvo = await last_known_repo.get(db, IPCA_KEY)
    atual = dict((salvo or {}).get("value") or {})
    fundido = {**atual, **monthly_from(obs)}
    if fundido != atual:
        await last_known_repo.put(db, IPCA_KEY, fundido, source=f"SGS {IPCA_SERIES}")


async def ipca_correction(
    sgs: Optional[SgsClient], db: Optional[Database], base: date
) -> Optional[Dict[str, Any]]:
    """`{'factor', 'through', 'stale'}` do IPCA desde `base`, ou `None` se indisponível.

    Com o SGS no ar, o dado é o vivo e é salvo. Fora do ar, o fator sai da série salva e
    `stale=True`. Sem nada salvo, ou com um mês faltando no meio dela, `None`: a tela diz
    que a correção está indisponível em vez de mostrar um fator menor sem aviso.
    """
    obs = None
    if sgs is not None:
        try:
            obs = await sgs.series_range(IPCA_SERIES, base)
        except Exception:  # noqa: BLE001
            obs = None
    if obs is not None:
        try:
            await remember_ipca(db, obs)
        except Exception as exc:  # noqa: BLE001
            # Salvar é seguro de vida, não requisito: falhar aqui não pode derrubar o piso.
            log.warning("não salvei o IPCA: %r", exc)
        res = ipca_factor_from(monthly_from(obs), base)
        return {**res, "stale": False} if res else None
    if db is None:
        return None
    salvo = await last_known_repo.get(db, IPCA_KEY)
    if not salvo or not isinstance(salvo.get("value"), dict):
        return None
    res = ipca_factor_from(salvo["value"], base)
    return {**res, "stale": True} if res else None


async def resolve_floor(
    prefs: Dict[str, Any],
    liquid_reserve: float,
    sgs: Optional[SgsClient] = None,
    floor_override: Optional[float] = None,
    db: Optional[Database] = None,
) -> Dict[str, Any]:
    """Status do piso já corrigido. Falha do SGS não levanta: usa o último IPCA salvo e,
    sem ele, cai no nominal. Os dois casos são sinalizados no status."""
    nominal = floor_override if floor_override is not None else reserve_svc.nominal_floor(prefs)
    custo, meses = prefs.get("reserve_monthly_cost"), prefs.get("reserve_months")
    # O status diz "meses de custo" só quando foi isso que gerou o valor: com override (o
    # Plantar deixa digitar um piso avulso) ou configuração incompleta, o piso é fixo.
    em_meses = (
        floor_override is None and prefs.get("reserve_floor_mode") == "months"
        and bool(custo) and bool(meses) and custo > 0 and meses > 0
    )
    index = str(prefs.get("reserve_floor_index") or "none")
    base = prefs.get("reserve_floor_date")

    correcao = None
    if nominal > 0 and index == "ipca" and base:
        try:
            correcao = await ipca_correction(sgs, db, date.fromisoformat(str(base)[:10]))
        except Exception:  # noqa: BLE001
            correcao = None  # o campo `index_available` do status já conta essa história

    return reserve_svc.floor_status(
        nominal, liquid_reserve, index,
        correcao["factor"] if correcao else None, base,
        index_through=correcao["through"] if correcao else None,
        index_stale=bool(correcao and correcao["stale"]),
        floor_mode="months" if em_meses else "fixed",
        monthly_cost=float(custo) if em_meses else None,
        months=float(meses) if em_meses else None,
    )
