"""Testes da lógica pura de renda fixa (saldo, dias úteis, rendimento)."""
from __future__ import annotations

from datetime import date

import pytest

from app.cache.store import Cache
from app.clients.sgs_bcb import SgsClient
from app.services import fixed_income as fi


def test_business_days_excludes_weekend_and_holiday():
    # 02/06/2025 (seg) -> 09/06/2025 (seg): ter,qua,qui,sex,seg = 5 dias úteis (sem feriado)
    assert fi.business_days_between(date(2025, 6, 2), date(2025, 6, 9)) == 5
    # sex -> seg = só a seg
    assert fi.business_days_between(date(2025, 6, 6), date(2025, 6, 9)) == 1
    # intervalo vazio/invertido
    assert fi.business_days_between(date(2025, 6, 9), date(2025, 6, 9)) == 0
    # feriado no meio: 01/05/2025 (qui, Dia do Trabalho) não conta
    assert fi.business_days_between(date(2025, 4, 30), date(2025, 5, 2)) == 1  # só 02/05 (sex)


def test_annualized_return_basic():
    res = fi.annualized_return(10_000.0, 10_105.0, 21)  # +1,05% em ~1 mês de pregão
    assert res is not None
    assert abs(res["gain"] - 105.0) < 1e-6
    # (1.0105)^(252/21) - 1 ≈ 0.1335
    assert abs(res["annualized"] - 0.1335) < 0.005


def test_annualized_return_guards():
    assert fi.annualized_return(0.0, 100.0, 21) is None       # sem principal
    assert fi.annualized_return(1000.0, 1100.0, 0) is None     # sem dias úteis


def test_current_balance_with_deposits_after_last_balance():
    entries = [
        {"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2025-02-03"},
        {"id": 2, "kind": "deposit", "amount": 200.0, "entry_date": "2025-02-10"},
        {"id": 3, "kind": "withdrawal", "amount": 100.0, "entry_date": "2025-02-12"},
    ]
    assert fi.current_balance(entries) == 10_100.0


def test_last_yield_treats_midperiod_deposit_as_principal():
    entries = [
        {"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2025-01-02"},
        {"id": 2, "kind": "deposit", "amount": 500.0, "entry_date": "2025-01-15"},
        {"id": 3, "kind": "balance", "amount": 11_000.0, "entry_date": "2025-02-03"},
    ]
    ly = fi.last_yield(entries)
    assert ly is not None
    assert ly["principal_after_flows"] == 10_500.0  # aporte entra como principal, não como rendimento
    assert ly["gain"] == 500.0                  # 11000 - 10500
    assert ly["annualized"] is not None and ly["annualized"] > 0


def test_last_yield_needs_a_baseline():
    # um único saldo SEM nenhum aporte anterior não tem base para calcular
    entries = [{"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2025-01-02"}]
    assert fi.last_yield(entries) is None


def test_last_yield_from_deposit_baseline():
    # 1 aporte + 1 atualização de saldo (datas diferentes) DEVE calcular
    entries = [
        {"id": 1, "kind": "deposit", "amount": 10_000.0, "entry_date": "2026-06-01"},
        {"id": 2, "kind": "balance", "amount": 10_128.41, "entry_date": "2026-06-25"},
    ]
    ly = fi.last_yield(entries)
    assert ly is not None
    assert ly["principal_after_flows"] == 10_000.0
    assert abs(ly["gain"] - 128.41) < 1e-6
    assert ly["annualized"] is not None and ly["annualized"] > 0


def test_last_yield_deposit_same_day_as_balance_is_none():
    # aporte e saldo no mesmo dia => 0 dias úteis => sem taxa
    entries = [
        {"id": 1, "kind": "deposit", "amount": 10_000.0, "entry_date": "2026-06-25"},
        {"id": 2, "kind": "balance", "amount": 10_005.0, "entry_date": "2026-06-25"},
    ]
    assert fi.last_yield(entries) is None


