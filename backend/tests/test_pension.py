"""Previdência: curva de cota, valor, origem inferida, previstos, reajustes e fluxos.

Números sintéticos: o repositório é público, e os extratos reais ficam fora dele.
"""
from __future__ import annotations

from datetime import date

import pytest

from app.services import pension as pen


def _curva_mensal(meses=12, q0=2.0, taxa=0.01):
    """Cota que cresce `taxa` ao mês, no dia 21 de cada mês de 2025."""
    return [(date(2025, k + 1, 21), round(q0 * (1 + taxa) ** k, 6)) for k in range(meses)]


def _conta(
    balances, movements, cvm=(), retirement=None, growth_mode="auto", growth_custom=None,
    returns=None,
):
    account = {"id": 1, "name": "Teste", "retirement_date": retirement,
               "growth_mode": growth_mode, "growth_custom": growth_custom}
    fund = {"id": 10, "key": "f", "name": "Fundo", "returns": returns or {}}
    return account, [{"fund": fund, "balances": balances, "movements": movements,
                      "cvm": list(cvm), "statements": []}]


def _mov(origin, d, amount, quota=None, quotas=None, kind="contribution", **kw):
    return {"origin": origin, "kind": kind, "date": d, "quota_date": kw.get("quota_date"),
            "amount": amount, "quota": quota, "quotas": quotas,
            "aggregate": kw.get("aggregate", False), "period_start": kw.get("period_start")}


# --- curva de cota ------------------------------------------------------------------


def test_cvm_vence_o_extrato_dentro_do_intervalo_dela():
    curva = pen.build_curve(
        cvm=[(date(2025, 3, 1), 3.0), (date(2025, 3, 31), 3.1)],
        statement=[(date(2025, 3, 15), 9.9), (date(2025, 1, 1), 2.9)],
    )
    datas = [d for d, _ in curva.points]
    assert date(2025, 3, 15) not in datas  # dentro da CVM: o extrato sai
    assert date(2025, 1, 1) in datas  # fora dela: o extrato completa
    q = pen.quote_at(curva, date(2025, 3, 16))
    assert q.source == "cvm" and not q.estimated
    assert 3.0 < q.value < 3.1


def test_cota_projetada_alem_de_quatro_dias_e_estimativa():
    curva = pen.build_curve([], [(date(2025, 1, 1), 1.0)], fallback_rate=0.10)
    assert not pen.quote_at(curva, date(2025, 1, 4)).estimated
    q = pen.quote_at(curva, date(2026, 1, 1))
    assert q.estimated
    assert q.value == pytest.approx(1.10, rel=1e-6)


def test_taxa_da_propria_serie_so_com_seis_meses():
    curta = pen.build_curve([], _curva_mensal(meses=4), fallback_rate=0.05)
    assert curta.rate == 0.05  # 3 meses de série: vale a rentabilidade informada
    longa = pen.build_curve([], _curva_mensal(meses=12), fallback_rate=0.05)
    # 11 passos de 1% em 334 dias (21/jan a 21/dez), levados a 365
    assert longa.rate == pytest.approx(1.01 ** (11 * 365 / 334) - 1, rel=1e-5)  # cota em 6 casas


# --- valor e composição ------------------------------------------------------------


def _extrato_sintetico():
    """Abertura de 1.000 cotas a 2,00, aporte de 500 por mês de cada origem."""
    cotas = _curva_mensal(meses=7)
    balances = [
        {"origin": o, "date": "2025-01-21", "amount": 2000.0, "quota": 2.0, "quotas": 1000.0,
         "role": "opening"}
        for o in ("employee", "employer")
    ]
    movs = []
    for d, q in cotas[1:]:
        for o in ("employee", "employer"):
            movs.append(_mov(o, (d.replace(day=20)).isoformat(), 500.0, quota=q,
                             quotas=round(500.0 / q, 8), quota_date=d.isoformat()))
    return balances, movs, cotas


