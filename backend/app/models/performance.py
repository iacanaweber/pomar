"""Modelos da curva de rendimento (série semanal + índices)."""
from __future__ import annotations

from typing import Dict, List, Optional

from pydantic import BaseModel, Field


class RfEstimate(BaseModel):
    """Uma conta de renda fixa cujo saldo entrou PROJETADO no ponto da semana."""

    account_id: int
    name: str
    launched_balance: float = Field(..., description="Saldo lançado (BRL).")
    estimated_balance: float = Field(..., description="Saldo projetado até o domingo (BRL).")
    base_date: str = Field(..., description="Data do último saldo lançado (ISO).")
    business_days: int = Field(..., description="Dias úteis projetados.")
    rate_annual: float = Field(..., description="Taxa histórica da conta usada (fração a.a.).")


class WeeklyPoint(BaseModel):
    week_of: str = Field(..., description="Semana ISO 'yyyy-Www'.")
    week_end: str = Field(..., description="Domingo de fechamento (ISO).")
    captured_at: str
    late: bool = Field(False, description="Capturado fora da janela pretendida.")
    total_value: float
    rv_value: Optional[float] = None
    rf_value: Optional[float] = None
    flow_net: float = 0.0
    twr_period: Optional[float] = Field(None, description="Retorno do período (fração).")
    twr_cumulative: Optional[float] = Field(None, description="TWR acumulado (fração).")
    rf_estimated: Optional[float] = Field(
        None,
        description="Rendimento ESTIMADO da renda fixa somado ao ponto (BRL): saldos sem "
        "atualização projetados até o domingo. None quando tudo foi medido.",
    )
    rf_estimates: List[RfEstimate] = Field(default_factory=list)
    pension_value: Optional[float] = Field(
        None, description="Previdência somada ao ponto (BRL), quando incluída."
    )


class BenchmarkSeries(BaseModel):
    code: str
    label: str
    source: str
    proxy: Optional[str] = Field(
        None,
        description="Ticker usado como aproximação do índice — tem taxa e tracking error.",
    )
    values: List[Optional[float]] = Field(
        default_factory=list,
        description="Retorno acumulado em cada ponto da série, na mesma base do TWR.",
    )


class PerformanceResponse(BaseModel):
    """Curva de rendimento: TWR da carteira contra os índices.

    Só o TWR é comparado com índice. O XIRR responde outra pergunta ("quanto o MEU
    dinheiro rendeu") e por isso vem separado, sem par de comparação.
    """

    points: List[WeeklyPoint] = Field(default_factory=list)
    benchmarks: List[BenchmarkSeries] = Field(default_factory=list)
    composite_weights: Dict[str, float] = Field(
        default_factory=dict,
        description="Pesos do benchmark composto, derivados da carteira alvo do usuário.",
    )
    twr: Optional[float] = Field(None, description="TWR acumulado da janela (fração).")
    twr_annualized: Optional[float] = Field(
        None, description="TWR anualizado. Só com um ano ou mais de série; antes, None."
    )
    xirr: Optional[float] = Field(
        None,
        description="Retorno ponderado pelo dinheiro, anualizado (fração). Só com um ano "
        "ou mais de série; antes, None.",
    )
    xirr_period: Optional[float] = Field(
        None, description="Retorno ponderado pelo dinheiro DO PERÍODO, sem anualizar (fração)."
    )
    xirr_ambiguous: bool = Field(
        False,
        description="Mais de uma taxa zera o valor presente dos fluxos; a devolvida é a menor.",
    )
    days: int = Field(0, description="Dias corridos entre o primeiro e o último ponto.")
    invested: float = Field(
        0.0,
        description="Dinheiro líquido que entrou no período (BRL): compras e depósitos, menos "
        "vendas, resgates e proventos recebidos. É a soma dos fluxos da janela.",
    )
    dividends: float = Field(0.0, description="Proventos recebidos no período (BRL).")
    start_value: float = Field(0.0, description="Patrimônio no início da janela (BRL).")
    current_value: float = 0.0
    market_gain: float = Field(
        0.0,
        description="Variação que NÃO veio de aporte (BRL): fim − início − `invested`. Inclui "
        "proventos e o rendimento da renda fixa.",
    )
    window: str = Field("all", description="Janela pedida: '3m' | '6m' | '12m' | 'all'.")
    pension_included: bool = Field(
        False, description="A previdência privada foi somada à carteira nesta resposta."
    )
    gaps: List[str] = Field(
        default_factory=list, description="Semanas sem captura dentro da série."
    )
    warnings: List[str] = Field(default_factory=list)
    currency: str = "BRL"


class MonthlyContribution(BaseModel):
    month: str = Field(
        ..., description="Mês de aporte 'yyyy-mm' (só completos), com o nome do mês em que "
        "termina."
    )
    start: str = Field(..., description="Primeiro dia do mês de aporte (ISO).")
    end: str = Field(..., description="Último dia do mês de aporte (ISO).")
    net: float = Field(
        ..., description="Dinheiro líquido que entrou (BRL): compras e depósitos, menos "
        "vendas, resgates e proventos."
    )
    dividends: float = Field(0.0, description="Proventos recebidos no mês (BRL).")
    gross: float = Field(..., description="`net` + proventos: comparável ao aporte habitual.")


class PaceWindow(BaseModel):
    month: str
    start: str
    end: str


class ContributionPace(BaseModel):
    """Ritmo de aporte. Base do "≈ N meses para chegar ao alvo" e do aporte de partida da
    Projeção: a média do dinheiro LÍQUIDO dos últimos 12 meses completos, com a mediana
    dos três últimos ao lado como ritmo recente."""

    months: List[MonthlyContribution] = Field(default_factory=list)
    pace: Optional[float] = Field(
        None, description="Média mensal de `net` nos últimos 12 meses completos, ou nos que "
        "existirem (BRL). None sem dado ou sem dinheiro entrando."
    )
    pace_months: int = Field(0, description="Quantos meses entraram na média.")
    recent_median: Optional[float] = Field(
        None, description="Mediana mensal de `net` nos últimos 3 meses completos (BRL): o "
        "ritmo recente. None sem dado ou sem dinheiro entrando."
    )
    recent_median_months: int = Field(0, description="Quantos meses entraram na mediana.")
    reference: Optional[float] = Field(None, description="Aporte habitual (BRL).")
    reference_source: Optional[str] = Field(
        None, description="'aporte_default' (o do Plantar) | 'median' (mediana dos meses)."
    )
    slow: bool = Field(
        False, description="Os dois últimos meses completos abaixo de 75% do habitual."
    )
    cycle_start_day: int = Field(
        1, description="Dia em que começa o mês de aporte (1 = mês do calendário)."
    )
    in_progress: Optional[PaceWindow] = Field(
        None, description="O mês de aporte em andamento, que ainda não entra na conta."
    )
    warnings: List[str] = Field(default_factory=list)