def test_pct_of_cdi():
    assert fi.pct_of_cdi(0.14, 0.14) == 1.0
    assert fi.pct_of_cdi(0.07, 0.14) == 0.5
    assert fi.pct_of_cdi(None, 0.14) is None
    assert fi.pct_of_cdi(0.14, None) is None


async def test_sgs_cdi_annual_from_cache():
    """Anualização do CDI diário sem rede (valor pré-populado no cache)."""
    cache = Cache()
    cache.set("sgs:12", 0.052531, 3600)  # CDI %/dia (valor real verificado ~14,15% a.a.)
    sgs = SgsClient(cache)
    cdi = await sgs.cdi_annual()
    assert cdi is not None and abs(cdi - 0.1415) < 0.002


def test_dietz_resgate_no_meio_nao_infla_taxa():
    """Cenário da auditoria: 10k aportados em jan, 5k resgatados em nov, saldo 5.600 em
    dez. O método antigo dava ~13,9% a.a. (dividia o ganho por 5.000, como se os 10k
    nunca tivessem rendido); o Modified Dietz pondera o resgate pelo tempo."""
    entries = [
        {"id": 1, "kind": "deposit", "amount": 10_000.0, "entry_date": "2026-01-02"},
        {"id": 2, "kind": "withdrawal", "amount": 5_000.0, "entry_date": "2026-11-03"},
        {"id": 3, "kind": "balance", "amount": 5_600.0, "entry_date": "2026-12-01"},
    ]
    res = fi.last_yield(entries)
    assert res is not None and res["annualized"] is not None
    assert res["gain"] == 600.0
    assert res["annualized"] < 0.10  # antigo: ~0.139
    assert res["annualized"] > 0.04


def test_dietz_um_aporte_um_saldo_continua_exato():
    """O caso simples (1 aporte + 1 saldo) não muda com o Dietz: peso do aporte = 1."""
    entries = [
        {"id": 1, "kind": "deposit", "amount": 10_000.0, "entry_date": "2026-01-02"},
        {"id": 2, "kind": "balance", "amount": 10_100.0, "entry_date": "2026-02-02"},
    ]
    res = fi.last_yield(entries)
    assert res is not None
    assert abs(res["period_return"] - 0.01) < 1e-9


def test_history_yield_encadeia_todo_o_historico():
    """Três janelas rendendo exatamente 1% cada: o histórico é (1.01)³ − 1, não a última."""
    entries = [
        {"id": 1, "kind": "balance", "amount": 10_000.00, "entry_date": "2026-01-02"},
        {"id": 2, "kind": "balance", "amount": 10_100.00, "entry_date": "2026-02-02"},
        {"id": 3, "kind": "balance", "amount": 10_201.00, "entry_date": "2026-03-02"},
        {"id": 4, "kind": "balance", "amount": 10_303.01, "entry_date": "2026-04-02"},
    ]
    hy = fi.history_yield(entries)
    assert hy is not None
    assert abs(hy["period_return"] - (1.01**3 - 1)) < 1e-6
    assert hy["gain"] == 303.01
    assert hy["from_date"] == "2026-01-02" and hy["to_date"] == "2026-04-02"
    # a última janela sozinha vê só 1% — o histórico vê os três
    assert fi.last_yield(entries)["period_return"] < hy["period_return"]


def test_history_yield_ignora_aportes_e_resgates_na_taxa():
    """Duas contas com o MESMO rendimento e fluxos diferentes têm a mesma taxa (é o ponto
    do retorno tempo-ponderado). O `gain` em reais, esse sim, difere."""
    base = [
        {"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2026-01-02"},
        {"id": 2, "kind": "balance", "amount": 10_100.0, "entry_date": "2026-02-02"},
        {"id": 3, "kind": "balance", "amount": 10_201.0, "entry_date": "2026-03-02"},
    ]
    # mesma trajetória de taxa (+1% ao mês), mas com R$5.000 aportados no meio
    com_aporte = [
        {"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2026-01-02"},
        {"id": 2, "kind": "balance", "amount": 10_100.0, "entry_date": "2026-02-02"},
        {"id": 3, "kind": "deposit", "amount": 5_000.0, "entry_date": "2026-02-02"},
        {"id": 4, "kind": "balance", "amount": 15_251.0, "entry_date": "2026-03-02"},  # +1%
    ]
    a, b = fi.history_yield(base), fi.history_yield(com_aporte)
    assert abs(a["annualized"] - b["annualized"]) < 1e-4
    assert a["gain"] == 201.0 and b["gain"] == 251.0


