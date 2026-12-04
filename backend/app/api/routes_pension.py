"""Rotas da previdência: resumo, histórico, importação de extrato e ajustes manuais."""
from __future__ import annotations

from datetime import date
from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException, Query

from app.deps import get_cvm, get_db, get_sgs
from app.models.pension import (
    PensionAccountPatch,
    PensionEntryOut,
    PensionFundPatch,
    PensionImportReport,
    PensionManualBalance,
    PensionManualMovement,
    PensionHistory,
    PensionImport,
    PensionSummary,
)
from app.repositories import pension_repo as repo
from app.services import pension_service as svc

router = APIRouter()


def _hoje() -> date:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    return datetime.now(ZoneInfo("America/Sao_Paulo")).date()


@router.get("/pension/summary", response_model=PensionSummary)
async def pension_summary() -> PensionSummary:
    db = get_db()
    # A cota do dia vem da CVM em segundo plano: a tela responde com o que já tem e a
    # próxima leitura sai atualizada.
    svc.schedule_refresh(db, get_cvm())
    return PensionSummary(**await svc.summary(db, get_sgs(), _hoje()))


@router.get("/pension/history", response_model=PensionHistory)
async def pension_history(account_id: Optional[int] = None) -> PensionHistory:
    return PensionHistory(**await svc.history(get_db(), _hoje(), account_id))


@router.post("/pension/import", response_model=PensionImportReport)
async def pension_import(
    body: PensionImport, dry_run: bool = Query(False)
) -> PensionImportReport:
    """Importa um extrato no formato `pomar-pension/1` (ver previdencia/README.md).

    Idempotente: reimportar o mesmo extrato não duplica nada. Com `dry_run=true` valida
    e conta o que entraria, sem gravar. Extrato que não confere volta com `ok=false` e a
    lista de erros, e nada é gravado.
    """
    db = get_db()
    report = await repo.import_statement(db, body, _hoje(), dry_run=dry_run)
    if report.ok and not dry_run:
        svc.schedule_refresh(db, get_cvm(), force=True)
    return report


@router.patch("/pension/accounts/{account_id}", status_code=204)
async def patch_account(account_id: int, body: PensionAccountPatch) -> None:
    db = get_db()
    if await repo.get_account(db, account_id) is None:
        raise HTTPException(404, "Conta não encontrada.")
    try:
        await repo.update_account(db, account_id, body.model_dump(exclude_unset=True))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.patch("/pension/funds/{fund_id}", status_code=204)
async def patch_fund(fund_id: int, body: PensionFundPatch) -> None:
    db = get_db()
    if await repo.get_fund(db, fund_id) is None:
        raise HTTPException(404, "Fundo não encontrado.")
    try:
        await repo.update_fund(db, fund_id, body.model_dump(exclude_unset=True))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if body.cnpj:
        svc.schedule_refresh(db, get_cvm(), force=True)


def _no_futuro(d: str) -> None:
    if d > _hoje().isoformat():
        raise HTTPException(422, f"Data no futuro ({d}) — lançamentos registram o passado.")


@router.post("/pension/funds/{fund_id}/balances", status_code=201)
async def add_balance(fund_id: int, body: PensionManualBalance) -> dict:
    db = get_db()
    if await repo.get_fund(db, fund_id) is None:
        raise HTTPException(404, "Fundo não encontrado.")
    _no_futuro(body.date)
    new_id = await repo.add_balance(db, fund_id, body.origin, body.date, body.amount, body.quota)
    return {"id": new_id}


@router.post("/pension/funds/{fund_id}/movements", status_code=201)
async def add_movement(fund_id: int, body: PensionManualMovement) -> dict:
    db = get_db()
    if await repo.get_fund(db, fund_id) is None:
        raise HTTPException(404, "Fundo não encontrado.")
    _no_futuro(body.date)
    try:
        new_id = await repo.add_movement(
            db, fund_id, body.origin, body.kind, body.date, body.amount
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"id": new_id}


@router.get("/pension/accounts/{account_id}/entries", response_model=List[PensionEntryOut])
async def list_entries(account_id: int) -> List[PensionEntryOut]:
    db = get_db()
    if await repo.get_account(db, account_id) is None:
        raise HTTPException(404, "Conta não encontrada.")
    return [PensionEntryOut(**e) for e in await repo.list_entries(db, account_id)]


@router.delete("/pension/entries/{kind}/{entry_id}", status_code=204)
async def delete_entry(kind: Literal["balance", "movement"], entry_id: int) -> None:
    if not await repo.delete_entry(get_db(), kind, entry_id):
        raise HTTPException(404, "Lançamento não encontrado.")


@router.delete("/pension/statements/{statement_id}", status_code=204)
async def delete_statement(statement_id: int) -> None:
    if not await repo.delete_statement(get_db(), statement_id):
        raise HTTPException(404, "Extrato não encontrado.")


@router.post("/pension/quotes/refresh")
async def refresh_quotes() -> dict:
    """Busca agora as cotas que faltam na CVM (normalmente isso acontece sozinho)."""
    return await svc.refresh_quotes(get_db(), get_cvm(), _hoje())
