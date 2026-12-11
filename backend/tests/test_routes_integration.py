"""Integração HTTP: preferências e watchlist atrás da autenticação, com DB temporário."""
from __future__ import annotations

from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.deps import get_db
from app.main import create_app


@pytest.fixture
def authed_client(monkeypatch, tmp_path):
    monkeypatch.setenv("APP_PASSWORD", "pw")
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    get_settings.cache_clear()
    get_db.cache_clear()
    client = TestClient(create_app(), base_url="http://testserver")
    client.post("/api/login", json={"password": "pw"})
    yield client
    get_settings.cache_clear()
    get_db.cache_clear()


def test_preferences_requires_auth(monkeypatch, tmp_path):
    monkeypatch.setenv("APP_PASSWORD", "pw")
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    get_settings.cache_clear()
    get_db.cache_clear()
    c = TestClient(create_app(), base_url="https://testserver")
    assert c.get("/api/preferences").status_code == 401  # sem login
    get_settings.cache_clear()
    get_db.cache_clear()


def test_preferences_get_put_roundtrip(authed_client):
    c = authed_client
    p = c.get("/api/preferences").json()
    assert p["min_ticket"] == 100.0
    r = c.put("/api/preferences", json={"min_ticket": 250.0, "lot_mode": "integral"})
    assert r.status_code == 200
    p2 = c.get("/api/preferences").json()
    assert p2["min_ticket"] == 250.0 and p2["lot_mode"] == "integral"


def test_class_targets_must_sum_to_100(authed_client):
    c = authed_client
    bad = c.put("/api/preferences", json={"class_targets": {"FII": {"A11": 0.5, "B11": 0.3}}})
    assert bad.status_code == 422
    ok = c.put("/api/preferences", json={"class_targets": {"FII": {"A11": 0.7, "B11": 0.3}}})
    assert ok.status_code == 200
    assert c.get("/api/preferences").json()["class_targets"] == {"FII": {"A11": 0.7, "B11": 0.3}}


def test_watchlist_seeded_on_first_get(authed_client):
    items = authed_client.get("/api/watchlist").json()["items"]
    assert len(items) > 0
    tickers = {i["ticker"] for i in items}
    assert "BBAS3" in tickers  # da watchlist curada (seed)


@pytest.fixture
def _stub_cdi(monkeypatch):
    async def fake_cdi(self):
        return 0.1415
    monkeypatch.setattr("app.clients.sgs_bcb.SgsClient.cdi_annual", fake_cdi)


def test_fixed_income_account_and_yield(authed_client, _stub_cdi, monkeypatch):
    # "hoje" no dia do último saldo: com a data real, a conta estaria velha demais para projetar
    monkeypatch.setattr("app.repositories.fixed_income_repo._hoje_br", lambda: date(2025, 2, 3))
    c = authed_client
    acc = c.post(
        "/api/fixed-income/accounts",
        json={"name": "CDB X", "kind": "cdb", "liquidity": "immediate"},
    ).json()
    assert acc["current_balance"] == 0.0 and acc["last_yield_annual"] is None
    aid = acc["id"]
    # saldo inicial e atualização posterior -> rendimento calculado
    c.post(f"/api/fixed-income/accounts/{aid}/entries",
           json={"kind": "balance", "amount": 10_000.0, "entry_date": "2025-01-02"})
    upd = c.post(f"/api/fixed-income/accounts/{aid}/entries",
                 json={"kind": "balance", "amount": 10_135.0, "entry_date": "2025-02-03"}).json()
    assert upd["current_balance"] == 10_135.0
    assert abs(upd["last_yield_gain"] - 135.0) < 1e-6
    assert upd["last_yield_annual"] is not None
    assert upd["month_yield_gain"] == 135.0 and upd["month_yield_estimated"] is False
    assert upd["last_balance_stale"] is False
    assert upd["year_yield_gain"] is None  # um mês de histórico não responde pelo ano
    assert upd["pct_of_cdi"] is not None  # CDI veio do stub
    summary = c.get("/api/fixed-income/summary").json()
    assert summary["total_balance"] == 10_135.0
    assert summary["cdi_annual"] == 0.1415


def test_fixed_income_list_and_delete_entry(authed_client, _stub_cdi):
    c = authed_client
    aid = c.post(
        "/api/fixed-income/accounts", json={"name": "Conta X", "liquidity": "immediate"}
    ).json()["id"]
    c.post(f"/api/fixed-income/accounts/{aid}/entries",
           json={"kind": "deposit", "amount": 10_000.0, "entry_date": "2026-06-01"})
    c.post(f"/api/fixed-income/accounts/{aid}/entries",
           json={"kind": "balance", "amount": 10_120.0, "entry_date": "2026-06-25"})
    items = c.get(f"/api/fixed-income/accounts/{aid}/entries").json()["items"]
    assert len(items) == 2
    # remove o aporte (errado) e confirma que sumiu
    eid = next(i["id"] for i in items if i["kind"] == "deposit")
    assert c.delete(f"/api/fixed-income/accounts/{aid}/entries/{eid}").status_code == 200
    left = c.get(f"/api/fixed-income/accounts/{aid}/entries").json()["items"]
    assert len(left) == 1 and left[0]["kind"] == "balance"


def _stub_plan_market(monkeypatch, assets=None, portfolio=None, ipca_factor=None):
    """Isola o plano da rede: carteira e dados de mercado vêm de stubs."""
    from app.models.portfolio import Allocations, Portfolio

    pf = portfolio or Portfolio(
        total_value=0.0, as_of="2026-01-01T00:00:00Z", allocations=Allocations()
    )

    async def _portfolio(*a, **k):
        return pf

    async def _universe(*a, **k):
        return list(assets or [])

    monkeypatch.setattr("app.api.routes_plan.get_enriched_portfolio", _portfolio)
    monkeypatch.setattr("app.api.routes_plan.build_universe", _universe)
    monkeypatch.setattr("app.api.routes_plan.get_sgs", lambda: _StubSgs(ipca_factor))


def _asset(ticker, asset_class, price, dividends=None):
    from app.models.market import Asset, Fundamentals

    return Asset(
        ticker=ticker, asset_class=asset_class, price=price,
        fundamentals=Fundamentals(pvp=1.0, pl=8.0, dividend_yield=0.08),
        dividends_by_year=dividends or {"2022": 2.0, "2023": 2.0, "2024": 2.0},
    )


def test_plan_floor_deficit_comes_before_any_purchase(authed_client, _stub_cdi, monkeypatch):
    """O déficit do piso tem prioridade absoluta: o que sobra é que compra renda variável."""
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])

    r = c.post(
        "/api/plan",
        json={"aporte": 1000.0, "classes": ["STOCK"], "reserve_current": 29_700.0,
              "min_ticket": 10.0},
    ).json()
    assert r["reserve"] is not None
    assert r["reserve"]["target_amount"] == 30_000.0
    assert r["reserve"]["current_amount"] == 29_700.0
    assert r["reserve"]["gap"] == 300.0
    assert r["reserve"]["directed_now"] == 300.0
    assert r["reserve"]["benchmark_cdi_annual"] == 0.1415
    bought = next(x for x in r["ranking"] if x["ticker"] == "AAA3")
    assert bought["suggested"]["invested_exact"] == 700.0
    assert r["plan_id"] is not None  # o save é best-effort: erro de contrato seria silencioso


def test_plan_without_floor_has_no_reserve_card(authed_client, monkeypatch):
    """Default preserva o comportamento: sem piso configurado, nada é desviado."""
    c = authed_client
    c.put("/api/preferences", json={"class_targets": {"STOCK": {"AAA3": 1.0}}})
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    r = c.post("/api/plan", json={"aporte": 1000.0, "classes": ["STOCK"], "min_ticket": 10.0}).json()
    assert r["reserve"] is None
    assert next(x for x in r["ranking"] if x["ticker"] == "AAA3")["suggested"]["invested_exact"] == 1000.0


def test_plan_floor_only_counts_immediately_liquid_money(authed_client, _stub_cdi, monkeypatch):
    """A LCI travada soma no patrimônio, mas não cobre o piso: dizer que a reserva está
    cumprida enquanto o dinheiro está preso é a falha que a reserva existe para evitar."""
    c = authed_client
    lci = _conta(c, "LCI 2 anos", counts_in_portfolio=True, liquidity="locked").json()
    selic = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    _saldo(c, lci["id"], 25_000.0)
    _saldo(c, selic["id"], 5_000.0)

    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 10_000.0,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    r = c.post("/api/plan", json={"aporte": 1000.0, "classes": ["STOCK"], "min_ticket": 10.0}).json()
    # reserva líquida = 5.000 (só a Selic), então ainda faltam 5.000 para o piso
    assert r["reserve"]["current_amount"] == 5_000.0
    assert r["reserve"]["gap"] == 5_000.0
    assert r["reserve"]["directed_now"] == 1000.0  # o aporte inteiro vai para o piso
    assert not any(x["suggested"] for x in r["ranking"])


def test_plan_floor_falls_back_to_nominal_when_ipca_fails(authed_client, _stub_cdi, monkeypatch):
    """Falha do SGS nunca quebra a tela: vale o nominal, e o plano diz que a correção
    está indisponível."""
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
        "reserve_floor_date": "2026-01-01",
        "reserve_floor_index": "ipca",
    })

    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)], ipca_factor=None)
    r = c.post(
        "/api/plan",
        json={"aporte": 100.0, "classes": ["STOCK"], "reserve_current": 30_000.0, "min_ticket": 10.0},
    ).json()
    assert r["reserve"]["target_amount"] == 30_000.0  # o nominal
    assert r["reserve"]["floor_index"] == "ipca"
    assert r["reserve"]["floor_index_available"] is False
    assert any("IPCA" in w for w in r["warnings"])


def test_plan_floor_is_corrected_by_ipca(authed_client, _stub_cdi, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
        "reserve_floor_date": "2026-01-01",
        "reserve_floor_index": "ipca",
    })

    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)], ipca_factor=1.0325)
    r = c.post(
        "/api/plan",
        json={"aporte": 100.0, "classes": ["STOCK"], "reserve_current": 30_000.0, "min_ticket": 10.0},
    ).json()
    assert r["reserve"]["floor_nominal"] == 30_000.0
    assert r["reserve"]["target_amount"] == 30_975.0
    assert r["reserve"]["gap"] == 975.0
    assert r["reserve"]["directed_now"] == 100.0  # o aporte residual que a correção provoca


