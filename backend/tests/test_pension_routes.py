"""Rotas da previdência e a previdência dentro do Rendimento da Carteira."""
from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.deps import get_db
from app.main import create_app
from tests.test_pension_import import extrato_pobre, extrato_rico
from tests.test_routes_integration import _semear_serie


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("APP_PASSWORD", "pw")
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    get_settings.cache_clear()
    get_db.cache_clear()

    async def sem_serie(self, code, start, end=None):
        return []

    monkeypatch.setattr("app.clients.sgs_bcb.SgsClient.series_range", sem_serie)
    # nada de rede: a cota da CVM é semeada à mão quando o teste precisa
    monkeypatch.setattr("app.services.pension_service.schedule_refresh", lambda *a, **k: None)
    c = TestClient(create_app(), base_url="http://testserver")
    c.post("/api/login", json={"password": "pw"})
    yield c
    get_settings.cache_clear()
    get_db.cache_clear()


def test_importa_resume_e_historico(client):
    r = client.post("/api/pension/import?dry_run=true", json=extrato_rico()).json()
    assert r["ok"] and r["dry_run"] and r["movements"]["new"] == 6
    assert client.get("/api/pension/summary").json()["accounts"] == []

    r = client.post("/api/pension/import", json=extrato_rico()).json()
    assert r["ok"] and not r["dry_run"]
    s = client.get("/api/pension/summary").json()
    conta = s["accounts"][0]
    assert conta["name"] == "Banco X · Empresa"
    # o extrato é de 2025: até hoje, os meses seguintes entram como aporte PREVISTO
    previstos = conta["projected_contributions"]
    assert conta["contributed"]["employee"] + conta["contributed"]["employer"] == pytest.approx(
        1200.0 + previstos
    )
    assert previstos == 0 or conta["estimated"]
    assert conta["opening"]["employee"] == 2000.0
    assert conta["funds"][0]["cnpj"] == "11222333000144"
    assert s["total"] == pytest.approx(conta["value"])
    # o fundo e a conta aparecem lado a lado: têm de bater no centavo
    assert sum(f["value"] for f in conta["funds"]) == conta["value"]
    assert conta["funds"][0]["by_origin"] == conta["by_origin"]

    h = client.get(f"/api/pension/history?account_id={conta['id']}").json()
    assert h["points"][0]["date"] == "2025-09-30"
    reais = [m["month"] for m in h["contributions"] if not m["projected"]]
    assert reais == ["2025-10", "2025-11", "2025-12"]


def test_extrato_que_nao_confere_volta_com_erros_e_nao_grava(client):
    doc = extrato_rico()
    doc["funds"][0]["movements"][0]["quotas"] += 1
    r = client.post("/api/pension/import", json=doc).json()
    assert not r["ok"] and r["errors"]
    assert client.get("/api/pension/summary").json()["accounts"] == []


def test_origem_inferida_e_aporte_mensal(client):
    client.post("/api/pension/import", json=extrato_pobre())
    conta = client.get("/api/pension/summary").json()["accounts"][0]
    assert conta["inferred_origin"]
    assert conta["monthly"]["employee"] + conta["monthly"]["employer"] == pytest.approx(40.0)


def test_crescimento_escolhido_na_conta(client):
    client.post("/api/pension/import", json=extrato_rico())
    conta = client.get("/api/pension/summary").json()["accounts"][0]
    assert conta["growth"]["mode"] == "auto"
    sem_valor = client.patch(f"/api/pension/accounts/{conta['id']}", json={"growth_mode": "custom"})
    assert sem_valor.status_code == 422
    ok = client.patch(f"/api/pension/accounts/{conta['id']}",
                      json={"growth_mode": "custom", "growth_custom": 0.01})
    assert ok.status_code == 204
    g = client.get("/api/pension/summary").json()["accounts"][0]["growth"]
    assert g["mode"] == "custom" and g["used"] == 0.01


def test_escada_grava_aparece_no_resumo_e_sai_com_null(client):
    client.post("/api/pension/import", json=extrato_rico())
    conta = client.get("/api/pension/summary").json()["accounts"][0]
    assert conta["ladder"] is None
    url = f"/api/pension/accounts/{conta['id']}"
    ruim = client.patch(url, json={"ladder": {"rate": 5, "since": "2025-11", "cap": 4}})
    assert ruim.status_code == 422  # teto abaixo do percentual de hoje
    ok = client.patch(url, json={"ladder": {"rate": 3, "since": "2025-11", "step": 1, "cap": 8}})
    assert ok.status_code == 204
    lad = client.get("/api/pension/summary").json()["accounts"][0]["ladder"]
    assert (lad["rate"], lad["since"], lad["step"], lad["cap"]) == (3, "2025-11", 1, 8)
    assert lad["steps"][-1]["rate"] == 8
    # mexer em outro campo não leva a escada junto
    client.patch(url, json={"name": "Outro nome"})
    assert client.get("/api/pension/summary").json()["accounts"][0]["ladder"] is not None
    assert client.patch(url, json={"ladder": None}).status_code == 204
    assert client.get("/api/pension/summary").json()["accounts"][0]["ladder"] is None


