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


def test_sinais_do_twr_e_provento_como_saida():
    s = pace.monthly_contributions([
        _f("2026-10-05", 2_000.0),
        _f("2026-10-10", -300.0, "SELL"),
        _f("2026-10-15", 500.0, "deposit"),
        _f("2026-10-20", -40.0, "DIVIDEND"),
    ], HOJE)
    assert s[-1] == {"month": "2026-10", "net": 2_160.0, "dividends": 40.0, "gross": 2_200.0}


def test_meses_antes_do_primeiro_fluxo_nao_viram_zero():
    s = pace.monthly_contributions([_f("2026-09-05", 1_000.0)], HOJE)
    assert [m["month"] for m in s] == ["2026-09", "2026-10"]
    assert s[-1]["net"] == 0.0  # outubro existiu e não teve aporte


def test_janela_de_seis_meses():
    fluxos = [_f(f"2026-{m:02d}-05", 1_000.0) for m in range(1, 11)]
    s = pace.monthly_contributions(fluxos, HOJE)
    assert [m["month"] for m in s] == [f"2026-{m:02d}" for m in range(5, 11)]


def test_ritmo_e_a_mediana_dos_tres_ultimos():
    """Um 13º aportado de uma vez não encurta o prazo por três meses."""
    s = [{"month": m, "net": v, "dividends": 0, "gross": v}
         for m, v in (("2026-08", 2_000.0), ("2026-09", 9_000.0), ("2026-10", 2_100.0))]
    assert pace.pace(s) == 2_100.0


def test_sem_dinheiro_entrando_nao_ha_ritmo():
    s = [{"month": "2026-10", "net": -500.0, "dividends": 0, "gross": -500.0}]
    assert pace.pace(s) is None
    assert pace.pace([]) is None


def test_referencia_declarada_vence_a_mediana():
    s = [{"month": "2026-10", "net": 1_000.0, "dividends": 0, "gross": 1_000.0}]
    assert pace.reference(s, 2_000.0) == (2_000.0, "aporte_default")
    assert pace.reference(s, None) == (1_000.0, "median")
    assert pace.reference([], None) == (None, None)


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