def test_piso_em_meses_exige_custo_e_meses(authed_client):
    r = authed_client.put("/api/preferences", json={"reserve_floor_mode": "months"})
    assert r.status_code == 422
    assert "custo mensal" in r.json()["detail"]


def test_piso_em_meses_e_o_mesmo_na_reserva_e_no_plantar(authed_client, _stub_cdi, monkeypatch):
    """Um piso que muda de valor conforme a tela é pior que nenhum piso."""
    c = authed_client
    assert c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
        "reserve_floor_date": "2026-01-01",
        "reserve_floor_index": "ipca",
        "reserve_floor_mode": "months",
        "reserve_monthly_cost": 4_000.0,
        "reserve_months": 6,
    }).status_code == 200
    stub = _StubSgs(1.0325)
    monkeypatch.setattr("app.api.routes_fixed_income.get_sgs", lambda: stub)
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)], ipca_factor=1.0325)

    plano = c.post("/api/plan", json={
        "aporte": 100.0, "classes": ["STOCK"], "reserve_current": 0.0, "min_ticket": 10.0,
    }).json()["reserve"]
    conta = c.post("/api/fixed-income/accounts", json={
        "name": "Caixinha", "counts_in_portfolio": True, "liquidity": "immediate",
    }).json()["id"]
    c.post(f"/api/fixed-income/accounts/{conta}/entries",
           json={"kind": "balance", "amount": 1_000.0, "entry_date": "2026-05-01"})
    reserva = c.get("/api/fixed-income/summary").json()["floor"]

    assert plano["floor_nominal"] == 24_000.0  # 6 × 4.000, e não os 30.000 do modo fixo
    assert reserva["floor_nominal"] == 24_000.0
    assert plano["target_amount"] == reserva["floor_corrected"] == 24_780.0
    assert reserva["floor_mode"] == "months"
    assert reserva["monthly_cost"] == 4_000.0 and reserva["months"] == 6.0


def test_reserve_target_retirement_seeds_renda_fixa_weight(authed_client):
    """O mecanismo aposentado vira PESO da classe, não piso: converter uma fração do
    patrimônio em um valor em R$ não teria significado."""
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "FII": 0.3, "ETF": 0.15, "BDR": 0.05},
        "reserve_target": 0.2,
    })
    p = c.get("/api/preferences").json()
    assert p["targets"]["RENDA_FIXA"] == 0.2
    assert p["targets"]["STOCK"] == 0.4  # 0.5 × (1 − 0.2)
    assert sum(p["targets"].values()) == pytest.approx(1.0)
    assert p["reserve_floor_amount"] == 0.0  # o piso nasce zerado e é pedido uma vez
    # idempotente: a segunda leitura não renormaliza de novo
    assert c.get("/api/preferences").json()["targets"]["STOCK"] == 0.4


def test_plan_skips_class_without_composition(authed_client, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={"class_targets": {"STOCK": {"AAA3": 1.0}}})
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])

    r = c.post(
        "/api/plan",
        json={"aporte": 500.0, "classes": ["STOCK", "FII"], "min_ticket": 10.0},
    ).json()
    assert r["classes_applied"] == ["STOCK"]
    assert r["classes_skipped"] == ["FII"]
    assert any("sem composição" in w for w in r["warnings"])
    assert {x["ticker"] for x in r["ranking"]} == {"AAA3"}


def test_plan_without_any_composition_is_422(authed_client, monkeypatch):
    _stub_plan_market(monkeypatch)
    r = authed_client.post("/api/plan", json={"aporte": 500.0})
    assert r.status_code == 422
    assert "carteira alvo" in r.json()["detail"].lower()


def test_plan_rejects_invalid_or_empty_classes(authed_client, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={"class_targets": {"STOCK": {"AAA3": 1.0}}})
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    assert c.post("/api/plan", json={"aporte": 100.0, "classes": ["XPTO"]}).status_code == 422
    assert c.post("/api/plan", json={"aporte": 100.0, "classes": []}).status_code == 422


def test_plan_ignores_retired_fields_from_old_clients(authed_client, monkeypatch):
    """Front antigo (ou aba aberta há dias) manda strategy/focus/max_assets: são ignorados,
    não quebram o aporte."""
    c = authed_client
    c.put("/api/preferences", json={"class_targets": {"STOCK": {"AAA3": 1.0}}})
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    r = c.post("/api/plan", json={
        "aporte": 100.0, "strategy": "barsi", "focus": "FII", "max_assets": 3,
        "max_weight_per_asset": 0.2, "weights": {"valuation": 1.0}, "min_ticket": 10.0,
    })
    assert r.status_code == 200


def test_plan_marks_discount_even_without_purchase(authed_client, monkeypatch):
    """Ativo no peso-alvo (compra 0) continua no ranking marcado como abaixo do teto —
    é o gatilho para o usuário antecipar por conta própria."""
    from app.models.portfolio import Allocations, Portfolio, Position

    c = authed_client
    c.put("/api/preferences", json={"class_targets": {"STOCK": {"AAA3": 0.5, "BBB3": 0.5}}})
    pf = Portfolio(
        total_value=2000.0, as_of="2026-01-01T00:00:00Z",
        positions=[
            Position(ticker="AAA3", asset_class="STOCK", value=1000.0, weight=0.5),
            Position(ticker="BBB3", asset_class="STOCK", value=1000.0, weight=0.5),
        ],
        allocations=Allocations(by_class={"STOCK": 1.0}),
    )
    # AAA3 a R$ 10 com dividendo médio 2,0 => teto 33,33 (bem abaixo do teto)
    _stub_plan_market(
        monkeypatch,
        [_asset("AAA3", "STOCK", 10.0), _asset("BBB3", "STOCK", 100.0)],
        portfolio=pf,
    )
    r = c.post(
        "/api/plan",
        json={"aporte": 100.0, "classes": ["STOCK"], "min_ticket": 10.0, "targets": {"STOCK": 1.0}},
    ).json()
    aaa = next(x for x in r["ranking"] if x["ticker"] == "AAA3")
    bbb = next(x for x in r["ranking"] if x["ticker"] == "BBB3")
    assert aaa["bazin_below_ceiling"] is True
    assert bbb["bazin_below_ceiling"] is False
    assert bbb["suggested"] is None
    assert any("No peso-alvo ou acima" in x for x in bbb["reasons"])
    # a barra da cesta chega pronta na UI
    assert aaa["basket_target_pct"] == 0.5 and aaa["basket_current_pct"] == 0.5


def test_plan_latest_reads_a_plan_saved_by_the_old_format(authed_client):
    """Planos gravados antes da v6 (com score, métricas, pesos e foco) precisam continuar
    abrindo — o usuário não pode perder o último plano numa atualização."""
    import asyncio

    from app.deps import get_db
    from app.repositories import plans_repo

    old = {
        "aporte": 1000.0, "currency": "BRL", "as_of": "2026-05-01T00:00:00Z",
        "weights": {"valuation": 0.3, "dividend": 0.35, "rebalance": 0.2, "sector": 0.15},
        "focus": "BALANCE", "targets_by_class": {"STOCK": 1.0}, "current_by_class": {},
        "ranking": [{
            "ticker": "BBAS3", "name": "Banco do Brasil", "asset_class": "STOCK",
            "rank": 1, "composite_score": 0.82, "composite_base": 0.9, "quality_factor": 0.91,
            "data_completeness": "7/8", "risk_level": "verde", "red_flags": [],
            "metrics": [{"key": "pvp", "label": "P/VP", "raw_value": 0.8, "weight": 0.1,
                         "source": "Fundamentus", "available": True}],
            "bazin_ceiling_price": 33.33, "bazin_below_ceiling": True, "bazin_margin": 0.4,
            "suggested": {"target_amount": 500.0, "price": 25.0, "shares": 20,
                          "invested_exact": 500.0, "lot_size": 1},
        }],
        "unallocated": 500.0, "warnings": [],
    }
    asyncio.run(plans_repo.save(get_db(), {"aporte": 1000.0}, old))
    r = authed_client.get("/api/plan/latest")
    assert r.status_code == 200
    body = r.json()
    item = body["ranking"][0]
    assert item["ticker"] == "BBAS3"
    assert item["bazin_ceiling_price"] == 33.33  # o selo de teto sobrevive
    assert item["suggested"]["shares"] == 20
    assert item["basket_target_pct"] is None  # campo novo, ausente no plano antigo


class _StubSgs:
    def __init__(self, ipca_factor=None):
        self._ipca = ipca_factor

    async def cdi_annual(self):
        return 0.1415

    async def ipca_factor_since(self, start):
        """None simula o SGS fora do ar — o piso tem de cair no nominal, não estourar."""
        return self._ipca

    async def series_range(self, code, start, end=None):
        """Um mês fechado depois da data-base, com a variação que dá o fator pedido."""
        if self._ipca is None:
            return None
        from datetime import date
        seguinte = date(start.year + 1, 1, 1) if start.month == 12 else date(
            start.year, start.month + 1, 1)
        return [{"date": seguinte, "value": (self._ipca - 1.0) * 100.0}]


def test_asset_detail_returns_factual_analysis(authed_client, monkeypatch):
    """/asset devolve a leitura factual (teto, consistência, flags) — sem nota nem ranking."""
    async def _assets(*a, **k):
        return [_asset("BBAS3", "STOCK", 20.0)]

    monkeypatch.setattr("app.services.market_data.build_assets", _assets)
    body = authed_client.get("/api/asset/BBAS3").json()
    assert body["asset"]["ticker"] == "BBAS3"
    an = body["analysis"]
    assert an["bazin_ceiling_price"] == 33.33 and an["bazin_below_ceiling"] is True
    assert an["dividend_consistency"] == 1.0
    assert an["risk_level"] in ("verde", "amarelo", "vermelho")
    assert "composite_score" not in an and "metrics" not in an