def test_history_yield_dilui_ruido_da_ultima_janela():
    """Caso real que motivou a mudança: um resgate com IR retido deixa a última janela
    (2 dias úteis) em −2,5% a.a.; o histórico inteiro segue mostrando o rendimento real."""
    entries = [
        {"id": 1, "kind": "deposit", "amount": 10_000.00, "entry_date": "2026-05-27"},
        {"id": 2, "kind": "balance", "amount": 10_173.19, "entry_date": "2026-07-06"},
        {"id": 3, "kind": "balance", "amount": 10_198.87, "entry_date": "2026-07-10"},
        {"id": 4, "kind": "balance", "amount": 10_211.73, "entry_date": "2026-07-14"},
        {"id": 5, "kind": "balance", "amount": 10_250.41, "entry_date": "2026-07-22"},
        {"id": 6, "kind": "balance", "amount": 10_269.81, "entry_date": "2026-07-25"},
        {"id": 7, "kind": "withdrawal", "amount": 1_400.00, "entry_date": "2026-07-28"},
        {"id": 8, "kind": "balance", "amount": 8_867.76, "entry_date": "2026-07-28"},
    ]
    assert fi.last_yield(entries)["annualized"] < 0          # a janela curta acusa prejuízo
    hy = fi.history_yield(entries)
    assert 0.15 < hy["annualized"] < 0.18                     # o histórico, ~16,8% a.a.
    assert hy["gain"] == 267.76                               # 8.867,76 − 10.000 + 1.400
    assert hy["business_days"] == 43


def test_fluxo_no_mesmo_dia_do_saldo_anterior_nao_vira_rendimento():
    """Regressão: a fronteira do sub-período é POSICIONAL, não por data. Um aporte lançado
    depois do saldo, no mesmo dia, entrava no saldo final mas ficava fora dos fluxos —
    R$5.000 de dinheiro novo viravam 'rendimento' (a taxa ia a ~10.000% a.a.)."""
    entries = [
        {"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2026-07-01"},
        {"id": 2, "kind": "deposit", "amount": 5_000.0, "entry_date": "2026-07-01"},
        {"id": 3, "kind": "balance", "amount": 15_060.0, "entry_date": "2026-07-31"},
    ]
    ly = fi.last_yield(entries)
    assert ly["gain"] == 60.0
    assert ly["annualized"] < 0.10
    assert fi.history_yield(entries)["gain"] == 60.0


def test_resgate_no_mesmo_dia_lancado_apos_o_saldo_sai_do_saldo_atual():
    """Regressão: quem atualiza o saldo de manhã e resgata à tarde lança os dois no mesmo
    dia. Comparando só datas, o resgate era descartado e o saldo ficava superestimado."""
    entries = [
        {"id": 1, "kind": "balance", "amount": 10_000.0, "entry_date": "2026-07-28"},
        {"id": 2, "kind": "withdrawal", "amount": 1_400.0, "entry_date": "2026-07-28"},
    ]
    assert fi.current_balance(entries) == 8_600.0
    # e na ordem inversa (resgate primeiro, saldo já líquido) o saldo manda
    invertido = [
        {"id": 1, "kind": "withdrawal", "amount": 1_400.0, "entry_date": "2026-07-28"},
        {"id": 2, "kind": "balance", "amount": 8_600.0, "entry_date": "2026-07-28"},
    ]
    assert fi.current_balance(invertido) == 8_600.0


