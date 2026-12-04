"""Importação de extrato de previdência: conferências, idempotência, dry_run e migração.

Extratos SINTÉTICOS nos dois formatos que existem hoje: o rico (cota e cotas em cada
linha, como o PDF do Santander) e o pobre (só valor e saldo do dia, como o HTML do Itaú).
"""
from __future__ import annotations

import copy
from datetime import date

import pytest

from app.models.pension import PensionImport
from app.repositories import db as db_module
from app.repositories import pension_repo as repo
from app.repositories import preferences_repo
from app.repositories.db import Database
from app.services.pension_import import validate

HOJE = date(2026, 1, 10)


@pytest.fixture
async def db(tmp_path):
    d = Database(str(tmp_path / "p.db"))
    await d.ensure_ready()
    yield d
    await d.close()


def extrato_rico():
    """Abertura 1.000 cotas, três aportes de 200 por origem com a cota subindo 1% ao mês."""
    cotas = [(f"2025-{m:02d}-21", round(2.0 * 1.01 ** k, 6)) for k, m in enumerate((10, 11, 12), 1)]
    movs = []
    for o in ("employee", "employer"):
        for d, q in cotas:
            movs.append({"origin": o, "kind": "contribution", "date": d.replace("-21", "-20"),
                         "quota_date": d, "amount": 200.0, "quota": q,
                         "quotas": round(200.0 / q, 8), "description": "Contribuição"})
    soma = 1000.0 + sum(round(200.0 / q, 8) for _, q in cotas)
    q_fim = 2.07
    fecho = round(soma * q_fim, 2)
    bals = []
    for o in ("employee", "employer"):
        bals += [
            {"origin": o, "date": "2025-09-30", "amount": 2000.0, "quota": 2.0,
             "quotas": 1000.0, "role": "opening"},
            {"origin": o, "date": "2025-12-31", "amount": fecho, "quota": q_fim,
             "quotas": round(soma, 8), "role": "closing"},
        ]
    return {
        "format": "pomar-pension/1", "source": "santander_pdf",
        "account": {"key": "banco-x-123", "name": "Banco X · Empresa", "plan_type": "PGBL",
                    "tax_regime": "progressivo", "retirement_date": "2050-01-01",
                    "income_factor": 0.0033},
        "statement": {"period_start": "2025-10-01", "period_end": "2025-12-31"},
        "funds": [{"key": "fundo-x", "name": "FUNDO X RF", "cnpj": "11.222.333/0001-44",
                   "returns": {"as_of": "2025-12-31", "12m": 0.12},
                   "balances": bals, "movements": movs}],
        "check": {"contributions_by_origin": {"employee": 600.0, "employer": 600.0},
                  "returns_by_origin": {"employee": round(fecho - 2600.0, 2),
                                        "employer": round(fecho - 2600.0, 2)}},
    }


def extrato_pobre():
    movs = [{"origin": "unknown", "kind": "contribution", "date": f"2025-{m:02d}-19",
             "amount": 40.0} for m in range(1, 13)]
    movs.append({"origin": "unknown", "kind": "contribution", "date": "2024-12-31",
                 "period_start": "2024-01-01", "aggregate": True, "amount": 200.0})
    return {
        "format": "pomar-pension/1", "source": "itau_html",
        "account": {"key": "banco-y", "name": "Banco Y · Outra"},
        "statement": {"period_start": "2024-01-01", "period_end": "2026-01-05"},
        "funds": [{"key": "0001", "name": "FUNDO Y CP RF", "returns": {"12m": 0.13},
                   "balances": [
                       {"origin": "employee", "date": "2026-01-05", "amount": 700.0,
                        "quota": 21.2},
                       {"origin": "employer", "date": "2026-01-05", "amount": 700.0,
                        "quota": 21.2}],
                   "movements": movs}],
        "check": {"fund_totals": [{"fund": "0001", "period_start": "2025-01-01",
                                   "period_end": "2025-12-31", "amount": 480.0}],
                  "balance_total": {"date": "2026-01-05", "amount": 1400.0}},
    }


def _erros(doc):
    return validate(PensionImport.model_validate(doc), HOJE)


# --- conferências -------------------------------------------------------------------


def test_extratos_validos_passam():
    assert _erros(extrato_rico()) == ([], [])
    assert _erros(extrato_pobre()) == ([], [])


def test_abertura_que_nao_bate_com_as_cotas_e_so_aviso():
    """É o que o extrato real faz: o fechamento bate no centavo, a abertura não."""
    doc = extrato_rico()
    doc["funds"][0]["balances"][0]["amount"] = 1998.90
    doc["check"]["returns_by_origin"]["employee"] += 1.10
    erros, avisos = _erros(doc)
    assert erros == []
    assert any("2025-09-30" in a for a in avisos)


def test_cotas_digitadas_errado_sao_pegas():
    doc = extrato_rico()
    doc["funds"][0]["movements"][1]["quotas"] += 0.01
    erros, _ = _erros(doc)
    assert any("valor ÷ cota" in e for e in erros)
    assert any("abertura + movimentos" in e for e in erros)


def test_fechamento_errado_e_pego_pelo_saldo_e_pelo_rendimento():
    doc = extrato_rico()
    doc["funds"][0]["balances"][1]["amount"] += 10
    erros, _ = _erros(doc)
    assert any("cotas × cota" in e for e in erros)
    assert any("rendimento de employee" in e for e in erros)


def test_total_impresso_confere_a_soma_das_linhas():
    doc = extrato_pobre()
    doc["funds"][0]["movements"][3]["amount"] = 39.0
    erros, _ = _erros(doc)
    assert any("contribuições de 2025-01-01 a 2025-12-31" in e for e in erros)