def test_asset_starved_by_class_says_so(authed_client, monkeypatch):
    """Ativo muito abaixo do peso na cesta, mas de uma classe já no alvo, não pode dizer
    'no alvo' — a explicação tem que apontar a classe, senão contradiz a própria barra."""
    from app.models.portfolio import Allocations, Portfolio, Position

    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "FII": 0.5},
        "class_targets": {"STOCK": {"AAA3": 0.5, "BBB3": 0.5}, "FII": {"CCC11": 1.0}},
    })
    # STOCK vale 1000 (só AAA3) e FII vale 0 => todo o aporte vai para FII, mesmo com
    # BBB3 a 50 p.p. do alvo dentro da cesta de ações
    pf = Portfolio(
        total_value=1000.0, as_of="2026-01-01T00:00:00Z",
        positions=[Position(ticker="AAA3", asset_class="STOCK", value=1000.0, weight=1.0)],
        allocations=Allocations(by_class={"STOCK": 1.0}),
    )
    _stub_plan_market(
        monkeypatch,
        [_asset("AAA3", "STOCK", 10.0), _asset("BBB3", "STOCK", 10.0), _asset("CCC11", "FII", 10.0)],
        portfolio=pf,
    )
    r = c.post("/api/plan", json={"aporte": 500.0, "min_ticket": 10.0}).json()
    bbb = next(x for x in r["ranking"] if x["ticker"] == "BBB3")
    assert bbb["suggested"] is None
    assert any("abaixo do alvo em" in x for x in bbb["reasons"])
    assert any("já está no peso-alvo da carteira" in x for x in bbb["reasons"])
    assert not any("No peso-alvo ou acima" in x for x in bbb["reasons"])
    ccc = next(x for x in r["ranking"] if x["ticker"] == "CCC11")
    assert ccc["suggested"]["invested_exact"] == 500.0


def test_plan_uses_saved_class_targets(authed_client, monkeypatch):
    """As metas por classe salvas nas preferências mandam no orçamento do plano.

    Regressão: o plano lia `req.targets or settings.default_targets` e ignorava as
    preferências — como a UI parou de enviar `targets`, todo aporte era dividido pelo
    default hardcoded assim que a meta salva divergia dele.
    """
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "FII": 0.3, "ETF": 0.2, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "FII": {"CCC11": 1.0}},
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0), _asset("CCC11", "FII", 10.0)])

    r = c.post("/api/plan", json={"aporte": 1000.0, "min_ticket": 10.0}).json()
    assert r["targets_by_class"] == {"STOCK": 0.5, "FII": 0.3, "ETF": 0.2, "BDR": 0.0}
    # e o dinheiro segue a meta salva: carteira vazia, needs 500 (STOCK) e 300 (FII) -> 5:3
    aaa = next(x for x in r["ranking"] if x["ticker"] == "AAA3")["suggested"]
    ccc = next(x for x in r["ranking"] if x["ticker"] == "CCC11")["suggested"]
    assert abs(aaa["invested_exact"] - 625.0) < 15.0   # 1000 × 5/8
    assert abs(ccc["invested_exact"] - 375.0) < 15.0   # 1000 × 3/8


def test_request_targets_still_override_preferences(authed_client, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "FII": 0.5},
        "class_targets": {"STOCK": {"AAA3": 1.0}},
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    r = c.post("/api/plan", json={
        "aporte": 100.0, "min_ticket": 10.0, "targets": {"STOCK": 1.0},
    }).json()
    assert r["targets_by_class"] == {"STOCK": 1.0}


def test_zero_target_class_gets_no_missing_composition_warning(authed_client, monkeypatch):
    """BDR com meta 0% não está 'faltando composição' — não faz parte da carteira alvo."""
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.6, "FII": 0.4, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}},
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    r = c.post("/api/plan", json={"aporte": 100.0, "min_ticket": 10.0}).json()
    assert r["classes_skipped"] == ["FII"]  # FII tem meta 40% e nenhuma cesta: avisa
    assert not any("BDR" in w for w in r["warnings"])
    assert not any("ETF" in w for w in r["warnings"])


# --- rótulos por dimensão -----------------------------------------------------------

def test_labels_require_auth(monkeypatch, tmp_path):
    monkeypatch.setenv("APP_PASSWORD", "pw")
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    get_settings.cache_clear()
    get_db.cache_clear()
    c = TestClient(create_app(), base_url="http://testserver")
    assert c.get("/api/labels").status_code == 401
    get_settings.cache_clear()
    get_db.cache_clear()


def test_labels_seeded_on_first_get(authed_client):
    indexers = authed_client.get("/api/labels?dimension=indexer").json()
    codes = {i["code"] for i in indexers}
    assert {"CDI", "SELIC", "IPCA", "PREFIXADO", "LCI", "LCA", "POUPANCA"} <= codes
    assert all(i["builtin"] for i in indexers)


def test_label_create_and_builtin_is_protected(authed_client):
    c = authed_client
    novo = c.post("/api/labels", json={"dimension": "indexer", "code": "cdb 110", "name": "CDB 110% CDI"})
    assert novo.status_code == 200 and novo.json()["code"] == "CDB_110"
    assert c.delete(f"/api/labels/{novo.json()['id']}").status_code == 200

    cdi = next(i for i in c.get("/api/labels?dimension=indexer").json() if i["code"] == "CDI")
    assert c.delete(f"/api/labels/{cdi['id']}").status_code == 422  # embutido não sai


def test_assignment_roundtrip_and_weight_validation(authed_client):
    c = authed_client
    geo = {g["code"]: g["id"] for g in c.get("/api/labels?dimension=geography").json()}

    ruim = c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "AAA11", "dimension": "geography",
        "items": [{"label_id": geo["BR"], "weight": 0.6}, {"label_id": geo["INTL"], "weight": 0.6}],
    })
    assert ruim.status_code == 422

    ok = c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "aaa11", "dimension": "geography",
        "items": [{"label_id": geo["INTL"], "weight": 0.6}, {"label_id": geo["BR"], "weight": 0.4}],
    })
    assert ok.status_code == 200
    assert {r["code"]: r["weight"] for r in ok.json()} == {"INTL": 0.6, "BR": 0.4}

    lido = c.get("/api/labels/assignments?dimension=geography&subject_type=ticker&subject_id=AAA11")
    assert {r["code"] for r in lido.json()} == {"BR", "INTL"}
    assert all(r["source"] == "user" for r in lido.json())


def test_assignments_include_defaults_distinguishes_inherited(authed_client):
    """A UI precisa saber o que ela herdou do mapa curado e o que o usuário escolheu."""
    c = authed_client
    geo = {g["code"]: g["id"] for g in c.get("/api/labels?dimension=geography").json()}
    c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "BOVA11", "dimension": "geography",
        "items": [{"label_id": geo["INTL"]}],
    })
    r = c.get(
        "/api/labels/assignments?dimension=geography&subject_type=ticker"
        "&subjects=BOVA11,IVVB11,ZZZZ3&include_defaults=true"
    ).json()
    por_ticker = {x["subject_id"]: x for x in r}
    assert por_ticker["BOVA11"]["code"] == "INTL" and por_ticker["BOVA11"]["source"] == "user"
    assert por_ticker["IVVB11"]["code"] == "INTL" and por_ticker["IVVB11"]["source"] == "curated"
    assert por_ticker["ZZZZ3"]["code"] == "BR" and por_ticker["ZZZZ3"]["source"] == "fallback"


def test_clear_assignments_route(authed_client):
    c = authed_client
    geo = {g["code"]: g["id"] for g in c.get("/api/labels?dimension=geography").json()}
    c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "AAA11", "dimension": "geography",
        "items": [{"label_id": geo["BR"]}],
    })
    assert c.delete(
        "/api/labels/assignments?subject_type=ticker&subject_id=AAA11&dimension=geography"
    ).status_code == 200
    assert c.get(
        "/api/labels/assignments?subject_type=ticker&subject_id=AAA11"
    ).json() == []


# --- renda fixa: o que conta na carteira ---------------------------------------------

def _conta(c, nome, **extra):
    body = {"name": nome, "liquidity": "immediate", **extra}
    return c.post("/api/fixed-income/accounts", json=body)


def _saldo(c, aid, valor, quando="2026-06-01"):
    return c.post(
        f"/api/fixed-income/accounts/{aid}/entries",
        json={"kind": "balance", "amount": valor, "entry_date": quando},
    )


def test_conta_do_ir_rende_na_reserva_e_nao_entra_na_carteira(authed_client, _stub_cdi):
    """Caso canônico: a provisão do IR aparece na Reserva, com rendimento, e em lugar
    nenhum da Carteira — nem influenciando o aporte."""
    c = authed_client
    selic = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    lci = _conta(c, "LCI 2 anos", counts_in_portfolio=True, liquidity="locked",
                 redeem_days=730).json()
    ir = _conta(c, "Provisão IR 2027", purpose="earmarked").json()

    _saldo(c, selic["id"], 30_000.0, "2026-01-05")
    _saldo(c, selic["id"], 31_200.0, "2026-06-01")
    _saldo(c, lci["id"], 20_000.0, "2026-01-05")
    _saldo(c, ir["id"], 5_000.0, "2026-01-05")
    _saldo(c, ir["id"], 5_180.0, "2026-06-01")

    s = c.get("/api/fixed-income/summary").json()
    assert s["total_balance"] == 56_380.0          # tudo que existe na aba Reserva
    assert s["portfolio_balance"] == 51_200.0      # Selic + LCI (o IR fica de fora)
    assert s["liquid_balance"] == 31_200.0         # só a Selic satisfaz o piso
    assert s["excluded_balance"] == 5_180.0        # o IR, com o motivo no `purpose`

    contas = {a["name"]: a for a in s["accounts"]}
    assert contas["Provisão IR 2027"]["in_portfolio"] is False
    assert contas["Provisão IR 2027"]["purpose"] == "earmarked"
    # e continua sendo uma conta normal na Reserva: rendimento calculado
    assert contas["Provisão IR 2027"]["history_yield_annual"] is not None
    assert contas["LCI 2 anos"]["in_portfolio"] is True and contas["LCI 2 anos"]["redeem_days"] == 730


def test_earmarked_nao_pode_contar_na_carteira(authed_client, _stub_cdi):
    c = authed_client
    ruim = _conta(c, "IR", purpose="earmarked", counts_in_portfolio=True)
    assert ruim.status_code == 422

    # e não dá para chegar lá em dois passos, cada um válido isoladamente
    aid = _conta(c, "IR", counts_in_portfolio=True).json()["id"]
    virou = c.patch(f"/api/fixed-income/accounts/{aid}", json={"purpose": "earmarked"})
    assert virou.status_code == 422
    assert c.get("/api/fixed-income/summary").json()["accounts"][0]["purpose"] == "investment"


def test_liquidez_e_obrigatoria_no_cadastro_novo(authed_client, _stub_cdi):
    sem = authed_client.post("/api/fixed-income/accounts", json={"name": "CDB sem resposta"})
    assert sem.status_code == 422
    assert "liquidity" in sem.text


