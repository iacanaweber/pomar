"""Modelos da previdência privada: o formato de importação de extrato e as respostas.

O formato `pomar-pension/1` está documentado em `previdencia/README.md`, que é o que se
segue para ler um extrato. Os nomes das chaves são os da API; os rótulos em português
ficam na tela.
"""
from __future__ import annotations

from datetime import date
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator

# De quem é o dinheiro. 'unknown' é o extrato que não diz (as contribuições do Itaú).
Origin = Literal["employee", "employer", "unknown"]
MovementKind = Literal["contribution", "portability_in", "withdrawal", "fee", "other"]
BalanceRole = Literal["opening", "closing", "reported"]
Source = Literal["santander_pdf", "itau_html", "manual", "other"]
GrowthMode = Literal["auto", "zero", "custom"]


def _iso(v: Optional[str]) -> Optional[str]:
    """Data ISO estrita. Extrato com data torta corromperia a cota e o fluxo em silêncio."""
    if v is None or not str(v).strip():
        return None
    try:
        d = date.fromisoformat(str(v).strip()[:10])
    except ValueError as exc:
        raise ValueError(f"data inválida '{v}' — use aaaa-mm-dd.") from exc
    if d.year < 1994:  # Plano Real; antes disso é typo
        raise ValueError(f"ano {d.year} parece erro de digitação.")
    return d.isoformat()


class PensionImportAccount(BaseModel):
    key: str = Field(..., min_length=3, description="Identifica a conta entre importações.")
    name: str = Field(..., min_length=1)
    institution: Optional[str] = None
    sponsor: Optional[str] = None
    plan_type: Optional[Literal["PGBL", "VGBL"]] = None
    tax_regime: Optional[Literal["progressivo", "regressivo"]] = None
    start_date: Optional[str] = None
    retirement_date: Optional[str] = None
    income_type: Optional[str] = None
    income_factor: Optional[float] = Field(None, gt=0, lt=1)

    _d = field_validator("start_date", "retirement_date")(classmethod(lambda cls, v: _iso(v)))


class PensionImportStatement(BaseModel):
    period_start: Optional[str] = None
    period_end: str
    issued: Optional[str] = None
    file: Optional[str] = None

    _d = field_validator("period_start", "period_end", "issued")(
        classmethod(lambda cls, v: _iso(v))
    )


class PensionImportBalance(BaseModel):
    origin: Origin
    date: str
    amount: float = Field(..., ge=0)
    quota: Optional[float] = Field(None, gt=0)
    quotas: Optional[float] = Field(None, ge=0)
    role: BalanceRole = "reported"

    _d = field_validator("date")(classmethod(lambda cls, v: _iso(v)))


class PensionImportMovement(BaseModel):
    origin: Origin
    kind: MovementKind
    date: str
    quota_date: Optional[str] = None
    amount: float = Field(..., description="Com sinal: entrada positiva, saída negativa.")
    quota: Optional[float] = Field(None, gt=0)
    quotas: Optional[float] = None
    aggregate: bool = Field(False, description="Total de um período, sem o detalhe mensal.")
    period_start: Optional[str] = Field(None, description="Início do período do agregado.")
    description: Optional[str] = None

    _d = field_validator("date", "quota_date", "period_start")(
        classmethod(lambda cls, v: _iso(v))
    )


class PensionImportReturns(BaseModel):
    """Rentabilidade que o extrato informa, em fração (0,1307 = 13,07%)."""

    as_of: Optional[str] = None
    month: Optional[float] = None
    year: Optional[float] = None
    m12: Optional[float] = Field(None, alias="12m")
    m24: Optional[float] = Field(None, alias="24m")
    m36: Optional[float] = Field(None, alias="36m")

    model_config = {"populate_by_name": True}

    _d = field_validator("as_of")(classmethod(lambda cls, v: _iso(v)))


class PensionImportFund(BaseModel):
    key: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    cnpj: Optional[str] = None
    admin_fee: Optional[float] = Field(None, ge=0, lt=0.2)
    returns: Optional[PensionImportReturns] = None
    balances: List[PensionImportBalance] = Field(default_factory=list)
    movements: List[PensionImportMovement] = Field(default_factory=list)


class PensionFundTotalCheck(BaseModel):
    fund: str
    period_start: str
    period_end: str
    amount: float

    _d = field_validator("period_start", "period_end")(classmethod(lambda cls, v: _iso(v)))


class PensionBalanceTotalCheck(BaseModel):
    date: str
    amount: float

    _d = field_validator("date")(classmethod(lambda cls, v: _iso(v)))