def test_lancamento_manual_e_listagem(client):
    client.post("/api/pension/import", json=extrato_pobre())
    conta = client.get("/api/pension/summary").json()["accounts"][0]
    fundo = conta["funds"][0]["id"]
    r = client.post(f"/api/pension/funds/{fundo}/movements",
                    json={"origin": "employee", "date": "2026-01-06", "amount": 50.0})
    assert r.status_code == 201
    futuro = client.post(f"/api/pension/funds/{fundo}/balances",
                         json={"origin": "employee", "date": "2099-01-01", "amount": 1.0})
    assert futuro.status_code == 422
    linhas = client.get(f"/api/pension/accounts/{conta['id']}/entries").json()
    manual = [x for x in linhas if x["manual"]]
    assert len(manual) == 1 and manual[0]["amount"] == 50.0
    assert client.delete(f"/api/pension/entries/movement/{manual[0]['id']}").status_code == 204


def test_cnpj_invalido_no_fundo_e_422(client):
    client.post("/api/pension/import", json=extrato_pobre())
    fundo = client.get("/api/pension/summary").json()["accounts"][0]["funds"][0]["id"]
    assert client.patch(f"/api/pension/funds/{fundo}", json={"cnpj": "12"}).status_code == 422


def test_preferencia_da_carteira_nasce_desligada(client):
    assert client.get("/api/preferences").json()["pension_in_portfolio"] is False
    client.put("/api/preferences", json={"pension_in_portfolio": True})
    assert client.get("/api/preferences").json()["pension_in_portfolio"] is True


# --- Rendimento ---------------------------------------------------------------------


def _semanas(client, monkeypatch):
    _semear_serie(client, monkeypatch, [
        ("2026-05-10", 10_000.0, []),
        ("2026-05-17", 10_000.0, []),
        ("2026-05-24", 10_000.0, []),
    ])


def _previdencia_parada(client):
    """Previdência de cota constante: o valor só muda por aporte — o da empresa."""
    doc = {
        "format": "pomar-pension/1", "source": "manual",
        "account": {"key": "parada", "name": "Parada"},
        "statement": {"period_start": "2026-05-01", "period_end": "2026-05-24"},
        "funds": [{
            "key": "f", "name": "F", "cnpj": "11222333000144",
            "balances": [{"origin": "employee", "date": "2026-05-01", "amount": 1000.0,
                          "quota": 1.0, "quotas": 1000.0, "role": "opening"}],
            "movements": [{"origin": "employer", "kind": "contribution", "date": "2026-05-12",
                           "amount": 100.0, "quota": 1.0, "quotas": 100.0}],
        }],
    }
    assert client.post("/api/pension/import", json=doc).json()["ok"]

    async def cotas():
        from app.repositories import pension_repo

        await pension_repo.save_quotes(
            get_db(), [("11222333000144", f"2026-05-{d:02d}", 1.0) for d in range(1, 32)]
        )

    asyncio.run(cotas())


def test_sem_previdencia_o_rendimento_nao_muda(client, monkeypatch):
    _semanas(client, monkeypatch)
    _semear_serie(client, monkeypatch, [("2026-05-31", 10_300.0, [])])
    a = client.get("/api/performance").json()
    b = client.get("/api/performance?include_pension=true").json()
    assert not b["pension_included"]
    assert [p["twr_cumulative"] for p in a["points"]] == [p["twr_cumulative"] for p in b["points"]]
    assert a["xirr_period"] == b["xirr_period"]


def test_aporte_da_empresa_entra_como_aporte_e_nao_como_retorno(client, monkeypatch):
    _semanas(client, monkeypatch)
    _previdencia_parada(client)
    d = client.get("/api/performance?include_pension=true").json()
    assert d["pension_included"]
    assert [p["pension_value"] for p in d["points"]] == [1000.0, 1100.0, 1100.0]
    assert d["current_value"] == 11_100.0
    assert d["twr"] == pytest.approx(0.0, abs=1e-9)
    assert d["invested"] == 100.0
    assert d["market_gain"] == pytest.approx(0.0, abs=1e-9)


def test_previdencia_que_comeca_depois_da_serie_entra_como_aporte(client, monkeypatch):
    _semanas(client, monkeypatch)
    doc = {
        "format": "pomar-pension/1", "source": "manual",
        "account": {"key": "tardia", "name": "Tardia"},
        "statement": {"period_end": "2026-05-24"},
        "funds": [{"key": "f", "name": "F",
                   "balances": [{"origin": "employee", "date": "2026-05-14", "amount": 500.0,
                                 "quota": 1.0}]}],
    }
    assert client.post("/api/pension/import", json=doc).json()["ok"]
    d = client.get("/api/performance?include_pension=true").json()
    assert d["points"][0]["pension_value"] == 0.0
    assert d["invested"] == 500.0
    # o saldo que "aparece" não é retorno; a cota parada também não rende
    assert d["twr"] == pytest.approx(0.0, abs=1e-4)