def test_conta_pode_ser_desmarcada_da_carteira(authed_client, _stub_cdi):
    c = authed_client
    aid = _conta(c, "CDB", counts_in_portfolio=True).json()["id"]
    _saldo(c, aid, 1_000.0)
    assert c.get("/api/fixed-income/summary").json()["portfolio_balance"] == 1_000.0
    c.patch(f"/api/fixed-income/accounts/{aid}", json={"counts_in_portfolio": False})
    s = c.get("/api/fixed-income/summary").json()
    assert s["portfolio_balance"] == 0.0 and s["total_balance"] == 1_000.0


# --- classe RENDA_FIXA e cesta de indexadores -----------------------------------------

def _tag(c, code):
    return next(i for i in c.get("/api/labels?dimension=indexer").json() if i["code"] == code)["id"]


def _bucket(c, code):
    return next(i for i in c.get("/api/labels?dimension=bucket").json() if i["code"] == code)["id"]


def test_renda_fixa_e_classe_valida_na_carteira_alvo(authed_client):
    """Os itens da cesta são tags de indexador, não tickers — mesma aritmética, outro item."""
    c = authed_client
    ok = c.put("/api/preferences", json={
        "targets": {"STOCK": 0.6, "FII": 0.2, "ETF": 0.0, "BDR": 0.0, "RENDA_FIXA": 0.2},
        "class_targets": {"RENDA_FIXA": {"SELIC": 0.7, "IPCA": 0.3}},
    })
    assert ok.status_code == 200
    assert c.get("/api/preferences").json()["class_targets"]["RENDA_FIXA"] == {
        "SELIC": 0.7, "IPCA": 0.3
    }


def test_cesta_de_renda_fixa_ainda_precisa_fechar_100(authed_client):
    ruim = authed_client.put(
        "/api/preferences", json={"class_targets": {"RENDA_FIXA": {"SELIC": 0.5, "IPCA": 0.2}}}
    )
    assert ruim.status_code == 422


def test_indexers_soma_contas_por_tag_e_expoe_o_gap(authed_client, _stub_cdi, monkeypatch):
    c = authed_client
    selic = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    lci = _conta(c, "LCI", counts_in_portfolio=True, liquidity="locked").json()
    _saldo(c, selic["id"], 30_000.0)
    _saldo(c, lci["id"], 10_000.0)
    c.put("/api/labels/assignments", json={
        "subject_type": "fi_account", "subject_id": str(selic["id"]), "dimension": "indexer",
        "items": [{"label_id": _tag(c, "SELIC")}],
    })
    c.put("/api/labels/assignments", json={
        "subject_type": "fi_account", "subject_id": str(lci["id"]), "dimension": "indexer",
        "items": [{"label_id": _tag(c, "LCI")}],
    })
    c.put("/api/preferences", json={"class_targets": {"RENDA_FIXA": {"SELIC": 0.5, "LCI": 0.5}}})

    r = c.get("/api/fixed-income/indexers").json()
    por_code = {i["code"]: i for i in r["items"]}
    assert r["total"] == 40_000.0
    assert por_code["SELIC"]["value"] == 30_000.0 and por_code["SELIC"]["gap"] == -10_000.0
    assert por_code["LCI"]["value"] == 10_000.0 and por_code["LCI"]["gap"] == 10_000.0
    # Ghostfolio indisponível no teste: a resposta continua útil e diz o que faltou
    assert any("carteira" in w.lower() for w in r["warnings"])


def test_indexers_mostra_a_conta_sem_tag_em_vez_de_esconde_la(authed_client, _stub_cdi):
    c = authed_client
    acc = _conta(c, "CDB sem tag", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 7_000.0)
    r = c.get("/api/fixed-income/indexers").json()
    residual = next(i for i in r["items"] if i["code"] == "SEM_INDEXADOR")
    assert residual["value"] == 7_000.0
    assert any("indexador" in w for w in r["warnings"])


def test_indexers_ignora_conta_nao_marcada_e_earmarked(authed_client, _stub_cdi):
    c = authed_client
    fora = _conta(c, "Conta corrente").json()          # não marcada
    ir = _conta(c, "Provisão IR", purpose="earmarked").json()
    _saldo(c, fora["id"], 1_000.0)
    _saldo(c, ir["id"], 2_000.0)
    assert c.get("/api/fixed-income/indexers").json()["total"] == 0.0


def test_indexers_inclui_etf_atribuido_ao_bucket_renda_fixa(authed_client, _stub_cdi, monkeypatch):
    """Um ETF de renda fixa vira item da cesta ao lado de um CDB — é a precedência do
    override de bucket sobre a classificação automática."""
    from app.models.portfolio import Allocations, Portfolio, Position

    c = authed_client
    cdb = _conta(c, "CDB", counts_in_portfolio=True).json()
    _saldo(c, cdb["id"], 20_000.0)
    c.put("/api/labels/assignments", json={
        "subject_type": "fi_account", "subject_id": str(cdb["id"]), "dimension": "indexer",
        "items": [{"label_id": _tag(c, "CDI")}],
    })
    c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "ZZZZ11", "dimension": "bucket",
        "items": [{"label_id": _bucket(c, "RENDA_FIXA")}],
    })
    c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "ZZZZ11", "dimension": "indexer",
        "items": [{"label_id": _tag(c, "IPCA")}],
    })

    async def carteira(gf, cache, overrides=None):
        assert overrides == {"ZZZZ11": "RENDA_FIXA"}  # o override chega até a classificação
        return Portfolio(
            total_value=8_000.0, as_of="2026-06-01T00:00:00Z", allocations=Allocations(),
            positions=[Position(
                ticker="ZZZZ11", asset_class="RENDA_FIXA", value=8_000.0, weight=1.0,
            )],
        )

    monkeypatch.setattr("app.api.routes_fixed_income.get_enriched_portfolio", carteira)
    r = c.get("/api/fixed-income/indexers").json()
    por_code = {i["code"]: i["value"] for i in r["items"]}
    assert por_code == {"CDI": 20_000.0, "IPCA": 8_000.0}
    assert r["total"] == 28_000.0
    assert r["warnings"] == []


def test_indexers_aviso_nomeia_o_ativo_sem_tag_em_vez_de_falar_so_em_conta(
    authed_client, _stub_cdi, monkeypatch
):
    """O residual deixou de vir só de conta: um ativo de renda fixa sem tag cai nele também.

    Dizer "em conta que entra na carteira" mandaria procurar a correção na aba Reserva,
    onde ela não está — a do ativo é `/ativo/:ticker`.
    """
    from app.models.portfolio import Allocations, Portfolio, Position

    c = authed_client
    c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "ZZZZ11", "dimension": "bucket",
        "items": [{"label_id": _bucket(c, "RENDA_FIXA")}],
    })

    async def carteira(gf, cache, overrides=None):
        return Portfolio(
            total_value=8_000.0, as_of="2026-06-01T00:00:00Z", allocations=Allocations(),
            positions=[Position(
                ticker="ZZZZ11", asset_class="RENDA_FIXA", value=8_000.0, weight=1.0,
            )],
        )

    monkeypatch.setattr("app.api.routes_fixed_income.get_enriched_portfolio", carteira)
    r = c.get("/api/fixed-income/indexers").json()
    aviso = next(w for w in r["warnings"] if "indexador" in w)
    assert "ZZZZ11" in aviso
    assert "conta" not in aviso  # não há conta nenhuma nesta carteira


def test_plan_avisa_renda_fixa_com_meta_e_sem_indexador(authed_client, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.8, "RENDA_FIXA": 0.2},
        "class_targets": {"STOCK": {"AAA3": 1.0}},
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    r = c.post("/api/plan", json={"aporte": 1000.0, "min_ticket": 10.0}).json()
    assert any("indexador" in w for w in r["warnings"])
    # e a renda fixa não entra no alocador de cotas
    assert r["classes_applied"] == ["STOCK"]


# --- composição do patrimônio (dimensões secundárias) ---------------------------------

def test_exposure_inclui_a_renda_fixa_marcada(authed_client, _stub_cdi, monkeypatch):
    from app.models.portfolio import Allocations, Portfolio, Position

    c = authed_client
    conta = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    fora = _conta(c, "Conta corrente").json()
    _saldo(c, conta["id"], 30_000.0)
    _saldo(c, fora["id"], 9_000.0)

    async def carteira(gf, cache, overrides=None):
        return Portfolio(
            total_value=70_000.0, as_of="2026-06-01T00:00:00Z", allocations=Allocations(),
            positions=[
                Position(ticker="AAA3", asset_class="STOCK", sector="Bancos",
                         value=50_000.0, weight=0.71),
                Position(ticker="IVVB11", asset_class="ETF", sector="Exterior",
                         value=20_000.0, weight=0.29),
            ],
        )

    monkeypatch.setattr("app.api.routes_portfolio.get_enriched_portfolio", carteira)
    r = c.get("/api/portfolio/exposure").json()
    assert r["total"] == 100_000.0  # 70k de RV + 30k da conta marcada (a outra fica fora)
    assert r["rv_total"] == 70_000.0 and r["rf_total"] == 30_000.0

    dims = {d["dimension"]: {i["code"]: i for i in d["items"]} for d in r["dimensions"]}
    assert dims["class"]["RENDA_FIXA"]["value"] == 30_000.0
    assert dims["class"]["RENDA_FIXA"]["name"] == "Renda fixa"
    # IVVB11 é internacional pelo mapa curado; a conta de renda fixa é brasileira
    assert dims["geography"]["INTL"]["value"] == 20_000.0
    assert dims["geography"]["BR"]["value"] == 80_000.0
    assert dims["geography"]["BR"]["pct"] == 0.8


def test_exposure_mostra_meta_e_desvio_sem_afetar_a_compra(authed_client, _stub_cdi, monkeypatch):
    from app.models.portfolio import Allocations, Portfolio, Position

    c = authed_client
    assert c.put("/api/preferences", json={
        "dimension_targets": {"geography": {"INTL": 0.3}},
    }).status_code == 200

    async def carteira(gf, cache, overrides=None):
        return Portfolio(
            total_value=100_000.0, as_of="2026-06-01T00:00:00Z", allocations=Allocations(),
            positions=[Position(ticker="IVVB11", asset_class="ETF", value=20_000.0, weight=0.2),
                       Position(ticker="AAA3", asset_class="STOCK", value=80_000.0, weight=0.8)],
        )

    monkeypatch.setattr("app.api.routes_portfolio.get_enriched_portfolio", carteira)
    geo = next(d for d in c.get("/api/portfolio/exposure").json()["dimensions"]
               if d["dimension"] == "geography")
    intl = next(i for i in geo["items"] if i["code"] == "INTL")
    assert intl["target_pct"] == 0.3 and intl["deviation_pp"] == -10.0

    # e a meta não entra em lugar nenhum do plano
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])
    c.put("/api/preferences", json={"class_targets": {"STOCK": {"AAA3": 1.0}}})
    plano = c.post("/api/plan", json={"aporte": 1000.0, "classes": ["STOCK"],
                                      "min_ticket": 10.0}).json()
    assert not any("INTL" in w or "geogra" in w.lower() for w in plano["warnings"])