def test_valor_por_cotas_e_rendimento_separado_do_aporte():
    balances, movs, cotas = _extrato_sintetico()
    acc, funds = _conta(balances, movs)
    p = pen.prepare(acc, funds, today=date(2025, 7, 21))
    b = pen.breakdown([p], date(2025, 7, 21))
    unidades = 1000.0 + sum(500.0 / q for _, q in cotas[1:])
    assert b["by_origin"]["employee"] == pytest.approx(unidades * cotas[-1][1], abs=0.02)
    assert b["contributed"]["employee"] == 3000.0
    assert b["contributed"]["employer"] == 3000.0  # empresa é APORTE, não rendimento
    assert b["opening"]["employer"] == 2000.0
    assert b["returns"] == pytest.approx(b["value"] - 4000.0 - 6000.0, abs=0.02)


def test_sem_ancora_nao_ha_valor():
    balances, movs, _ = _extrato_sintetico()
    acc, funds = _conta(balances, movs)
    p = pen.prepare(acc, funds, today=date(2025, 7, 21))
    assert pen.breakdown([p], date(2025, 1, 1)) is None


def test_saldo_novo_reancora_o_valor():
    curva = [(date(2025, 1, 1), 1.0), (date(2025, 6, 1), 1.0)]
    balances = [
        {"origin": "employee", "date": "2025-01-01", "amount": 100.0, "quota": 1.0,
         "quotas": None, "role": "reported"},
        {"origin": "employee", "date": "2025-06-01", "amount": 150.0, "quota": 1.0,
         "quotas": None, "role": "reported"},
    ]
    acc, funds = _conta(balances, [], cvm=curva)
    p = pen.prepare(acc, funds, today=date(2025, 6, 1))
    assert pen.breakdown([p], date(2025, 6, 1))["value"] == 150.0
    assert pen.breakdown([p], date(2025, 3, 1))["value"] == 100.0


def test_fundo_sem_cota_nenhuma_anda_pela_rentabilidade_informada():
    balances = [{"origin": "employee", "date": "2025-01-01", "amount": 1000.0, "quota": None,
                 "quotas": None, "role": "reported"}]
    acc, funds = _conta(balances, [], returns={"12m": 0.10})
    p = pen.prepare(acc, funds, today=date(2026, 1, 1))
    b = pen.breakdown([p], date(2026, 1, 1))
    assert b["value"] == pytest.approx(1100.0, abs=0.01)
    assert b["estimated"]


# --- origem inferida ----------------------------------------------------------------


def test_contribuicao_sem_origem_e_rateada_pelo_saldo():
    balances = [
        {"origin": "employee", "date": "2025-06-01", "amount": 300.0, "quota": 1.0},
        {"origin": "employer", "date": "2025-06-01", "amount": 100.0, "quota": 1.0},
    ]
    out = pen.split_unknown([_mov("unknown", "2025-05-20", 40.0)], balances)
    assert {m["origin"]: m["amount"] for m in out} == {"employee": 30.0, "employer": 10.0}
    assert all(m["inferred"] for m in out)
    assert sum(m["amount"] for m in out) == 40.0


def test_rateio_fecha_no_centavo():
    balances = [
        {"origin": "employee", "date": "2025-06-01", "amount": 1.0},
        {"origin": "employer", "date": "2025-06-01", "amount": 1.0},
    ]
    out = pen.split_unknown([_mov("unknown", "2025-05-20", 41.99)], balances)
    assert round(sum(m["amount"] for m in out), 2) == 41.99


def test_saldo_so_de_uma_origem_leva_tudo_para_ela():
    balances = [
        {"origin": "employee", "date": "2025-06-01", "amount": 300.0},
        {"origin": "employer", "date": "2025-06-01", "amount": 0.0},
    ]
    out = pen.split_unknown([_mov("unknown", "2025-05-20", 27.0)], balances)
    assert len(out) == 1 and out[0]["origin"] == "employee" and out[0]["inferred"]


def test_sem_saldo_por_origem_fica_nao_informado():
    balances = [{"origin": "unknown", "date": "2025-06-01", "amount": 500.0}]
    out = pen.split_unknown([_mov("unknown", "2025-05-20", 25.0)], balances)
    assert out[0]["origin"] == "unknown" and not out[0].get("inferred")


# --- previstos ----------------------------------------------------------------------


def test_aporte_previsto_no_dia_tipico_ate_hoje():
    movs = [_mov("employee", f"2025-0{m}-20", 100.0) for m in range(1, 7)]
    prev = pen.projected_contributions(movs, data_until=date(2025, 6, 30), today=date(2025, 9, 5))
    assert [m["date"] for m in prev] == ["2025-07-20", "2025-08-20"]
    assert all(m["projected"] and m["amount"] == 100.0 for m in prev)