class PensionImportCheck(BaseModel):
    """Totais impressos no extrato, para conferir o que foi capturado linha a linha."""

    contributions_by_origin: Dict[Origin, float] = Field(default_factory=dict)
    returns_by_origin: Dict[Origin, float] = Field(default_factory=dict)
    fund_totals: List[PensionFundTotalCheck] = Field(default_factory=list)
    balance_total: Optional[PensionBalanceTotalCheck] = None


class PensionImport(BaseModel):
    format: Literal["pomar-pension/1"]
    source: Source
    account: PensionImportAccount
    statement: PensionImportStatement
    funds: List[PensionImportFund] = Field(..., min_length=1)
    check: Optional[PensionImportCheck] = None


class PensionImportCounts(BaseModel):
    new: int = 0
    duplicate: int = 0


class PensionImportReport(BaseModel):
    ok: bool
    dry_run: bool
    errors: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    account_id: Optional[int] = None
    account_created: bool = False
    statement_id: Optional[int] = None
    movements: PensionImportCounts = Field(default_factory=PensionImportCounts)
    balances: PensionImportCounts = Field(default_factory=PensionImportCounts)
    replaced_aggregates: int = 0


# --- respostas --------------------------------------------------------------------------


class PensionByOrigin(BaseModel):
    employee: float = 0.0
    employer: float = 0.0
    unknown: float = 0.0


class PensionReajuste(BaseModel):
    month: str = Field(..., description="Primeiro mês do novo valor ('yyyy-mm').")
    before: float
    after: float
    pct: float = Field(..., description="Variação nominal (fração).")
    ipca_12m: Optional[float] = Field(None, description="IPCA dos 12 meses anteriores.")
    real: Optional[float] = Field(None, description="Variação acima do IPCA (fração).")
    rate_change: bool = Field(
        False,
        description="Degrau grande demais para reajuste: parece mudança do percentual de "
        "contribuição, e por isso não entra na inferência.",
    )


class PensionGrowth(BaseModel):
    mode: GrowthMode
    used: float = Field(..., description="Crescimento REAL ao ano usado na projeção.")
    inferred: Optional[float] = Field(None, description="O que os reajustes indicam.")
    custom: Optional[float] = None
    reason: str
    reajustes: List[PensionReajuste] = Field(default_factory=list)
    months_of_data: int = 0


class PensionFundOut(BaseModel):
    id: int
    key: str
    name: str
    cnpj: Optional[str] = None
    admin_fee: Optional[float] = None
    value: float = 0.0
    by_origin: PensionByOrigin = Field(default_factory=PensionByOrigin)
    quota: Optional[float] = None
    quota_date: Optional[str] = None
    quota_source: Literal["cvm", "statement", "estimated", "none"] = "none"
    return_12m: Optional[float] = None
    return_12m_source: Optional[Literal["quotas", "statement"]] = None
    cdi_12m: Optional[float] = None
    pct_cdi: Optional[float] = None
    reported_returns: Dict[str, Optional[float]] = Field(default_factory=dict)


class PensionStatementOut(BaseModel):
    id: int
    source: str
    period_start: Optional[str] = None
    period_end: str
    issued: Optional[str] = None
    file: Optional[str] = None
    imported_at: Optional[str] = None


class PensionAccountOut(BaseModel):
    id: int
    key: str
    name: str
    institution: Optional[str] = None
    sponsor: Optional[str] = None
    plan_type: Optional[str] = None
    tax_regime: Optional[str] = None
    start_date: Optional[str] = None
    retirement_date: Optional[str] = None
    income_type: Optional[str] = None
    income_factor: Optional[float] = None
    archived: bool = False
    value: float = 0.0
    by_origin: PensionByOrigin = Field(default_factory=PensionByOrigin)
    opening: PensionByOrigin = Field(default_factory=PensionByOrigin)
    contributed: PensionByOrigin = Field(default_factory=PensionByOrigin)
    returns: float = 0.0
    tracked_since: Optional[str] = Field(None, description="Data da primeira âncora de saldo.")
    data_until: Optional[str] = Field(None, description="Último dado real (extrato ou saldo).")
    estimated: bool = Field(
        False, description="O valor de hoje usa cota projetada ou aporte previsto."
    )
    projected_contributions: float = Field(
        0.0, description="Aportes previstos depois do último dado real (BRL)."
    )
    inferred_origin: bool = Field(
        False, description="Há aporte cuja origem foi rateada pelo saldo do fundo."
    )
    ladder: Optional[PensionLadder] = None
    monthly: PensionByOrigin = Field(default_factory=PensionByOrigin, description="Aporte mensal atual.")
    growth: PensionGrowth
    funds: List[PensionFundOut] = Field(default_factory=list)
    statements: List[PensionStatementOut] = Field(default_factory=list)