def test_dimensao_bucket_nao_aceita_meta_secundaria(authed_client):
    """Meta vinculante em duas dimensões independentes é um sistema sobredeterminado."""
    r = authed_client.put(
        "/api/preferences", json={"dimension_targets": {"bucket": {"STOCK": 0.5}}}
    )
    assert r.status_code == 422


def test_meta_secundaria_acima_de_100_e_recusada(authed_client):
    r = authed_client.put(
        "/api/preferences", json={"dimension_targets": {"geography": {"BR": 0.8, "INTL": 0.5}}}
    )
    assert r.status_code == 422
    # abaixo de 100% é legítimo: "quero 20% internacional" e sem opinião sobre o resto
    ok = authed_client.put(
        "/api/preferences", json={"dimension_targets": {"geography": {"INTL": 0.2}}}
    )
    assert ok.status_code == 200


def test_exposure_degrada_sem_ghostfolio(authed_client, _stub_cdi):
    """A renda fixa continua correta e a resposta diz o que ficou de fora."""
    c = authed_client
    conta = _conta(c, "CDB", counts_in_portfolio=True).json()
    _saldo(c, conta["id"], 10_000.0)
    r = c.get("/api/portfolio/exposure").json()
    assert r["total"] == 10_000.0 and r["rv_total"] == 0.0
    assert any("carteira" in w.lower() for w in r["warnings"])


# --- ativos fora do alvo no plano -----------------------------------------------------

def _carteira(monkeypatch, posicoes, total=None):
    from app.models.portfolio import Allocations, Portfolio, Position

    pos = [Position(ticker=t, asset_class=c, value=v, weight=0.0) for t, c, v in posicoes]
    soma = total if total is not None else sum(p.value for p in pos)
    by_class: dict[str, float] = {}
    for p in pos:
        p.weight = p.value / soma if soma else 0.0
        by_class[p.asset_class] = by_class.get(p.asset_class, 0.0) + p.weight
    return Portfolio(
        total_value=soma, as_of="2026-06-01T00:00:00Z",
        allocations=Allocations(by_class=by_class), positions=pos,
    )


def test_plan_reports_legacy_value_and_gap_coverage(authed_client, monkeypatch):
    """Aritmética, não sugestão de venda: quanto do gap está parado fora da estratégia."""
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 1.0, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 1_000.0), ("VELHO4", "STOCK", 500.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 100.0, "min_ticket": 10.0}).json()
    assert r["legacy"] is not None
    assert r["legacy"]["value"] == 500.0
    assert r["legacy"]["tickers"] == ["VELHO4"]
    # gap = 100% de (1500 + 100) − (1000 comprados + 100 do aporte) = 500
    assert r["legacy"]["gap"] == 500.0
    assert r["legacy"]["gap_coverage"] == 1.0


def test_plan_without_legacy_has_no_summary(authed_client, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 1.0}, "class_targets": {"STOCK": {"AAA3": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 1_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 100.0, "min_ticket": 10.0}).json()
    assert r["legacy"] is None


def test_plan_class_with_zero_target_becomes_legacy(authed_client, monkeypatch):
    """A situação real: a carteira alvo mudou, STOCK foi a 0% e as ações seguem compradas."""
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.0, "FII": 1.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "FII": {"CCC11": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("CCC11", "FII", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 700.0), ("CCC11", "FII", 300.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 100.0, "classes": ["FII"], "min_ticket": 10.0}).json()
    assert r["legacy"]["tickers"] == ["AAA3"]
    assert r["legacy"]["value"] == 700.0
    # e nada de Infinity/NaN por causa do alvo zero
    import math
    assert all(math.isfinite(v) for v in (r["legacy"]["value"], r["legacy"]["gap"],
                                          r["legacy"]["gap_coverage"]))


def test_plan_legacy_without_gap_has_no_coverage(authed_client, monkeypatch):
    """Sem gap, 'cobriria 0%' se leria como 'não adiantaria nada' — daí o None.

    Com `legacy_in_total=false` os alvos incidem só sobre o capital alinhado, então uma
    carteira alinhada e no alvo não tem buraco a cobrir, por mais legado que exista.
    """
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 1.0}, "class_targets": {"STOCK": {"AAA3": 1.0}},
        "legacy_in_total": False,
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 100_000.0), ("VELHO4", "STOCK", 500.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 10.0, "min_ticket": 10.0}).json()
    assert r["legacy"]["value"] == 500.0
    assert r["legacy"]["gap"] == 0.0
    assert r["legacy"]["gap_coverage"] is None


def test_legacy_in_total_muda_a_base_dos_alvos(authed_client, monkeypatch):
    """O default mantém a carteira subalocada até a venda; o opt-out mira só o alinhado."""
    posicoes = [("AAA3", "STOCK", 1_000.0), ("VELHO4", "STOCK", 500.0)]
    c = authed_client

    c.put("/api/preferences", json={
        "targets": {"STOCK": 1.0}, "class_targets": {"STOCK": {"AAA3": 1.0}},
        "legacy_in_total": True,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
                      portfolio=_carteira(monkeypatch, posicoes))
    com = c.post("/api/plan", json={"aporte": 100.0, "min_ticket": 10.0}).json()
    # base 1500 + 100 = 1600; alinhado após a compra = 1100 => sobra buraco de 500
    assert com["legacy"]["gap"] == 500.0

    c.put("/api/preferences", json={"legacy_in_total": False})
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
                      portfolio=_carteira(monkeypatch, posicoes))
    sem = c.post("/api/plan", json={"aporte": 100.0, "min_ticket": 10.0}).json()
    # base 1000 + 100 = 1100; alinhado após a compra = 1100 => sem buraco
    assert sem["legacy"]["gap"] == 0.0


# --- cascata do aporte no plano -------------------------------------------------------

def test_plan_cascade_floor_then_weight_then_equities(authed_client, _stub_cdi, monkeypatch):
    """Os três degraus, em ordem, com a invariante de conservação verificada."""
    c = authed_client
    selic = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    _saldo(c, selic["id"], 9_000.0)
    c.put("/api/labels/assignments", json={
        "subject_type": "fi_account", "subject_id": str(selic["id"]), "dimension": "indexer",
        "items": [{"label_id": _tag(c, "SELIC")}],
    })
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.8, "RENDA_FIXA": 0.2, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"SELIC": 1.0}},
        "reserve_floor_amount": 10_000.0,
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 40_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 3_000.0, "min_ticket": 10.0}).json()

    fi = r["fixed_income"]
    assert fi is not None
    # piso 10.000 contra reserva líquida 9.000 => 1.000 no primeiro degrau
    assert fi["floor_part"] == 1_000.0
    # patrimônio resultante = 40.000 + 9.000 + 3.000 = 52.000; alvo RF 20% = 10.400
    # após o piso a classe tem 10.000 => faltam 400 no segundo degrau
    assert fi["weight_part"] == 400.0
    assert fi["directed_now"] == 1_400.0
    # O piso primeiro, fora da ordenação por valor: a ordem da lista é a ordem em que o
    # dinheiro é decidido. Uma linha só, sem indexador e sem conta — a escolha é do usuário.
    assert fi["by_indexer"][0]["kind"] == "floor"
    assert fi["by_indexer"][0]["amount"] == 1_000.0
    assert fi["by_indexer"][0]["account_id"] is None
    # e só o degrau do PESO reparte pela cesta, aí sim com a conta que já tem a tag
    assert fi["by_indexer"][1]["code"] == "SELIC"
    assert fi["by_indexer"][1]["amount"] == 400.0
    assert fi["by_indexer"][1]["account_id"] == selic["id"]
    assert fi["by_indexer"][1]["account_name"] == "Tesouro Selic"

    comprado = sum(x["suggested"]["invested_exact"] for x in r["ranking"] if x["suggested"])
    assert abs(fi["directed_now"] + comprado + r["unallocated"] - 3_000.0) < 0.01


