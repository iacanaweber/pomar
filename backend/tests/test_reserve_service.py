"""Piso da reserva com o Banco Central fora do ar: o último IPCA salvo segura o piso."""
from __future__ import annotations

from datetime import date

import pytest

from app.clients.sgs_bcb import ipca_factor_from
from app.repositories import last_known_repo
from app.repositories.db import Database
from app.services import reserve_service as rs


@pytest.fixture
async def db(tmp_path):
    d = Database(str(tmp_path / "reserve.db"))
    await d.ensure_ready()
    yield d
    await d.close()


class _Sgs:
    """SGS de mentira: devolve as observações dadas, ou None (fora do ar)."""

    def __init__(self, obs):
        self.obs = obs

    async def series_range(self, code, start, end=None):
        return self.obs


def _obs(*meses):
    return [{"date": date(a, m, 1), "value": v} for a, m, v in meses]


PREFS = {"reserve_floor_amount": 30_000.0, "reserve_floor_index": "ipca",
         "reserve_floor_date": "2026-06-10"}


# --- função pura ---

def test_fator_usa_so_meses_fechados_depois_da_base():
    res = ipca_factor_from({"2026-06": 9.0, "2026-07": 1.0, "2026-08": 2.0}, date(2026, 6, 10))
    assert res["factor"] == pytest.approx(1.01 * 1.02)
    assert res["through"] == "2026-08"


def test_sem_mes_fechado_o_fator_e_um_e_o_mes_e_none():
    assert ipca_factor_from({"2026-06": 0.5}, date(2026, 6, 10)) == {"factor": 1.0, "through": None}


def test_buraco_na_serie_e_indisponivel_e_nao_um_fator_menor():
    """Multiplicar só o que existe daria um piso corrigido a menos, sem aviso."""
    assert ipca_factor_from({"2026-07": 1.0, "2026-09": 1.0}, date(2026, 6, 10)) is None


def test_virada_de_ano():
    res = ipca_factor_from({"2026-12": 1.0, "2027-01": 1.0}, date(2026, 11, 3))
    assert res["factor"] == pytest.approx(1.01 ** 2) and res["through"] == "2027-01"


# --- orquestração ---

async def test_leitura_viva_e_salva(db):
    res = await rs.ipca_correction(_Sgs(_obs((2026, 7, 1.0), (2026, 8, 2.0))), db, date(2026, 6, 10))
    assert res == {"factor": pytest.approx(1.0302), "through": "2026-08", "stale": False}
    salvo = await last_known_repo.get(db, rs.IPCA_KEY)
    assert salvo["value"] == {"2026-07": 1.0, "2026-08": 2.0}


async def test_banco_central_fora_do_ar_usa_o_ipca_salvo(db):
    await rs.ipca_correction(_Sgs(_obs((2026, 7, 1.0), (2026, 8, 2.0))), db, date(2026, 6, 10))
    res = await rs.ipca_correction(_Sgs(None), db, date(2026, 6, 10))
    assert res["factor"] == pytest.approx(1.0302)
    assert res["through"] == "2026-08" and res["stale"] is True


async def test_fora_do_ar_e_sem_nada_salvo_e_indisponivel(db):
    assert await rs.ipca_correction(_Sgs(None), db, date(2026, 6, 10)) is None


async def test_data_base_que_recua_antes_do_salvo_e_indisponivel(db):
    await rs.ipca_correction(_Sgs(_obs((2026, 7, 1.0), (2026, 8, 2.0))), db, date(2026, 6, 10))
    assert await rs.ipca_correction(_Sgs(None), db, date(2026, 3, 1)) is None


async def test_intervalo_sem_observacao_e_fator_um_e_nao_indisponibilidade(db):
    """404 do SGS vira lista vazia: piso definido neste mês, sem mês fechado ainda."""
    res = await rs.ipca_correction(_Sgs([]), db, date(2026, 11, 1))
    assert res == {"factor": 1.0, "through": None, "stale": False}


async def test_leituras_novas_se_fundem_ao_salvo(db):
    await rs.remember_ipca(db, _obs((2026, 7, 1.0)))
    await rs.remember_ipca(db, _obs((2026, 8, 2.0)))
    salvo = await last_known_repo.get(db, rs.IPCA_KEY)
    assert salvo["value"] == {"2026-07": 1.0, "2026-08": 2.0}


async def test_resolve_floor_sinaliza_o_ipca_salvo(db):
    await rs.ipca_correction(_Sgs(_obs((2026, 7, 2.0))), db, date(2026, 6, 10))
    st = await rs.resolve_floor(PREFS, 10_000.0, _Sgs(None), db=db)
    assert st["floor_corrected"] == 30_600.0
    assert st["index_available"] is True
    assert st["index_stale"] is True and st["index_through"] == "2026-07"


async def test_resolve_floor_sem_ipca_algum_cai_no_nominal(db):
    st = await rs.resolve_floor(PREFS, 10_000.0, _Sgs(None), db=db)
    assert st["floor_corrected"] == 30_000.0
    assert st["index_available"] is False and st["index_stale"] is False
