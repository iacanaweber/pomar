"""Cliente do informe diário de fundos da CVM — a cota pública de cada dia.

O fundo de previdência (FIE) publica a cota diária como qualquer fundo. Verificado em
2026-12-04: a cota de um fundo de previdência na CVM é a mesma do extrato do plano
(este a trunca em 6 casas). Com ela, o saldo anda todo dia entre um extrato e outro.

Os arquivos são mensais (`inf_diario_fi_AAAAMM.zip`, ~10 MB, o do mês corrente atualizado
todo dia útil); meses antigos vão para `HIST/inf_diario_fi_AAAA.zip`. Lido em memória e
filtrado na hora: só as linhas dos CNPJs acompanhados saem daqui.

A coluna do CNPJ mudou de nome com a RCVM 175 (`CNPJ_FUNDO` → `CNPJ_FUNDO_CLASSE`); as
duas são aceitas.
"""
from __future__ import annotations

import io
import logging
import re
import zipfile
from datetime import date
from typing import Iterable, List, Optional, Set, Tuple

import httpx

log = logging.getLogger("pomar.cvm")

_MES = "https://dados.cvm.gov.br/dados/FI/DOC/INF_DIARIO/DADOS/inf_diario_fi_{yyyymm}.zip"
_ANO = "https://dados.cvm.gov.br/dados/FI/DOC/INF_DIARIO/DADOS/HIST/inf_diario_fi_{yyyy}.zip"
_CNPJ_COLS = ("CNPJ_FUNDO_CLASSE", "CNPJ_FUNDO")


def parse_csv(
    lines: Iterable[bytes], cnpjs: Set[str], month: Optional[str] = None
) -> List[Tuple[str, str, float]]:
    """Linhas do CSV (`;`, latin-1) -> [(cnpj só dígitos, data ISO, cota)]."""
    it = iter(lines)
    try:
        header = next(it).decode("latin-1").strip().split(";")
    except StopIteration:
        return []
    try:
        i_cnpj = next(header.index(c) for c in _CNPJ_COLS if c in header)
        i_data = header.index("DT_COMPTC")
        i_cota = header.index("VL_QUOTA")
    except (StopIteration, ValueError):
        log.warning("cabeçalho inesperado no informe da CVM: %s", header[:6])
        return []
    out: List[Tuple[str, str, float]] = []
    for raw in it:
        partes = raw.decode("latin-1").strip().split(";")
        if len(partes) <= max(i_cnpj, i_data, i_cota):
            continue
        cnpj = re.sub(r"\D", "", partes[i_cnpj])
        if cnpj not in cnpjs:
            continue
        data = partes[i_data][:10]
        if month and not data.startswith(month):
            continue
        try:
            cota = float(partes[i_cota])
        except ValueError:
            continue
        if cota > 0:
            out.append((cnpj, data, cota))
    return out


def parse_zip(content: bytes, cnpjs: Set[str], month: Optional[str] = None):
    out: List[Tuple[str, str, float]] = []
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        for nome in z.namelist():
            if not nome.lower().endswith(".csv"):
                continue
            if month and month.replace("-", "") not in nome and len(z.namelist()) > 1:
                continue
            with z.open(nome) as f:
                out += parse_csv(f, cnpjs, month)
    return out


class CvmClient:
    def __init__(self, timeout: float = 120.0) -> None:
        self.timeout = timeout

    async def _get(self, url: str) -> Optional[bytes]:
        async with httpx.AsyncClient(timeout=self.timeout, follow_redirects=True) as client:
            resp = await client.get(url)
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        return resp.content

    async def month_quotes(self, month: date, cnpjs: Set[str]) -> List[Tuple[str, str, float]]:
        """Cotas do mês para os CNPJs dados. Mês que saiu da pasta corrente é procurado no
        histórico anual. Levanta exceção em falha de rede: quem chama decide."""
        yyyymm = f"{month.year:04d}{month.month:02d}"
        conteudo = await self._get(_MES.format(yyyymm=yyyymm))
        if conteudo is not None:
            return parse_zip(conteudo, cnpjs)
        conteudo = await self._get(_ANO.format(yyyy=month.year))
        if conteudo is None:
            return []
        return parse_zip(conteudo, cnpjs, f"{month.year:04d}-{month.month:02d}")