def test_plan_fixed_income_above_target_sends_everything_to_equities(
    authed_client, _stub_cdi, monkeypatch
):
    """Renda fixa acima do alvo: gap zero, aporte inteiro para a RV, sem erro."""
    c = authed_client
    acc = _conta(c, "CDB", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 50_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.9, "RENDA_FIXA": 0.1, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 10_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()

    assert r["fixed_income"]["gap_brl"] == 0.0
    assert r["fixed_income"]["directed_now"] == 0.0
    assert "aporte inteiro" in r["fixed_income"]["note"]
    # e nenhum aviso de erro por causa disso
    assert not any("renda fixa" in w.lower() and "erro" in w.lower() for w in r["warnings"])
    comprado = sum(x["suggested"]["invested_exact"] for x in r["ranking"] if x["suggested"])
    assert abs(comprado + r["unallocated"] - 1_000.0) < 0.01


def test_plan_gap_is_reported_in_brl_and_pp(authed_client, _stub_cdi, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.8, "RENDA_FIXA": 0.2, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 9_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()
    fi = r["fixed_income"]
    # patrimônio resultante = 10.000; alvo 20% = 2.000; atual 0 => gap 2.000 = 20 p.p.
    assert fi["gap_brl"] == 2_000.0
    assert fi["gap_pp"] == 20.0
    assert fi["directed_now"] == 1_000.0  # o aporte inteiro, e ainda falta


def test_plan_renda_fixa_no_patrimonio_muda_o_alvo_da_bolsa(authed_client, _stub_cdi, monkeypatch):
    """A base dos alvos passa a incluir a renda fixa marcada: sem isso, a bolsa pedia
    aporte calculado como se aquele dinheiro não existisse."""
    c = authed_client
    acc = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 50_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "RENDA_FIXA": 0.5, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 50_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()
    # 50k em ações e 50k em RF: a carteira já está 50/50 e o aporte se divide, não corre
    # para a bolsa como se o patrimônio fosse só os 50k de ações
    assert r["fixed_income"]["current_value"] == 50_000.0
    comprado = sum(x["suggested"]["invested_exact"] for x in r["ranking"] if x["suggested"])
    assert abs(r["fixed_income"]["directed_now"] + comprado + r["unallocated"] - 1_000.0) < 0.01


def test_plan_etf_de_renda_fixa_recebe_cotas_e_o_troco_vira_lancamento(
    authed_client, _stub_cdi, monkeypatch
):
    """O caso que motivou tudo: um ETF de renda fixa na cesta da CLASSE, não na de ETFs.

    Cesta {CDI: 60%, IMAB11: 40%} e R$ 2.500 dirigidos à classe. O ETF leva R$ 1.000, o
    lote come R$ 998,40 e o troco de R$ 1,60 fica NA CLASSE, virando lançamento em conta —
    porque o item que aceita qualquer valor sem lote é a conta. Se o troco voltasse para a
    bolsa, "R$ 2.500 para o peso da classe" seria mentira por R$ 1,60.
    """
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.75, "RENDA_FIXA": 0.25, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 0.6, "IMAB11": 0.4}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0), _asset("IMAB11", "ETF", 83.20)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 7_500.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 2_500.0, "min_ticket": 10.0}).json()

    # resultante 10.000; alvo RF 25% = 2.500; classe zerada => o aporte inteiro vai à classe
    fi = r["fixed_income"]
    assert fi["weight_part"] == 2_500.0

    linhas = {i["code"]: i for i in fi["by_indexer"]}
    assert set(linhas) == {"CDI", "IMAB11"}

    etf = linhas["IMAB11"]
    assert etf["kind"] == "ticker" and etf["ticker"] == "IMAB11"
    assert (etf["shares"], etf["price"], etf["lot_size"]) == (12, 83.20, 1)
    assert etf["amount"] == 998.40  # o gasto REAL depois do lote, não o orçamento
    assert etf["account_id"] is None  # não se compra ETF lançando saldo numa conta

    cdi = linhas["CDI"]
    assert cdi["kind"] == "indexer" and cdi["ticker"] is None
    assert cdi["amount"] == 1_501.60  # 1.500 do rateio + o troco de 1,60 do lote

    # o cartão não pode anunciar um total que suas próprias linhas não somam
    assert fi["directed_now"] == 2_500.0 == round(sum(i["amount"] for i in fi["by_indexer"]), 2)

    # e a invariante do aporte inteiro segue exata
    comprado = sum(x["suggested"]["invested_exact"] for x in r["ranking"] if x["suggested"])
    assert abs(fi["directed_now"] + comprado - 998.40 + r["unallocated"] - 2_500.0) < 0.01


def test_plan_piso_da_reserva_nunca_compra_o_etf_de_renda_fixa(
    authed_client, _stub_cdi, monkeypatch
):
    """O piso mede o que dá para sacar hoje; um ETF liquida em D+2 a preço de mercado.

    Sem esta separação o déficit do piso ficaria intacto depois do aporte, e o plano
    pediria o mesmo dinheiro de novo no mês seguinte — para sempre.
    """
    c = authed_client
    acc = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 1_000.0)
    c.put("/api/labels/assignments", json={
        "subject_type": "fi_account", "subject_id": str(acc["id"]), "dimension": "indexer",
        "items": [{"label_id": _tag(c, "CDI")}],
    })
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "RENDA_FIXA": 0.5, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 0.6, "IMAB11": 0.4}},
        "reserve_floor_amount": 4_000.0,
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0), _asset("IMAB11", "ETF", 83.20)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 5_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 3_000.0, "min_ticket": 10.0}).json()

    fi = r["fixed_income"]
    assert fi["floor_part"] == 3_000.0  # piso 4.000 contra 1.000 => o aporte todo
    assert fi["weight_part"] == 0.0
    # Uma linha só, do tipo piso: nada de ETF (que liquida em D+2), nada de quebra por
    # indexador e nenhuma conta apontada — a escolha da conta líquida é do usuário.
    assert [i["kind"] for i in fi["by_indexer"]] == ["floor"]
    assert fi["by_indexer"][0]["amount"] == 3_000.0
    assert fi["by_indexer"][0]["account_id"] is None
    assert next((x for x in r["ranking"] if x["ticker"] == "IMAB11"), {}).get("suggested") is None


def test_plan_teto_do_aporte_para_o_piso_e_respeitado_na_linha_e_na_nota(
    authed_client, _stub_cdi, monkeypatch
):
    """`reserve_floor_share` é teto do primeiro degrau, e a linha do piso tem que obedecer.

    Sem o teto, um déficit grande come aportes inteiros por meses e a bolsa nunca recebe
    nada. Com ele, a nota precisa dizer por que só parte do buraco foi coberta — senão
    cobrir R$ 1.000 de um déficit de R$ 4.000 parece erro de conta.
    """
    c = authed_client
    acc = _conta(c, "Caixinha", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 1_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "RENDA_FIXA": 0.5, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 1.0}},
        "reserve_floor_amount": 6_000.0,
        "reserve_floor_share": 0.5,
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 5_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 2_000.0, "min_ticket": 10.0}).json()

    fi = r["fixed_income"]
    piso = next(i for i in fi["by_indexer"] if i["kind"] == "floor")
    assert piso["amount"] == 1_000.0 == fi["floor_part"]  # metade de 2.000, não os 5.000
    assert "máximo de 50% do aporte" in fi["note"]


def test_plan_piso_e_atribuido_a_conta_liquida_e_nunca_a_aplicacao_travada(
    authed_client, _stub_cdi, monkeypatch
):
    """O degrau do PESO mede o déficit depois do piso — e precisa saber onde ele caiu.

    A estimativa segue os indexadores das contas de resgate IMEDIATO, porque é desse
    conjunto que a escolha vai sair. Atribuir à LCI travada faria o peso achar que o IPCA
    já foi atendido e mandar o dinheiro seguinte para o lado errado.
    """
    c = authed_client
    liquida = _conta(c, "Caixinha", counts_in_portfolio=True, liquidity="immediate").json()
    travada = _conta(c, "LCI 2 anos", counts_in_portfolio=True, liquidity="locked").json()
    _saldo(c, liquida["id"], 1_000.0)
    _saldo(c, travada["id"], 1_000.0)
    for acc, tag in ((liquida, "CDI"), (travada, "IPCA")):
        c.put("/api/labels/assignments", json={
            "subject_type": "fi_account", "subject_id": str(acc["id"]),
            "dimension": "indexer", "items": [{"label_id": _tag(c, tag)}],
        })
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.2, "RENDA_FIXA": 0.8, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 0.5, "IPCA": 0.5}},
        "reserve_floor_amount": 3_000.0,
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 2_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 4_000.0, "min_ticket": 10.0}).json()

    fi = r["fixed_income"]
    assert fi["floor_part"] == 2_000.0  # piso 3.000 contra reserva líquida 1.000
    peso = {i["code"]: i["amount"] for i in fi["by_indexer"] if i["kind"] == "indexer"}
    # o piso foi para a conta CDI (a única líquida), então o CDI está em dia e o degrau do
    # peso manda o que sobrou para o IPCA, que é quem de fato ficou para trás
    assert peso.get("IPCA", 0.0) > peso.get("CDI", 0.0)
    assert round(sum(i["amount"] for i in fi["by_indexer"]), 2) == fi["directed_now"]


def test_plan_etf_de_renda_fixa_mostra_o_peso_que_o_usuario_deu(
    authed_client, _stub_cdi, monkeypatch
):
    """O alocador renormaliza entre os tickers; a linha do ranking não pode repetir isso.

    Com um ticker só na cesta o alocador o vê como 100% do mundo dele. Dizer "100% da
    cesta" para um ETF que o usuário pôs em 40% inventaria um alvo, e a frase de
    "p.p. abaixo do alvo" sairia desse alvo inventado.
    """
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.75, "RENDA_FIXA": 0.25, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 0.6, "IMAB11": 0.4}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0), _asset("IMAB11", "ETF", 83.20)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 7_500.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 2_500.0, "min_ticket": 10.0}).json()

    item = next(x for x in r["ranking"] if x["ticker"] == "IMAB11")
    assert item["asset_class"] == "RENDA_FIXA"  # e não ETF, que é a classe do provedor
    assert item["basket_target_pct"] == 0.4  # o peso do usuário, não os 100% do alocador
    assert item["basket_gap_brl"] == 1_000.0  # 40% de uma classe que valerá 2.500
    # a compra aparece nos DOIS lugares: aqui, com registro de ordem, e no card
    assert item["suggested"]["shares"] == 12


def test_plan_renda_fixa_acima_do_alvo_explica_o_etf_que_nao_foi_comprado(
    authed_client, _stub_cdi, monkeypatch
):
    """Classe acima do alvo => zero para a renda fixa, e o ETF da cesta some da tela.

    Sem a cláusula, o usuário que deu 40% ao IMAB11 não vê cota nenhuma e conclui que o app
    ignorou o que ele pediu. A causa é a classe, não o ETF — e a saída é trocar de
    aplicação, decisão dele, porque o Pomar não sugere venda.
    """
    c = authed_client
    acc = _conta(c, "CDB", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 50_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.9, "RENDA_FIXA": 0.1, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 0.6, "IMAB11": 0.4}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0), _asset("IMAB11", "ETF", 83.20)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 10_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()

    assert r["fixed_income"]["directed_now"] == 0.0
    nota = r["fixed_income"]["note"]
    assert "IMAB11" in nota and "trocando de aplicação" in nota
    # e o motivo do ativo culpa a classe, não o lote
    item = next(x for x in r["ranking"] if x["ticker"] == "IMAB11")
    assert item["suggested"] is None
    assert any("peso-alvo da carteira" in m for m in item["reasons"])