class PensionTaxYear(BaseModel):
    year: int
    employee: float = Field(..., description="Contribuições do participante no ano (BRL).")
    inferred: float = Field(0.0, description="Parte cuja origem foi inferida.")


class PensionSummary(BaseModel):
    accounts: List[PensionAccountOut] = Field(default_factory=list)
    total: float = 0.0
    by_origin: PensionByOrigin = Field(default_factory=PensionByOrigin)
    monthly: PensionByOrigin = Field(default_factory=PensionByOrigin)
    tax_year: Optional[PensionTaxYear] = None
    quotes_refreshed_at: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)


class PensionHistoryPoint(BaseModel):
    date: str
    value: float
    opening: PensionByOrigin
    contributed: PensionByOrigin
    returns: float
    estimated: bool = False
    by_account: Dict[str, float] = Field(
        default_factory=dict, description="Valor de cada conta (chave: id da conta)."
    )


class PensionMonthContribution(BaseModel):
    month: str
    by_origin: PensionByOrigin
    by_account: Dict[str, float] = Field(
        default_factory=dict, description="Aporte de cada conta (chave: id da conta)."
    )
    projected: bool = False
    inferred: bool = False


class PensionHistory(BaseModel):
    points: List[PensionHistoryPoint] = Field(default_factory=list)
    contributions: List[PensionMonthContribution] = Field(default_factory=list)


class PensionLadderIn(BaseModel):
    """Escada do percentual de contribuição. Percentuais em %: 3 é 3% do salário."""

    rate: float = Field(..., gt=0, le=100, description="Percentual de hoje.")
    since: str = Field(..., description="Mês em que o percentual de hoje passou a valer.")
    step: float = Field(1.0, ge=0, le=20, description="Quanto sobe por ano (p.p.).")
    cap: float = Field(..., gt=0, le=100, description="Teto do percentual.")

    @field_validator("since")
    @classmethod
    def _mes(cls, v: str) -> str:
        v = v.strip()[:7]
        try:
            date.fromisoformat(v + "-01")
        except ValueError as exc:
            raise ValueError("mês inválido; use 'aaaa-mm'.") from exc
        return v

    @field_validator("cap")
    @classmethod
    def _teto(cls, v: float, info) -> float:
        rate = info.data.get("rate")
        if rate is not None and v < rate:
            raise ValueError("o teto não pode ser menor que o percentual de hoje.")
        return v


class PensionLadderStep(BaseModel):
    month: str
    rate: float


class PensionLadder(BaseModel):
    rate: float
    since: str
    step: float
    cap: float
    now: float = Field(..., description="Percentual do mês de hoje.")
    data_rate: Optional[float] = Field(
        None, description="Percentual do último aporte real (o extrato pode estar um degrau atrás)."
    )
    data_month: Optional[str] = None
    steps: List[PensionLadderStep] = Field(
        default_factory=list, description="Degraus daqui até o teto."
    )


class PensionAccountPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1)
    retirement_date: Optional[str] = None
    income_factor: Optional[float] = Field(None, gt=0, lt=1)
    growth_mode: Optional[GrowthMode] = None
    growth_custom: Optional[float] = Field(None, gt=-0.2, lt=0.2)
    archived: Optional[bool] = None
    ladder: Optional[PensionLadderIn] = Field(
        None, description="A escada do percentual; `null` explícito tira a escada."
    )

    _d = field_validator("retirement_date")(classmethod(lambda cls, v: _iso(v)))


class PensionFundPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1)
    cnpj: Optional[str] = None


class PensionManualBalance(BaseModel):
    origin: Origin
    date: str
    amount: float = Field(..., ge=0)
    quota: Optional[float] = Field(None, gt=0)

    _d = field_validator("date")(classmethod(lambda cls, v: _iso(v)))


class PensionManualMovement(BaseModel):
    origin: Origin
    kind: Literal["contribution", "withdrawal"] = "contribution"
    date: str
    amount: float = Field(..., gt=0, description="Valor positivo; o tipo dá o sinal.")

    _d = field_validator("date")(classmethod(lambda cls, v: _iso(v)))


class PensionEntryOut(BaseModel):
    id: int
    fund_id: int
    fund_name: str
    type: Literal["balance", "movement"]
    origin: str
    kind: str
    date: str
    amount: float
    quota: Optional[float] = None
    manual: bool
