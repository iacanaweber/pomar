"""Testes da resolução de setor (mapa curado -> provedor -> default por classe)."""
from __future__ import annotations

from app.services.classify import resolve_sector


def test_curated_sector_wins_over_provider():
    # ETFs do pedido do usuário (antes "Sem setor")
    assert resolve_sector("WRLD11", "ETF", None) == "Diversificado"
    assert resolve_sector("AUVP11", "ETF", None) == "Diversificado"
    assert resolve_sector("AAPL34", "BDR", None) == "Exterior"
    # mapa curado é determinístico: vence a grafia do provedor
    assert resolve_sector("BBAS3", "STOCK", "Intermediários Financeiros") == "Bancos"
    assert resolve_sector("SAPR11", "STOCK", "Utilidade Pública") == "Saneamento"


def test_provider_then_default_by_class():
    # ticker não curado usa o setor do provedor
    assert resolve_sector("XPTO3", "STOCK", "Varejo") == "Varejo"
    # sem curado nem provedor: default por classe (nunca "Sem setor")
    assert resolve_sector("XPTO11", "ETF", None) == "Diversificado"
    assert resolve_sector("FOOB34", "BDR", "") == "Exterior"
    assert resolve_sector("ZZZZ11", "FII", None) == "Imobiliário"
    assert resolve_sector("ZZZZ3", "STOCK", None) == "Outros"


def test_resolve_sector_normalizes_ticker():
    assert resolve_sector("wrld11.sa", "ETF", None) == "Diversificado"


def test_curated_sectors_are_specific():
    """A curadoria precisa devolver o setor real de cada ativo — 'Outros' aqui
    significa classificação perdida (o setor aparece no detalhe do ativo)."""
    for ticker in ("BBAS3", "TAEE11", "SBSP3", "BBSE3", "VIVT3"):
        sector = resolve_sector(ticker, "STOCK", None)
        assert sector and sector.lower() not in ("outros", "desconhecido")


# --- passo zero: override do usuário ---

async def test_override_de_bucket_vence_o_provedor(monkeypatch):
    """A atribuição manual responde outra pergunta: o StatusInvest diz o que o ativo É, e o
    bucket diz em que cesta o usuário decidiu comprá-lo. Quem dirige a compra manda."""
    from app.cache.store import Cache
    from app.services.classify import classify_ticker

    consultou = False

    async def nunca_deveria_ser_chamado(ticker, cache):
        nonlocal consultou
        consultou = True
        return "ETF"

    monkeypatch.setattr("app.services.classify.statusinvest.classify", nunca_deveria_ser_chamado)
    cls = await classify_ticker("zzzz11.sa", Cache(), "ETF", {"ZZZZ11": "RENDA_FIXA"})
    assert cls == "RENDA_FIXA"
    assert consultou is False  # o passo zero corta antes de qualquer rede


async def test_sem_override_a_cascata_antiga_continua(monkeypatch):
    from app.cache.store import Cache
    from app.services.classify import classify_ticker

    async def sem_resposta(ticker, cache):
        return None

    monkeypatch.setattr("app.services.classify.statusinvest.classify", sem_resposta)
    assert await classify_ticker("ZZZZ11", Cache(), "ETF", {"OUTRO11": "RENDA_FIXA"}) == "ETF"
    assert await classify_ticker("FOOB34", Cache(), None, None) == "BDR"


# --- StatusInvest fora do ar: vale a última classe conhecida ---

class _Resp:
    def __init__(self, status=200, body=None, json_error=False):
        self.status_code, self._body, self._json_error = status, body, json_error

    def raise_for_status(self):
        if self.status_code >= 400:
            import httpx
            raise httpx.HTTPStatusError("erro", request=None, response=None)

    def json(self):
        if self._json_error:
            raise ValueError("não é JSON")
        return self._body


def _status_invest(monkeypatch, resp):
    """Troca o httpx do provedor por um cliente que devolve `resp`."""
    class _Client:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def get(self, *a, **k): return resp

    monkeypatch.setattr("app.providers.statusinvest.httpx.AsyncClient", _Client)


def _cache_com_classe_vencida(ticker, cls):
    """Cache em memória cuja classe já expirou: `get` não acha, `get_stale` acha."""
    from app.cache.store import Cache
    c = Cache()
    c.set(f"statusinvest:class:{ticker}", cls, ttl=-1)
    assert c.get(f"statusinvest:class:{ticker}") is None
    return c


async def test_bloqueio_403_usa_a_classe_vencida(monkeypatch):
    from app.providers import statusinvest
    _status_invest(monkeypatch, _Resp(status=403, json_error=True))
    cache = _cache_com_classe_vencida("MUND11", "ETF")
    assert await statusinvest.classify("MUND11", cache) == "ETF"


async def test_resposta_200_fora_do_formato_nao_apaga_a_classe(monkeypatch):
    from app.providers import statusinvest
    _status_invest(monkeypatch, _Resp(body={"erro": "bloqueado"}))
    cache = _cache_com_classe_vencida("MUND11", "ETF")
    assert await statusinvest.classify("MUND11", cache) == "ETF"
    assert cache.get_stale("statusinvest:class:MUND11") == "ETF"


async def test_busca_vazia_nao_apaga_classe_conhecida(monkeypatch):
    from app.providers import statusinvest
    _status_invest(monkeypatch, _Resp(body=[]))
    cache = _cache_com_classe_vencida("MUND11", "ETF")
    assert await statusinvest.classify("MUND11", cache) == "ETF"


async def test_sem_classe_conhecida_a_falha_devolve_none(monkeypatch):
    from app.cache.store import Cache
    from app.providers import statusinvest
    _status_invest(monkeypatch, _Resp(status=403, json_error=True))
    assert await statusinvest.classify("MUND11", Cache()) is None


async def test_busca_que_acha_o_ticker_grava_a_classe(monkeypatch):
    from app.cache.store import Cache
    from app.providers import statusinvest
    _status_invest(monkeypatch, _Resp(body=[{"code": "MUND11", "url": "/etfs/mund11"}]))
    cache = Cache()
    assert await statusinvest.classify("MUND11", cache) == "ETF"
    assert cache.get("statusinvest:class:MUND11") == "ETF"