def test_history_yield_sem_saldo_ou_sem_dias_uteis():
    assert fi.history_yield([]) is None
    assert fi.history_yield([{"id": 1, "kind": "deposit", "amount": 100.0, "entry_date": "2026-07-01"}]) is None
    # saldo único sem aporte anterior: não há sub-período
    assert fi.history_yield([{"id": 1, "kind": "balance", "amount": 100.0, "entry_date": "2026-07-01"}]) is None


def test_pct_of_cdi_nao_reporta_taxa_negativa():
    """'−18% do CDI' se lia como rendimento; a conta tinha encolhido. Omitir é mais honesto."""
    assert fi.pct_of_cdi(-0.0248, 0.138) is None
    assert fi.pct_of_cdi(0.0, 0.138) == 0.0


def test_feriados_gerados_batem_com_a_lista_curada_2024_2027():
    """Golden test: o gerador algorítmico reproduz exatamente a antiga lista curada
    (2024–2027) — e segue funcionando em 2028+ sem manutenção anual."""
    from datetime import date

    from app.data.holidays_b3 import B3_HOLIDAYS, b3_holidays_for_year

    curado = {
        2024: {(1, 1), (2, 12), (2, 13), (3, 29), (4, 21), (5, 1), (5, 30), (9, 7),
               (10, 12), (11, 2), (11, 15), (11, 20), (12, 24), (12, 25), (12, 31)},
        2025: {(1, 1), (3, 3), (3, 4), (4, 18), (4, 21), (5, 1), (6, 19), (9, 7),
               (10, 12), (11, 2), (11, 15), (11, 20), (12, 24), (12, 25), (12, 31)},
        2026: {(1, 1), (2, 16), (2, 17), (4, 3), (4, 21), (5, 1), (6, 4), (9, 7),
               (10, 12), (11, 2), (11, 15), (11, 20), (12, 24), (12, 25), (12, 31)},
        2027: {(1, 1), (2, 8), (2, 9), (3, 26), (4, 21), (5, 1), (5, 27), (9, 7),
               (10, 12), (11, 2), (11, 15), (11, 20), (12, 24), (12, 25), (12, 31)},
    }
    for year, mmdd in curado.items():
        gerado = {(d.month, d.day) for d in b3_holidays_for_year(year)}
        assert gerado == mmdd, f"divergência em {year}"
    # 2028+ coberto (era o ponto cego): Sexta-feira Santa de 2028 = 14/04
    assert date(2028, 4, 14) in B3_HOLIDAYS
    assert date(2030, 1, 1) in B3_HOLIDAYS


# --- o que conta na carteira e o que satisfaz o piso ---------------------------------

def test_conta_so_entra_na_carteira_marcada_e_como_investimento():
    from app.services import fixed_income as fi

    marcada = {"counts_in_portfolio": 1, "purpose": "investment"}
    assert fi.counts_in_portfolio(marcada) is True
    # earmarked vence a marcação: a provisão do IR não é patrimônio investível
    assert fi.counts_in_portfolio({"counts_in_portfolio": 1, "purpose": "earmarked"}) is False
    assert fi.counts_in_portfolio({"counts_in_portfolio": 0, "purpose": "investment"}) is False
    # linha antiga (pré-v7), sem as colunas preenchidas
    assert fi.counts_in_portfolio({}) is False


def test_so_liquidez_imediata_satisfaz_o_piso():
    from app.services import fixed_income as fi

    assert fi.is_immediately_liquid({"liquidity": "immediate"}) is True
    for travada in ("scheduled", "locked", "unknown"):
        assert fi.is_immediately_liquid({"liquidity": travada}) is False
    assert fi.is_immediately_liquid({}) is False


# --- saldo estimado entre atualizações (captura de domingo) ---


_ID = iter(range(1, 10_000))


def _ev(kind, amount, d):
    return {"id": next(_ID), "kind": kind, "amount": amount, "entry_date": d}