def test_quem_parou_de_contribuir_nao_ganha_previsto():
    movs = [_mov("employee", f"2025-0{m}-20", 100.0) for m in range(1, 4)]
    assert pen.projected_contributions(movs, date(2025, 8, 1), date(2025, 9, 30)) == []


def test_previsto_nao_passa_da_aposentadoria():
    movs = [_mov("employee", f"2025-0{m}-20", 100.0) for m in range(1, 7)]
    prev = pen.projected_contributions(
        movs, date(2025, 6, 30), date(2025, 12, 31), retirement=date(2025, 8, 1)
    )
    assert [m["date"] for m in prev] == ["2025-07-20"]


def test_previsto_entra_no_valor_e_no_fluxo_e_nao_mexe_no_retorno():
    """Cota parada: tudo que o valor ganha é aporte, previsto ou não."""
    curva = [(date(2025, 1, 1), 1.0), (date(2025, 12, 31), 1.0)]
    balances = [{"origin": "employee", "date": "2025-01-01", "amount": 1000.0, "quota": 1.0,
                 "quotas": 1000.0, "role": "opening"}]
    movs = [_mov("employee", f"2025-0{m}-20", 100.0, quota=1.0, quotas=100.0)
            for m in range(2, 6)]
    acc, funds = _conta(balances, movs, cvm=curva)
    funds[0]["statements"] = [{"period_end": "2025-05-31"}]
    p = pen.prepare(acc, funds, today=date(2025, 8, 25))
    b = pen.breakdown([p], date(2025, 8, 25))
    assert b["value"] == pytest.approx(1000 + 4 * 100 + 3 * 100, abs=0.01)
    assert b["returns"] == pytest.approx(0.0, abs=0.01)
    assert b["estimated"]


# --- fluxos -------------------------------------------------------------------------


def test_primeira_ancora_vira_aporte_e_o_que_veio_antes_nao_e_fluxo():
    balances = [{"origin": "employee", "date": "2025-06-01", "amount": 1000.0, "quota": 1.0}]
    movs = [
        _mov("employee", "2025-05-20", 50.0),  # antes da âncora: já está dentro dela
        _mov("employee", "2025-06-20", 50.0),
        _mov("employee", "2025-06-25", -3.0, kind="fee"),  # taxa: custo, não fluxo
    ]
    acc, funds = _conta(balances, movs)
    p = pen.prepare(acc, funds, today=date(2025, 6, 30))
    fl = pen.flows([p])
    assert [(f["date"], f["amount"]) for f in fl] == [("2025-06-01", 1000.0), ("2025-06-20", 50.0)]


# --- reajustes e crescimento --------------------------------------------------------


def _ipca(valor=0.4, de=(2023, 1), ate=(2026, 12)):
    out, (y, m) = {}, de
    while (y, m) <= ate:
        out[f"{y:04d}-{m:02d}"] = valor
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def _serie(valores, inicio=(2024, 1)):
    y, m = inicio
    out = []
    for v in valores:
        for o in ("employee", "employer"):
            out.append({**_mov(o, f"{y:04d}-{m:02d}-20", v), "fund_id": 1})
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def test_reajuste_comparado_com_o_ipca():
    rs = pen.reajustes(_serie([100.0] * 11 + [108.0]), _ipca(0.4))
    assert len(rs) == 1
    r = rs[0]
    assert r["month"] == "2024-12" and r["before"] == 200.0 and r["after"] == 216.0
    assert r["pct"] == pytest.approx(0.08)
    assert r["ipca_12m"] == pytest.approx(1.004 ** 12 - 1, abs=1e-6)
    assert r["real"] == pytest.approx(1.08 / 1.004 ** 12 - 1, abs=1e-6)
    assert not r["rate_change"]


def test_degraus_proximos_sao_um_reajuste_e_salto_grande_e_mudanca_de_percentual():
    rs = pen.reajustes(_serie([20.0] * 3 + [26.0] + [27.0] * 7), _ipca())
    assert len(rs) == 1
    assert rs[0]["before"] == pytest.approx(40.0) and rs[0]["after"] == pytest.approx(54.0)
    assert rs[0]["rate_change"]