def test_sinal_e_datas():
    doc = extrato_rico()
    doc["funds"][0]["movements"][0]["amount"] = -200.0
    doc["funds"][0]["movements"][0]["quotas"] *= -1
    doc["statement"]["period_end"] = "2027-01-01"
    erros, _ = _erros(doc)
    assert any("entrada tem de ser positiva" in e for e in erros)
    assert any("futuro" in e for e in erros)


def test_cnpj_sem_14_digitos_e_recusado():
    doc = extrato_rico()
    doc["funds"][0]["cnpj"] = "123"
    erros, _ = _erros(doc)
    assert any("14 dígitos" in e for e in erros)


# --- gravação -----------------------------------------------------------------------


async def test_importacao_idempotente(db):
    p = PensionImport.model_validate(extrato_rico())
    r1 = await repo.import_statement(db, p, HOJE)
    assert r1.ok and r1.account_created
    assert (r1.movements.new, r1.balances.new) == (6, 4)
    r2 = await repo.import_statement(db, p, HOJE)
    assert not r2.account_created and r2.statement_id == r1.statement_id
    assert (r2.movements.new, r2.movements.duplicate) == (0, 6)
    assert (r2.balances.new, r2.balances.duplicate) == (0, 4)


async def test_dry_run_conta_e_nao_grava(db):
    p = PensionImport.model_validate(extrato_rico())
    r = await repo.import_statement(db, p, HOJE, dry_run=True)
    assert r.ok and r.dry_run and r.movements.new == 6
    assert await repo.list_accounts(db) == []


async def test_extrato_com_erro_nao_grava_nada(db):
    doc = extrato_rico()
    doc["funds"][0]["movements"][0]["quotas"] += 1
    r = await repo.import_statement(db, PensionImport.model_validate(doc), HOJE)
    assert not r.ok and r.errors
    assert await repo.list_accounts(db) == []


async def test_extrato_novo_nao_sobrescreve_o_que_o_usuario_editou(db):
    p = PensionImport.model_validate(extrato_rico())
    r = await repo.import_statement(db, p, HOJE)
    await repo.update_account(db, r.account_id, {"name": "Meu nome", "retirement_date": "2049-05-01"})
    await repo.import_statement(db, p, HOJE)
    conta = await repo.get_account(db, r.account_id)
    assert conta["name"] == "Meu nome" and conta["retirement_date"] == "2049-05-01"


async def test_detalhe_mensal_substitui_o_total_do_periodo(db):
    pobre = extrato_pobre()
    r = await repo.import_statement(db, PensionImport.model_validate(pobre), HOJE)
    assert r.ok
    detalhe = copy.deepcopy(pobre)
    detalhe["statement"] = {"period_start": "2024-01-01", "period_end": "2024-12-31"}
    detalhe["funds"][0]["balances"] = []
    detalhe["funds"][0]["movements"] = [
        {"origin": "unknown", "kind": "contribution", "date": f"2024-{m:02d}-19",
         "amount": 16.0} for m in range(1, 13)
    ]
    detalhe["check"] = None
    r2 = await repo.import_statement(db, PensionImport.model_validate(detalhe), HOJE)
    assert r2.ok and r2.replaced_aggregates == 1
    linhas = await db.fetchall("SELECT * FROM pension_movements WHERE aggregate = 1")
    assert linhas == []


async def test_apagar_o_extrato_leva_o_que_ele_trouxe(db):
    r = await repo.import_statement(db, PensionImport.model_validate(extrato_rico()), HOJE)
    assert await repo.delete_statement(db, r.statement_id)
    assert await db.fetchall("SELECT * FROM pension_movements") == []
    assert await db.fetchall("SELECT * FROM pension_balances") == []


async def test_saldo_manual_corrige_o_do_mesmo_dia(db):
    r = await repo.import_statement(db, PensionImport.model_validate(extrato_pobre()), HOJE)
    fundo = (await db.fetchall("SELECT id FROM pension_funds"))[0]["id"]
    await repo.add_balance(db, fundo, "employee", "2026-01-05", 900.0, 21.2)
    linhas = await db.fetchall(
        "SELECT amount FROM pension_balances WHERE origin = 'employee' AND date = '2026-01-05'"
    )
    assert [x["amount"] for x in linhas] == [900.0]
    assert r.ok


# --- migração -----------------------------------------------------------------------


async def test_banco_v14_ganha_as_tabelas_e_nada_muda(monkeypatch, tmp_path):
    path = str(tmp_path / "v14.db")
    monkeypatch.setattr(db_module, "_MIGRATIONS", [m for m in db_module._MIGRATIONS if m[0] <= 14])
    d = Database(path)
    await d.ensure_ready()
    await d.execute(
        "INSERT INTO preferences (id, min_ticket, legacy_in_total) VALUES (1, 321.0, 0)"
    )
    await d.close()
    monkeypatch.undo()

    d = Database(path)
    await d.ensure_ready()
    v = await d.fetchone("SELECT MAX(version) AS v FROM schema_migrations")
    assert v["v"] == max(x for x, _ in db_module._MIGRATIONS)
    from app.config import Settings

    prefs = await preferences_repo.get(d, Settings())
    assert prefs["min_ticket"] == 321.0 and prefs["legacy_in_total"] is False
    assert prefs["pension_in_portfolio"] is False  # nada muda na Carteira até ligar
    assert await d.fetchall("SELECT * FROM pension_accounts") == []
    await d.close()