def _historico_a_12(ate="2026-05-06", inicio="2026-04-01", saldo0=10_000.0):
    """Dois saldos que dão exatamente 12% a.a. em base 252 entre `inicio` e `ate`."""
    bd = fi.business_days_between(date.fromisoformat(inicio), date.fromisoformat(ate))
    s1 = round(saldo0 * 1.12 ** (bd / 252), 2)
    return [_ev("balance", saldo0, inicio), _ev("balance", s1, ate)], s1


def test_saldo_de_quarta_e_projetado_ate_domingo_pela_taxa_da_conta():
    entries, ultimo = _historico_a_12()
    est = fi.estimate_balance(entries, date(2026, 5, 17))  # qua 06/05 -> dom 17/05
    assert est["estimated"] is True
    assert est["business_days"] == 7
    assert est["rate_annual"] == pytest.approx(0.12, abs=1e-4)
    assert est["launched_balance"] == ultimo
    assert est["balance"] == pytest.approx(ultimo * 1.12 ** (7 / 252), abs=0.02)


def test_saldo_lancado_no_proprio_domingo_nao_e_estimado():
    entries, ultimo = _historico_a_12(ate="2026-05-17")
    est = fi.estimate_balance(entries, date(2026, 5, 17))
    assert est["estimated"] is False and est["balance"] == ultimo


def test_historico_curto_nao_projeta():
    """Menos de um mês de pregão: a taxa é refém de quando o saldo foi lançado."""
    entries, ultimo = _historico_a_12(inicio="2026-04-22")
    est = fi.estimate_balance(entries, date(2026, 5, 17))
    assert est["estimated"] is False and est["balance"] == ultimo


def test_taxa_negativa_nao_projeta_perda():
    entries = [_ev("balance", 10_000.0, "2026-03-02"), _ev("balance", 9_900.0, "2026-05-06")]
    assert fi.estimate_balance(entries, date(2026, 5, 17))["estimated"] is False


def test_conta_esquecida_por_mais_de_tres_meses_nao_rende_imaginario():
    entries, ultimo = _historico_a_12()
    est = fi.estimate_balance(entries, date(2026, 9, 20))
    assert est["business_days"] > fi.MAX_PROJECTION_BD
    assert est["estimated"] is False and est["balance"] == ultimo


def test_aporte_depois_do_saldo_rende_da_data_dele():
    entries, ultimo = _historico_a_12()
    entries.append(_ev("deposit", 1_000.0, "2026-05-13"))  # qua: rende qui e sex
    est = fi.estimate_balance(entries, date(2026, 5, 17))
    d = 1.12 ** (1 / 252) - 1
    esperado = ultimo * (1 + d) ** 7 + 1_000.0 * (1 + d) ** 2
    assert est["launched_balance"] == pytest.approx(ultimo + 1_000.0, abs=0.01)
    assert est["balance"] == pytest.approx(esperado, abs=0.02)


def test_fluxo_no_dia_do_fechamento_nao_rende():
    entries, ultimo = _historico_a_12()
    entries.append(_ev("deposit", 1_000.0, "2026-05-17"))
    est = fi.estimate_balance(entries, date(2026, 5, 17))
    assert est["balance"] == pytest.approx(ultimo * 1.12 ** (7 / 252) + 1_000.0, abs=0.02)


def test_conta_sem_saldo_lancado_nao_estima():
    est = fi.estimate_balance([_ev("deposit", 1_000.0, "2026-05-06")], date(2026, 5, 17))
    assert est["estimated"] is False and est["balance"] == 1_000.0


# --- último mês / último ano ------------------------------------------------------------


def test_minus_months_cai_no_ultimo_dia_do_mes_curto():
    assert fi._minus_months(date(2026, 3, 31), 1) == date(2026, 2, 28)
    assert fi._minus_months(date(2028, 2, 29), 12) == date(2027, 2, 28)
    assert fi._minus_months(date(2026, 1, 15), 1) == date(2025, 12, 15)
    assert fi._minus_months(date(2026, 12, 10), 12) == date(2025, 12, 10)