def test_um_reajuste_so_nao_vira_crescimento_na_projecao():
    g = pen.growth({"growth_mode": "auto"}, _serie([100.0] * 11 + [108.0]), _ipca(0.4))
    assert g["inferred"] is not None and g["inferred"] > 0
    assert g["used"] == 0.0
    assert "1 reajuste" in g["reason"]


def test_dois_reajustes_liberam_o_inferido():
    valores = [100.0] * 12 + [108.0] * 12 + [116.64]
    g = pen.growth({"growth_mode": "auto"}, _serie(valores), _ipca(0.4))
    assert g["used"] == g["inferred"]
    real_ano = 1.08 / 1.004 ** 12 - 1
    assert g["used"] == pytest.approx(real_ano, abs=0.003)


def test_mudanca_de_percentual_nao_conta_como_crescimento():
    g = pen.growth({"growth_mode": "auto"}, _serie([100.0] * 12 + [200.0] * 13), _ipca(0.0))
    assert g["inferred"] == pytest.approx(0.0, abs=1e-6)


def test_modo_escolhido_vence_o_automatico():
    serie = _serie([100.0] * 12 + [108.0] * 12 + [116.64])
    assert pen.growth({"growth_mode": "zero"}, serie, _ipca())["used"] == 0.0
    g = pen.growth({"growth_mode": "custom", "growth_custom": 0.015}, serie, _ipca())
    assert g["used"] == 0.015


def test_mes_quebrado_no_comeco_nao_e_reajuste():
    """O plano que começa no meio do mês cobra só os dias corridos no 1º aporte."""
    assert pen.reajustes(_serie([84.0] + [100.0] * 11), _ipca()) == []


def test_crescimento_inferido_e_a_media_real_dos_reajustes():
    """Dois reajustes de 8% com IPCA de ~5%: ~3% real ao ano, e não o que as pontas da
    série dariam (dois reajustes divididos por só 21 meses de inflação)."""
    valores = [84.0] + [100.0] * 9 + [108.0] * 12 + [116.64]
    g = pen.growth({"growth_mode": "auto"}, _serie(valores), _ipca(0.4))
    real = 1.08 / 1.004 ** 12 - 1
    assert g["used"] == pytest.approx(real, abs=1e-6)
    pontas = (1.1664 / 1.004 ** 21) ** (12 / 21) - 1
    assert g["used"] < pontas - 0.01


# --- escada do percentual -------------------------------------------------------------


def _conta_escada(valores_nov, rate=3.0, since="2025-11", cap=8.0, step=1.0):
    """Aporte de 20 por origem de fev a out/2025 e `valores_nov` em novembro."""
    acc, funds = _conta(
        [{"origin": o, "date": "2025-01-21", "amount": 2000.0, "quota": 2.0,
          "quotas": 1000.0, "role": "opening"} for o in ("employee", "employer")],
        [_mov(o, f"2025-{m:02d}-19", 20.0 if m < 11 else valores_nov)
         for m in range(2, 12) for o in ("employee", "employer")],
        cvm=_curva_mensal(meses=12),
    )
    acc.update(ladder_rate=rate, ladder_since=since, ladder_step=step, ladder_cap=cap)
    return acc, funds


def test_degrau_que_o_extrato_ainda_nao_mostra_escala_o_previsto():
    """Subiu para 3% em novembro, mas o aporte de novembro ainda saiu a 2%."""
    acc, funds = _conta_escada(20.0)
    p = pen.prepare(acc, funds, today=date(2026, 1, 25))
    previstos = [m for m in p.movements if m.get("projected")]
    assert {m["amount"] for m in previstos} == {30.0}
    assert len(previstos) == 4  # dez e jan, das duas origens
    assert pen.monthly_level(p) == {"employee": 30.0, "employer": 30.0, "unknown": 0.0}
    lad = pen.ladder_summary(p, date(2026, 1, 25))
    assert (lad["now"], lad["data_rate"], lad["data_month"]) == (3.0, 2.0, "2025-11")
    assert lad["steps"][0] == {"month": "2026-11", "rate": 4.0}
    assert lad["steps"][-1] == {"month": "2030-11", "rate": 8.0}


