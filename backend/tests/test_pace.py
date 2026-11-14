"""Ritmo de aporte: só meses completos, sinal do TWR e o lado conservador."""
from __future__ import annotations

from datetime import date

import pytest

from app.services import pace


def _f(d, amount, kind="BUY"):
    return {"date": d, "amount": amount, "kind": kind}


HOJE = date(2026, 11, 13)


def test_mes_corrente_nao_entra():
    """O mês ainda está acontecendo: contá-lo puxaria o ritmo para baixo todo dia 1º."""
    s = pace.monthly_contributions([_f("2026-10-05", 2_000.0), _f("2026-11-02", 5_000.0)], HOJE)
    assert [m["month"] for m in s] == ["2026-10"]
    assert s[0]["net"] == 2_000.0


def test_mes_de_aporte_vai_do_dia_28_ao_27():
    """O salário cai na virada: o aporte do dia 29/10 e o do dia 2/11 são do MESMO mês de
    aporte (novembro), e não um em cada mês do calendário. O 27 ainda é do mês que fecha
    (o depósito de 27/05 é de maio)."""
    assert pace.cycle_of(date(2026, 5, 27)) == "2026-05"
    assert pace.cycle_of(date(2026, 10, 28)) == "2026-11"
    assert pace.cycle_of(date(2026, 11, 2)) == "2026-11"
    assert pace.cycle_of(date(2026, 12, 28)) == "2027-01"
    assert pace.cycle_bounds("2026-11") == (date(2026, 10, 28), date(2026, 11, 27))
    assert pace.cycle_bounds("2026-03") == (date(2026, 2, 28), date(2026, 3, 27))
    assert pace.cycle_bounds("2027-01") == (date(2026, 12, 28), date(2027, 1, 27))
    assert pace.cycle_bounds("2026-02", 1) == (date(2026, 2, 1), date(2026, 2, 28))


def test_aporte_do_fim_do_mes_conta_no_mes_seguinte():
    s = pace.monthly_contributions([
        _f("2026-09-28", 3_000.0),   # outubro (28/09–27/10)
        _f("2026-10-02", 1_000.0),   # outubro também
        _f("2026-10-27", 500.0),     # último dia de outubro
        _f("2026-10-28", 9_999.0),   # novembro: em andamento em 13/11, fica fora
    ], HOJE)
    assert [m["month"] for m in s] == ["2026-10"]
    assert s[0]["net"] == 4_500.0
    assert (s[0]["start"], s[0]["end"]) == ("2026-09-28", "2026-10-27")


def test_o_mes_fecha_no_dia_27():
    """Em 28/11 novembro (28/10–27/11) está completo e entra na conta."""
    fluxos = [_f("2026-10-05", 1_000.0), _f("2026-10-29", 2_000.0)]
    assert [m["month"] for m in pace.monthly_contributions(fluxos, date(2026, 11, 27))] == [
        "2026-10"]
    s = pace.monthly_contributions(fluxos, date(2026, 11, 28))
    assert [m["month"] for m in s] == ["2026-10", "2026-11"]
    assert s[-1]["net"] == 2_000.0


def test_sinais_do_twr_e_provento_como_saida():
    s = pace.monthly_contributions([
        _f("2026-10-05", 2_000.0),
        _f("2026-10-10", -300.0, "SELL"),
        _f("2026-10-15", 500.0, "deposit"),
        _f("2026-10-20", -40.0, "DIVIDEND"),
    ], HOJE)
    assert s[-1] == {"month": "2026-10", "start": "2026-09-28", "end": "2026-10-27",
                     "net": 2_160.0, "dividends": 40.0, "gross": 2_200.0}


def test_meses_antes_do_primeiro_fluxo_nao_viram_zero():
    s = pace.monthly_contributions([_f("2026-09-05", 1_000.0)], HOJE)
    assert [m["month"] for m in s] == ["2026-09", "2026-10"]
    assert s[-1]["net"] == 0.0  # outubro existiu e não teve aporte


def test_janela_de_doze_meses():
    """Catorze meses de fluxo: os dois mais antigos ficam fora da janela e da média."""
    fluxos = [_f(f"2025-{m:02d}-05", 99_000.0) for m in (9, 10)]
    fluxos += [_f(f"{a}-{m:02d}-05", 1_000.0)
               for a, ms in ((2025, range(11, 13)), (2026, range(1, 11))) for m in ms]
    s = pace.monthly_contributions(fluxos, HOJE)
    assert len(s) == 12
    assert s[0]["month"] == "2025-11" and s[-1]["month"] == "2026-10"
    assert pace.pace(s) == 1_000.0


def _meses(*nets):
    return [{"month": f"2026-{i + 1:02d}", "net": v, "dividends": 0, "gross": v}
            for i, v in enumerate(nets)]


def test_ritmo_e_a_media_dos_meses_que_existem():
    """Menos de um ano de carteira: a média dos meses completos que há, em centavos."""
    s = _meses(2_000.0, 9_000.0, 2_100.0)
    assert pace.pace(s) == pytest.approx(4_366.67, abs=1e-9)
    # os meses reais de abr a out/2026: um agosto de venda líquida não derruba o ano
    reais = _meses(1_266.62, 9_993.85, 8_838.67, 9_026.03, -255.39, 9_778.99, 4_196.93)
    assert pace.pace(reais) == 6_120.81


def test_ritmo_recente_e_a_mediana_dos_tres_ultimos():
    """Um 13º aportado de uma vez não infla o ritmo recente."""
    s = _meses(5_000.0, 2_000.0, 9_000.0, 2_100.0)
    assert pace.recent_median(s) == 2_100.0
    assert pace.recent_median(_meses(-500.0)) is None


def test_sem_dinheiro_entrando_nao_ha_ritmo():
    s = [{"month": "2026-10", "net": -500.0, "dividends": 0, "gross": -500.0}]
    assert pace.pace(s) is None
    assert pace.pace([]) is None


def test_referencia_declarada_vence_a_mediana():
    s = [{"month": "2026-10", "net": 1_000.0, "dividends": 0, "gross": 1_000.0}]
    assert pace.reference(s, 2_000.0) == (2_000.0, "aporte_default")
    assert pace.reference(s, None) == (1_000.0, "median")
    assert pace.reference([], None) == (None, None)


def test_referencia_olha_so_os_seis_ultimos():
    """A janela exibida cresceu para doze; o "habitual" continua sendo o de seis meses."""
    s = _meses(*([10_000.0] * 6 + [1_000.0] * 6))
    assert pace.reference(s, None) == (1_000.0, "median")


def _serie(*brutos):
    return [{"month": f"2026-{i + 1:02d}", "net": b, "dividends": 0, "gross": b}
            for i, b in enumerate(brutos)]


def test_um_mes_lento_nao_acusa():
    assert pace.is_slow(_serie(2_000.0, 2_000.0, 1_000.0), 2_000.0) is False


def test_dois_meses_lentos_seguidos_acusam():
    assert pace.is_slow(_serie(2_000.0, 1_000.0, 1_400.0), 2_000.0) is True


def test_lento_e_abaixo_de_tres_quartos():
    assert pace.is_slow(_serie(1_500.0, 1_500.0), 2_000.0) is False  # exatamente 75%
    assert pace.is_slow(_serie(1_499.0, 1_499.0), 2_000.0) is True


def test_valores_em_centavos_nao_acumulam_erro():
    s = pace.monthly_contributions([_f("2026-10-01", 0.1)] * 3, HOJE)
    assert s[-1]["net"] == pytest.approx(0.3, abs=1e-12)