def _rg(entries, months, today=None):
    """`recent_gain` com hoje = o último saldo (a conta em dia), salvo quando o teste diz."""
    if today is None:
        today = max(date.fromisoformat(e["entry_date"]) for e in entries if e["kind"] == "balance")
    return fi.recent_gain(entries, months, today)


def test_ultimo_mes_abre_no_saldo_lancado_mais_proximo_do_corte():
    """Corte em 10/11: o saldo de 07/11 (3 dias antes) abre a janela, não o de 14/11 (4 depois)."""
    entries = [
        _ev("balance", 10_000.0, "2026-10-31"),
        _ev("balance", 10_020.0, "2026-11-07"),
        _ev("balance", 10_040.0, "2026-11-14"),
        _ev("balance", 10_100.0, "2026-12-10"),
    ]
    assert _rg(entries, 1) == {"gain": 80.0, "estimated": False}


def test_ultimo_mes_nao_volta_ate_um_saldo_distante_antes_do_corte():
    """O caso real que mudou a regra: saldos em 30/10 e 11/11, corte em 10/11. Abrir no
    último saldo ANTES do corte dava 41 dias chamados de "último mês"."""
    entries = [
        _ev("balance", 10_000.0, "2026-10-30"),
        _ev("balance", 10_040.0, "2026-11-11"),
        _ev("balance", 10_140.0, "2026-12-10"),
    ]
    assert _rg(entries, 1) == {"gain": 100.0, "estimated": False}


def test_historico_que_quase_cobre_o_periodo_nao_responde_por_ele():
    """Começar um dia depois do corte não basta, por mais perto que esteja."""
    entries = [
        _ev("balance", 10_000.0, "2025-12-11"),
        _ev("balance", 11_000.0, "2026-12-10"),
    ]
    assert _rg(entries, 12) is None


def test_ultimo_mes_nao_conta_aporte_como_ganho_nem_resgate_como_perda():
    entries = [
        _ev("balance", 10_000.0, "2026-11-07"),
        _ev("deposit", 2_000.0, "2026-11-20"),
        _ev("balance", 12_050.0, "2026-11-28"),
        _ev("withdrawal", 3_000.0, "2026-12-02"),
        _ev("balance", 9_080.0, "2026-12-10"),
    ]
    assert _rg(entries, 1)["gain"] == 80.0


def test_historico_mais_curto_que_o_periodo_nao_tem_numero():
    entries = [
        _ev("balance", 10_000.0, "2026-11-20"),
        _ev("balance", 10_050.0, "2026-12-10"),
    ]
    assert _rg(entries, 1) is None
    assert _rg(entries, 12) is None
    assert fi.recent_gain([], 1, date(2026, 12, 10)) is None


def test_saldos_no_mesmo_dia_com_resgate_entre_eles_nao_somem_da_janela():
    """O sub-período sem dia útil fica fora da taxa (`_dietz`), mas o caixa dele conta."""
    entries = [
        _ev("balance", 10_000.0, "2026-11-07"),
        _ev("balance", 10_060.0, "2026-12-01"),
        _ev("withdrawal", 1_000.0, "2026-12-01"),
        _ev("balance", 9_065.0, "2026-12-01"),
        _ev("balance", 9_080.0, "2026-12-10"),
    ]
    assert _rg(entries, 1)["gain"] == 80.0


def test_conta_aberta_por_aporte_antes_do_corte_abre_no_capital_zero():
    """03/11 e 17/11 estão a 7 dias do corte (10/11): no empate, abre no mais antigo."""
    entries = [
        _ev("deposit", 10_000.0, "2026-11-03"),
        _ev("balance", 10_030.0, "2026-11-17"),
        _ev("balance", 10_090.0, "2026-12-10"),
    ]
    assert _rg(entries, 1) == {"gain": 90.0, "estimated": False}