def test_plan_fixed_income_without_basket_still_instructs(authed_client, _stub_cdi, monkeypatch):
    """Sem cesta de indexadores, a instrução é o total: inventar um alvo seria pior."""
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "RENDA_FIXA": 0.5, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}},
    })
    _stub_plan_market(
        monkeypatch, [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 10_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()
    assert r["fixed_income"]["directed_now"] == 1_000.0
    assert r["fixed_income"]["by_indexer"][0]["code"] == "SEM_INDEXADOR"
    assert any("indexador" in w for w in r["warnings"])


# --- curva de rendimento (TWR semanal) ------------------------------------------------

def test_performance_sem_serie_explica_em_vez_de_erro(authed_client):
    r = authed_client.get("/api/performance")
    assert r.status_code == 200
    d = r.json()
    assert d["points"] == []
    assert any("primeiro ponto é gravado" in w for w in d["warnings"])


def _semear_serie(client, monkeypatch, pontos):
    """Captura N semanas seguidas com valores controlados, sem rede."""
    from datetime import date
    from app.deps import get_db
    from app.services import weekly
    import asyncio

    class _GF:
        def __init__(self, acts): self._a = acts
        async def get_activities(self): return list(self._a)

    async def run():
        db = get_db()
        for quando, total, acts in pontos:
            def fake(gf, cache, overrides=None, _t=total):
                from app.models.portfolio import Allocations, Portfolio, Position
                async def inner():
                    return Portfolio(total_value=_t, as_of="2026-06-01T00:00:00Z",
                                     allocations=Allocations(),
                                     positions=[Position(ticker="AAA3", asset_class="STOCK",
                                                         value=_t, weight=1.0)])
                return inner()
            monkeypatch.setattr("app.services.portfolio_service.get_enriched_portfolio", fake)
            await weekly.capture_week(db, _GF(acts), cache=None, when=date.fromisoformat(quando))
    asyncio.get_event_loop().run_until_complete(run()) if False else asyncio.run(run())


def test_performance_devolve_twr_e_xirr_separados(authed_client, monkeypatch):
    """TWR compara com índice; XIRR responde 'quanto o MEU dinheiro rendeu' e por isso
    vem sozinho."""
    c = authed_client
    _semear_serie(c, monkeypatch, [
        ("2026-05-11", 10_000.0, []),
        ("2026-05-18", 10_500.0, []),
        ("2026-05-25", 11_025.0, []),
    ])
    d = c.get("/api/performance").json()
    assert len(d["points"]) == 3
    assert d["twr"] == pytest.approx(0.1025, abs=1e-6)  # 5% encadeado com 5%
    assert d["points"][0]["twr_cumulative"] == 0.0
    assert d["points"][-1]["twr_cumulative"] == pytest.approx(0.1025, abs=1e-6)
    assert d["current_value"] == 11_025.0


def test_performance_nao_anualiza_serie_curta(authed_client, monkeypatch):
    """Oito pontos em 49 dias, janela de 12 meses pedida: nada sai anualizado, o retorno
    do dinheiro vem como o do período, e a tela é avisada de que a série é mais curta
    que a janela."""
    from datetime import date, timedelta
    c = authed_client
    hoje = date.today()
    ultimo_domingo = hoje - timedelta(days=(hoje.isoweekday() % 7) or 7)
    domingos = [ultimo_domingo - timedelta(weeks=k) for k in range(7, -1, -1)]
    _semear_serie(c, monkeypatch, [
        (d.isoformat(), 10_000.0 * 1.01 ** i, []) for i, d in enumerate(domingos)
    ])
    d = c.get("/api/performance?window=12m").json()
    assert d["days"] == 49
    assert d["twr"] == pytest.approx(1.01 ** 7 - 1, abs=1e-6)
    assert d["twr_annualized"] is None
    assert d["xirr"] is None
    assert d["xirr_period"] == pytest.approx(1.01 ** 7 - 1, abs=1e-5)
    assert d["xirr_ambiguous"] is False
    assert any("12 meses" in w and "7 semanas" in w for w in d["warnings"])


def test_performance_marca_o_ponto_com_renda_fixa_estimada(authed_client, monkeypatch):
    """O saldo de quarta entra projetado no domingo, e a curva diz qual conta e quanto."""
    c = authed_client
    conta = c.post("/api/fixed-income/accounts", json={
        "name": "Caixinha", "counts_in_portfolio": True, "liquidity": "immediate",
    }).json()["id"]
    for valor, quando in ((10_000.0, "2026-03-02"), (10_200.0, "2026-05-06")):
        c.post(f"/api/fixed-income/accounts/{conta}/entries",
               json={"kind": "balance", "amount": valor, "entry_date": quando})
    _semear_serie(c, monkeypatch, [("2026-05-17", 5_000.0, [])])
    p = c.get("/api/performance").json()["points"][0]
    assert p["rf_estimated"] is not None and p["rf_estimated"] > 0
    est = p["rf_estimates"][0]
    assert est["name"] == "Caixinha" and est["launched_balance"] == 10_200.0
    assert est["business_days"] == 7


def test_performance_separa_aporte_e_mercado_ao_centavo(authed_client, monkeypatch):
    """fim − início = dinheiro que entrou + mercado, sem resíduo, e o provento recebido
    fica do lado do mercado."""
    c = authed_client
    _semear_serie(c, monkeypatch, [
        ("2026-05-10", 10_000.00, []),
        ("2026-05-17", 11_050.33, [
            {"type": "BUY", "value": 1_000.10, "fee": 0.0, "date": "2026-05-13"},
            {"type": "DIVIDEND", "value": 40.20, "fee": 0.0, "date": "2026-05-14"},
        ]),
    ])
    d = c.get("/api/performance").json()
    assert d["start_value"] == 10_000.00
    assert d["invested"] == pytest.approx(959.90, abs=1e-9)
    assert d["dividends"] == pytest.approx(40.20, abs=1e-9)
    assert d["market_gain"] == pytest.approx(90.43, abs=1e-9)
    assert round(d["invested"] + d["market_gain"], 2) == round(11_050.33 - 10_000.00, 2)


def _meses_atras(k):
    """Dia 10 do k-ésimo mês completo antes do corrente, em ISO."""
    from datetime import date
    hoje = date.today()
    ano, mes = hoje.year, hoje.month
    for _ in range(k):
        ano, mes = (ano - 1, 12) if mes == 1 else (ano, mes - 1)
    return date(ano, mes, 10).isoformat()


def test_ritmo_de_aporte_soma_ghostfolio_e_renda_fixa(authed_client, monkeypatch):
    c = authed_client

    class _GF:
        async def get_activities(self):
            return [{"type": "BUY", "value": v, "fee": 0.0, "date": _meses_atras(k)}
                    for k, v in ((3, 2_000.0), (2, 2_000.0), (1, 1_000.0))]

    monkeypatch.setattr("app.api.routes_performance.get_ghostfolio", lambda: _GF())
    conta = c.post("/api/fixed-income/accounts", json={
        "name": "Caixinha", "counts_in_portfolio": True, "liquidity": "immediate",
    }).json()["id"]
    c.post(f"/api/fixed-income/accounts/{conta}/entries",
           json={"kind": "deposit", "amount": 500.0, "entry_date": _meses_atras(1)})
    d = c.get("/api/contributions/pace").json()
    assert [m["net"] for m in d["months"]] == [2_000.0, 2_000.0, 1_500.0]
    assert d["pace"] == pytest.approx(1_833.33) and d["pace_months"] == 3
    assert d["recent_median"] == 2_000.0 and d["recent_median_months"] == 3
    assert d["reference_source"] == "median" and d["slow"] is False


def test_ritmo_sem_ghostfolio_nao_inventa_numero(authed_client, monkeypatch):
    """Só a renda fixa daria um ritmo menor com cara de certo."""
    class _GF:
        async def get_activities(self):
            raise RuntimeError("sem rede")

    monkeypatch.setattr("app.api.routes_performance.get_ghostfolio", lambda: _GF())
    d = authed_client.get("/api/contributions/pace").json()
    assert d["pace"] is None and d["months"] == []
    assert any("Ghostfolio" in w for w in d["warnings"])


def test_performance_avisa_com_menos_de_quatro_pontos(authed_client, monkeypatch):
    c = authed_client
    _semear_serie(c, monkeypatch, [("2026-05-11", 10_000.0, []), ("2026-05-18", 10_100.0, [])])
    d = c.get("/api/performance").json()
    assert any("quatro pontos" in w for w in d["warnings"])


def test_performance_reporta_lacuna(authed_client, monkeypatch):
    c = authed_client
    _semear_serie(c, monkeypatch, [
        ("2026-05-11", 10_000.0, []),
        ("2026-05-25", 10_500.0, []),  # pula a semana W20
    ])
    d = c.get("/api/performance").json()
    assert d["gaps"] == ["2026-W20"]
    assert any("lacuna" in w for w in d["warnings"])


def test_performance_janela_recorta_a_serie(authed_client, monkeypatch):
    c = authed_client
    _semear_serie(c, monkeypatch, [
        ("2026-05-11", 10_000.0, []),
        ("2026-05-18", 10_500.0, []),
    ])
    d = c.get("/api/performance?window=3m").json()
    assert d["window"] == "3m"
    assert isinstance(d["points"], list)


def test_performance_expoe_os_pesos_do_composto(authed_client, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.6, "FII": 0.2, "RENDA_FIXA": 0.2, "ETF": 0.0, "BDR": 0.0},
    })
    _semear_serie(c, monkeypatch, [("2026-05-11", 10_000.0, []), ("2026-05-18", 10_500.0, [])])
    d = c.get("/api/performance").json()
    assert d["composite_weights"] == {"IBOV": 0.6, "IFIX": 0.2, "CDI": 0.2}


def test_performance_requires_auth(monkeypatch, tmp_path):
    monkeypatch.setenv("APP_PASSWORD", "pw")
    monkeypatch.setenv("DB_PATH", str(tmp_path / "t.db"))
    get_settings.cache_clear(); get_db.cache_clear()
    c = TestClient(create_app(), base_url="http://testserver")
    assert c.get("/api/performance").status_code == 401
    get_settings.cache_clear(); get_db.cache_clear()


def test_plan_teto_do_aporte_para_o_piso(authed_client, _stub_cdi, monkeypatch):
    """O caso do dono: aporte 2.000, teto em 50%, faltando 9.501 no piso.

    Sem o teto, o déficit come o aporte inteiro e a bolsa fica com zero — mês após mês.
    """
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])

    r = c.post("/api/plan", json={
        "aporte": 2_000.0, "classes": ["STOCK"], "min_ticket": 10.0,
        "reserve_current": 20_499.0, "reserve_floor_share": 0.5,
    }).json()

    assert r["reserve"]["gap"] == 9_501.0
    assert r["reserve"]["directed_now"] == 1_000.0
    assert "50% do aporte" in r["fixed_income"]["note"]
    bought = next(x for x in r["ranking"] if x["ticker"] == "AAA3")
    assert bought["suggested"]["invested_exact"] == 1_000.0