def test_degrau_que_ja_aparece_no_extrato_nao_escala_de_novo():
    acc, funds = _conta_escada(30.0)
    p = pen.prepare(acc, funds, today=date(2026, 1, 25))
    assert {m["amount"] for m in p.movements if m.get("projected")} == {30.0}
    assert pen.ladder_summary(p, date(2026, 1, 25))["data_rate"] == 3.0


def test_previsto_sobe_no_degrau_seguinte():
    acc, funds = _conta_escada(30.0)
    p = pen.prepare(acc, funds, today=date(2026, 12, 25))
    novembro = [m for m in p.movements if m.get("projected") and m["date"] >= "2026-11"]
    assert {m["amount"] for m in novembro} == {40.0}


def test_degrau_pequeno_da_escada_e_mudanca_de_percentual_e_reajuste_nao():
    """De 7% para 8% é +14%, abaixo do corte de 20%: só a escada o reconhece. Um reajuste
    de salário de 8% em maio, longe do mês do degrau, segue reajuste."""
    acc = {"ladder_rate": 8.0, "ladder_since": "2025-11", "ladder_step": 1.0, "ladder_cap": 8.0}
    valores = [70.0] * 4 + [75.6] * 6 + [86.4] * 3  # jan/25; mai +8%; nov 7%→8%
    rs = pen.reajustes(_serie(valores, inicio=(2025, 1)), _ipca(), acc)
    assert [(r["month"], r["rate_change"]) for r in rs] == [("2025-05", False), ("2025-11", True)]


def test_conta_no_teto_nao_tem_degrau():
    acc, funds = _conta_escada(20.0, rate=8.0, cap=8.0, since="2024-11")
    p = pen.prepare(acc, funds, today=date(2026, 1, 25))
    lad = pen.ladder_summary(p, date(2026, 1, 25))
    assert lad["steps"] == [] and lad["data_rate"] == 8.0
    assert {m["amount"] for m in p.movements if m.get("projected")} == {20.0}


# --- histórico ----------------------------------------------------------------------


def test_historico_por_fim_de_mes_desde_a_primeira_ancora():
    balances, movs, _ = _extrato_sintetico()
    acc, funds = _conta(balances, movs)
    p = pen.prepare(acc, funds, today=date(2025, 4, 10))
    pts = pen.history([p], date(2025, 4, 10))
    assert [x["date"] for x in pts] == [
        "2025-01-21", "2025-01-31", "2025-02-28", "2025-03-31", "2025-04-10",
    ]
    assert pts[0]["contributed"]["employee"] == 0.0
    assert pts[-1]["contributed"]["employee"] == 1000.0  # fev e mar; o de abril é dia 21
    assert pts[-1]["by_account"] == {"1": pts[-1]["value"]}
    aportes = pen.monthly_contributions([p])
    assert aportes[0]["by_account"] == {"1": aportes[0]["by_origin"]["employee"] * 2}


def test_ir_do_ano_soma_so_o_participante():
    movs = [_mov("employee", "2025-03-20", 100.0), _mov("employer", "2025-03-20", 100.0),
            _mov("employee", "2024-12-20", 100.0)]
    balances = [{"origin": "employee", "date": "2024-12-01", "amount": 0.0, "quota": 1.0}]
    acc, funds = _conta(balances, movs)
    p = pen.prepare(acc, funds, today=date(2025, 3, 31))
    assert pen.tax_year([p], 2025) == {"year": 2025, "employee": 100.0, "inferred": 0.0}


def test_origem_que_comeca_depois_da_abertura_parte_de_zero():
    """A empresa passa a casar depois da abertura, que só listava o participante."""
    curva = [(date(2025, 1, 1), 1.0), (date(2025, 12, 31), 1.0)]
    balances = [{"origin": "employee", "date": "2025-01-01", "amount": 1000.0, "quota": 1.0,
                 "quotas": 1000.0, "role": "opening"}]
    movs = [_mov("employer", "2025-03-20", 100.0, quota=1.0, quotas=100.0)]
    acc, funds = _conta(balances, movs, cvm=curva)
    p = pen.prepare(acc, funds, today=date(2025, 3, 31))
    b = pen.breakdown([p], date(2025, 3, 31))
    assert b["by_origin"]["employer"] == 100.0
    assert b["contributed"]["employer"] == 100.0 and b["returns"] == 0.0