def test_janela_que_cobre_o_historico_inteiro_bate_com_o_ganho_acumulado():
    entries = [
        _ev("deposit", 5_000.0, "2025-11-03"),
        _ev("balance", 5_040.0, "2025-12-01"),
        _ev("deposit", 1_000.0, "2026-03-02"),
        _ev("balance", 6_300.0, "2026-06-01"),
        _ev("withdrawal", 500.0, "2026-09-01"),
        _ev("balance", 5_990.0, "2026-11-05"),
    ]
    assert _rg(entries, 12)["gain"] == fi.history_yield(entries)["gain"] == 490.0


def test_lacuna_em_volta_do_corte_interpola_e_marca_estimado():
    """Saldos em 20/10 e 02/12, corte em 10/11: nenhum a até 7 dias. O sub-período que cruza
    o corte entra pela fração de dias úteis depois dele — abrir em 02/12 dava um "mês" de 8
    dias, e em 20/10 um de 51."""
    entries = [
        _ev("balance", 10_000.0, "2026-10-20"),
        _ev("balance", 10_120.0, "2026-12-02"),
        _ev("balance", 10_150.0, "2026-12-10"),
    ]
    bd = fi.business_days_between(date(2026, 10, 20), date(2026, 12, 2))
    depois = fi.business_days_between(date(2026, 11, 10), date(2026, 12, 2))
    m = _rg(entries, 1)
    assert m["estimated"] is True
    assert m["gain"] == round(30.0 + 120.0 * depois / bd, 2)


def test_saldo_de_mais_de_um_mes_projeta_o_mes_ate_hoje():
    """Último saldo em 06/05 e hoje 20/06: o "último mês" é 20/05 → 20/06, todo projetado
    pela taxa da conta (12% a.a.), não o mês que terminou em 06/05."""
    entries, ultimo = _historico_a_12()
    hoje = date(2026, 6, 20)
    assert fi.balance_is_stale(entries, hoje)
    m = fi.recent_gain(entries, 1, hoje)
    assert m["estimated"] is True
    d = 1.12 ** (1 / 252) - 1
    ate_corte = fi.business_days_between(date(2026, 5, 6), date(2026, 5, 20))
    ate_hoje = fi.business_days_between(date(2026, 5, 6), hoje)
    assert m["gain"] == pytest.approx(ultimo * ((1 + d) ** ate_hoje - (1 + d) ** ate_corte), abs=0.02)


def test_ano_com_saldo_velho_soma_o_observado_e_a_cauda_projetada():
    entries = [
        _ev("balance", 10_000.0, "2025-06-02"),
        _ev("balance", 10_100.0, "2025-07-14"),
        _ev("balance", 10_600.0, "2026-01-05"),
        _ev("balance", 11_200.0, "2026-06-01"),
    ]
    hoje = date(2026, 7, 15)  # corte em 15/07/2025, a um dia do saldo de 14/07
    cauda = fi.estimate_balance(entries, hoje)
    assert cauda["estimated"] is True
    y = fi.recent_gain(entries, 12, hoje)
    assert y["estimated"] is True
    assert y["gain"] == round(1_100.0 + cauda["balance"] - 11_200.0, 2)


def test_sem_projecao_possivel_o_numero_nao_aparece():
    entries, _ = _historico_a_12()
    # esquecida: de 06/05 a 30/09 passa dos 63 dias úteis que a projeção aceita
    assert fi.recent_gain(entries, 1, date(2026, 9, 30)) is None
    # histórico curto (menos de 21 dias úteis): a taxa da conta não vale como projeção
    curto = [_ev("balance", 10_000.0, "2026-04-01"), _ev("balance", 10_030.0, "2026-04-15")]
    assert fi.recent_gain(curto, 1, date(2026, 6, 1)) is None


def test_aporte_recente_nao_tira_a_conta_de_velha():
    entries, _ = _historico_a_12()
    entries.append(_ev("deposit", 1_000.0, "2026-06-15"))
    assert fi.balance_is_stale(entries, date(2026, 6, 20)) is True
    assert fi.balance_is_stale(entries, date(2026, 6, 6)) is False
    assert fi.balance_is_stale([_ev("deposit", 100.0, "2026-01-02")], date(2026, 6, 20)) is False