def test_plan_teto_em_zero_nao_desvia_e_explica(authed_client, _stub_cdi, monkeypatch):
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])

    r = c.post("/api/plan", json={
        "aporte": 1_000.0, "classes": ["STOCK"], "min_ticket": 10.0,
        "reserve_current": 20_000.0, "reserve_floor_share": 0.0,
    }).json()

    assert r["reserve"]["directed_now"] == 0.0
    # o silêncio esconderia a decisão de não cobrir o piso
    assert "Nada para o piso da reserva" in r["fixed_income"]["note"]
    assert next(x for x in r["ranking"] if x["ticker"] == "AAA3")["suggested"]["invested_exact"] == 1_000.0


def test_plan_teto_salvo_nas_preferencias_vale_sem_o_cliente_mandar(
    authed_client, _stub_cdi, monkeypatch
):
    """PWA com JS em cache manda PlanRequest sem o campo — a preferência tem que valer."""
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
        "reserve_floor_share": 0.25,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])

    r = c.post("/api/plan", json={
        "aporte": 2_000.0, "classes": ["STOCK"], "min_ticket": 10.0, "reserve_current": 0.0,
    }).json()
    assert r["reserve"]["directed_now"] == 500.0


def test_plan_sem_teto_configurado_mantem_a_prioridade_absoluta(
    authed_client, _stub_cdi, monkeypatch
):
    """A garantia de que ninguém acorda com o plano diferente."""
    c = authed_client
    c.put("/api/preferences", json={
        "class_targets": {"STOCK": {"AAA3": 1.0}},
        "reserve_floor_amount": 30_000.0,
    })
    _stub_plan_market(monkeypatch, [_asset("AAA3", "STOCK", 10.0)])

    r = c.post("/api/plan", json={
        "aporte": 1_000.0, "classes": ["STOCK"], "min_ticket": 10.0,
        "reserve_current": 20_000.0,
    }).json()
    assert r["reserve"]["directed_now"] == 1_000.0
    # Sem corte não há nota nenhuma: as linhas já dizem quanto vai para onde, e a nota
    # existe só para o que elas não dizem — aqui, nada.
    assert r["fixed_income"]["note"] is None


def test_plan_o_patrimonio_do_alocador_e_o_da_rota_sao_o_mesmo(
    authed_client, _stub_cdi, monkeypatch
):
    """DUAS classes de bolsa disputando E renda fixa levando parte do aporte.

    É o único cenário em que a divergência morde, e o que nenhum teste cobria: enquanto o
    alocador refazia a base, ele somava só o `aporte_rv` e chegava a um patrimônio menor
    EXATAMENTE pelo que a cascata tinha mandado para a renda fixa. Com dois pretendentes,
    orçamento contra alvo encolhido é orçamento errado para os dois.
    """
    c = authed_client
    acc = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 28_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "FII": 0.2, "RENDA_FIXA": 0.3, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "FII": {"CCC11": 1.0},
                          "RENDA_FIXA": {"CDI": 1.0}},
    })
    _stub_plan_market(
        monkeypatch,
        [_asset("AAA3", "STOCK", 10.0), _asset("CCC11", "FII", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 45_000.0),
                                          ("CCC11", "FII", 17_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 10_000.0, "min_ticket": 10.0}).json()

    # patrimônio = 45.000 + 17.000 + 28.000 = 90.000; resultante = 100.000.
    # Metas fechando 100% e ninguém acima do alvo => os déficits somam o aporte:
    # 5.000 (STOCK) + 3.000 (FII) + 2.000 (RENDA_FIXA) = 10.000. Os números ficam presos.
    fi_card = r["fixed_income"]
    assert fi_card["target_amount"] == 30_000.0        # 30% de 100.000 — o que a ROTA usou
    assert fi_card["directed_now"] == 2_000.0

    aaa = next(x for x in r["ranking"] if x["ticker"] == "AAA3")["suggested"]
    ccc = next(x for x in r["ranking"] if x["ticker"] == "CCC11")["suggested"]
    assert aaa["invested_exact"] == 5_000.0            # 50% de 100.000 — o que o ALOCADOR usou
    assert ccc["invested_exact"] == 3_000.0            # 20% de 100.000
    assert r["unallocated"] == 0.0
    # o par acima é a prova: os dois motores chegaram ao mesmo patrimônio resultante
    assert abs(
        fi_card["directed_now"] + aaa["invested_exact"] + ccc["invested_exact"]
        + r["unallocated"] - 10_000.0
    ) < 0.01


def test_plan_posicao_de_renda_fixa_do_ghostfolio_nao_conta_duas_vezes(
    authed_client, _stub_cdi, monkeypatch
):
    """Um ETF no balde RENDA_FIXA já está em `portfolio.total_value`.

    Somá-lo de novo pelo valor da classe inflava o patrimônio e, com ele, o alvo em R$ de
    todo mundo. As duas grandezas são diferentes: o PESO da classe inclui a posição (para
    o peso, ela vale o que vale), o PATRIMÔNIO a conta uma vez só.
    """
    c = authed_client
    acc = _conta(c, "CDB", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 10_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.5, "RENDA_FIXA": 0.5, "FII": 0.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "RENDA_FIXA": {"CDI": 1.0}},
    })
    _stub_plan_market(
        monkeypatch,
        [_asset("AAA3", "STOCK", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 30_000.0),
                                          ("ZZZZ11", "RENDA_FIXA", 10_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()

    fi_card = r["fixed_income"]
    assert fi_card["current_value"] == 20_000.0   # a CLASSE: 10.000 da conta + 10.000 do ETF
    # patrimônio REAL = 30.000 + 10.000 + 10.000 = 50.000; resultante = 51.000.
    # Antes o ETF entrava duas vezes: 61.000, e o alvo de 50% saía 30.500.
    assert fi_card["target_amount"] == 25_500.0
    assert fi_card["gap_brl"] == 5_500.0


def test_current_by_class_usa_o_denominador_do_patrimonio_inteiro(
    authed_client, _stub_cdi, monkeypatch
):
    """O card compara com `targets_by_class`, que são frações do PATRIMÔNIO.

    Publicar os pesos do Ghostfolio — frações só da renda variável — dizia "Ações 82% /
    alvo 0%" para quem tem 32%, e escondia a renda fixa atrás de um "alvo 50%" sem barra
    nenhuma. Não era só a renda fixa sumindo: toda linha estava errada.
    """
    c = authed_client
    acc = _conta(c, "Tesouro Selic", counts_in_portfolio=True).json()
    _saldo(c, acc["id"], 20_000.0)
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.3, "FII": 0.2, "RENDA_FIXA": 0.5, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "FII": {"CCC11": 1.0},
                          "RENDA_FIXA": {"CDI": 1.0}},
    })
    _stub_plan_market(
        monkeypatch,
        [_asset("AAA3", "STOCK", 10.0), _asset("CCC11", "FII", 10.0)],
        portfolio=_carteira(monkeypatch, [("AAA3", "STOCK", 24_000.0),
                                          ("CCC11", "FII", 6_000.0)]),
    )
    r = c.post("/api/plan", json={"aporte": 1_000.0, "min_ticket": 10.0}).json()

    cur = r["current_by_class"]
    # patrimônio = 24.000 + 6.000 + 20.000 = 50.000
    assert cur["STOCK"] == pytest.approx(0.48)       # e não 0,80 (peso só da bolsa)
    assert cur["FII"] == pytest.approx(0.12)         # e não 0,20
    assert cur["RENDA_FIXA"] == pytest.approx(0.40)  # existia e não aparecia
    assert sum(cur.values()) == pytest.approx(1.0)   # o patrimônio é UM


def test_current_by_class_nao_depende_de_legacy_in_total(authed_client, monkeypatch):
    """`legacy_in_total` escolhe a base dos ALVOS EM R$, não o retrato da carteira.

    Se o card mudasse de forma com ela, a mesma carteira teria dois retratos e não daria
    para saber qual é o real — e o legado sumiria justo do lugar onde precisa ser visto.
    """
    posicoes = [("AAA3", "STOCK", 700.0), ("CCC11", "FII", 300.0)]
    c = authed_client
    c.put("/api/preferences", json={
        "targets": {"STOCK": 0.0, "FII": 1.0, "ETF": 0.0, "BDR": 0.0},
        "class_targets": {"STOCK": {"AAA3": 1.0}, "FII": {"CCC11": 1.0}},
        "legacy_in_total": True,
    })
    _stub_plan_market(monkeypatch, [_asset("CCC11", "FII", 10.0)],
                      portfolio=_carteira(monkeypatch, posicoes))
    com = c.post("/api/plan", json={"aporte": 100.0, "classes": ["FII"],
                                    "min_ticket": 10.0}).json()

    c.put("/api/preferences", json={"legacy_in_total": False})
    _stub_plan_market(monkeypatch, [_asset("CCC11", "FII", 10.0)],
                      portfolio=_carteira(monkeypatch, posicoes))
    sem = c.post("/api/plan", json={"aporte": 100.0, "classes": ["FII"],
                                    "min_ticket": 10.0}).json()

    assert com["current_by_class"] == sem["current_by_class"]
    # a classe legado continua no card, com meta 0% — é o que precisa ser desinvestido
    assert com["current_by_class"]["STOCK"] == pytest.approx(0.7)
    assert com["targets_by_class"]["STOCK"] == 0.0


def test_watchlist_respeita_o_bucket_escolhido_a_mao(authed_client, monkeypatch):
    """A watchlist alimenta as sugestões de ticker por classe na Carteira alvo.

    Sem os overrides, um ETF já marcado como renda fixa era gravado aqui como "ETF" e
    voltava sugerido na cesta errada — a interface desfazendo a decisão do usuário.
    """
    c = authed_client
    c.put("/api/labels/assignments", json={
        "subject_type": "ticker", "subject_id": "ZZZZ11", "dimension": "bucket",
        "items": [{"label_id": _bucket(c, "RENDA_FIXA")}],
    })

    async def _classify(ticker, cache, hint=None, overrides=None):
        # o que importa é o quarto argumento CHEGAR: a precedência já é testada em
        # test_classify.py, e duplicá-la aqui esconderia o que este teste prova
        assert overrides == {"ZZZZ11": "RENDA_FIXA"}
        return (overrides or {}).get(ticker) or "ETF"

    monkeypatch.setattr("app.api.routes_watchlist.classify_ticker", _classify)
    r = c.post("/api/watchlist", json={"ticker": "ZZZZ11"}).json()
    assert r["asset_class"] == "RENDA_FIXA"
