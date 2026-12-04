"""Validação de um extrato de previdência capturado à mão. Puro.

O extrato é lido por uma pessoa (ou pelo Claude) seguindo `previdencia/README.md`, e cada
número passou por olho e teclado. As checagens aqui são as que pegam erro de CAPTURA
usando o que o próprio extrato imprime para se conferir:

* cotas de abertura + cotas dos movimentos = cotas de fechamento;
* valor ÷ cota = cotas, linha a linha;
* saldo de fechamento = cotas × cota;
* totais impressos (contribuições por origem, rendimento, total do ano por fundo, saldo
  total) = soma das linhas.

**Erro bloqueia; aviso não.** O saldo de ABERTURA do Santander não bate com cotas × cota
(alguns reais de diferença no extrato de dez/2025), enquanto o
fechamento bate no centavo. É a cota da abertura impressa com só 4 casas (com a da CVM
no mesmo dia o saldo fecha): o emissor, não a captura, e por isso aviso.
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Dict, List, Optional, Tuple

from app.models.pension import PensionImport

QUOTA_SUM_TOL = 1e-6  # cotas vêm com 8 casas
QUOTA_REL_TOL = 1e-5  # a cota impressa é truncada em 6 casas
MONEY_TOL = 0.011  # um centavo, com folga de ponto flutuante
RESIDUAL_TOL = 0.021  # resíduo de três somas arredondadas

FLOW_KINDS = ("contribution", "portability_in", "withdrawal", "other")


def normalize_cnpj(raw: Optional[str]) -> Optional[str]:
    if raw is None or not str(raw).strip():
        return None
    digitos = re.sub(r"\D", "", str(raw))
    if len(digitos) != 14:
        raise ValueError(f"CNPJ '{raw}' não tem 14 dígitos.")
    return digitos


def _eff(m) -> str:
    return m.quota_date or m.date


def validate(p: PensionImport, today: date) -> Tuple[List[str], List[str]]:
    erros: List[str] = []
    avisos: List[str] = []
    st = p.statement
    amanha = (today + timedelta(days=1)).isoformat()

    if st.period_start and st.period_start > st.period_end:
        erros.append(f"período invertido: {st.period_start} > {st.period_end}.")
    if st.period_end > amanha:
        erros.append(f"fim do período no futuro ({st.period_end}).")

    chaves = [f.key for f in p.funds]
    for k in {k for k in chaves if chaves.count(k) > 1}:
        erros.append(f"fundo '{k}' aparece duas vezes.")

    # tolerância de alguns dias antes do início: o "saldo anterior" costuma ser do último
    # dia útil antes do período.
    inicio_ok = (
        (date.fromisoformat(st.period_start) - timedelta(days=7)).isoformat()
        if st.period_start else None
    )

    for f in p.funds:
        try:
            normalize_cnpj(f.cnpj)
        except ValueError as exc:
            erros.append(f"{f.key}: {exc}")

        for m in f.movements:
            rot = f"{f.key} {m.date} {m.kind} {m.amount:.2f}"
            if m.date > amanha:
                erros.append(f"{rot}: data no futuro.")
            if inicio_ok and (m.period_start or m.date) < inicio_ok:
                erros.append(f"{rot}: fora do período do extrato.")
            if m.date > st.period_end:
                erros.append(f"{rot}: depois do fim do extrato ({st.period_end}).")
            if m.kind in ("contribution", "portability_in") and m.amount <= 0:
                erros.append(f"{rot}: entrada tem de ser positiva.")
            if m.kind in ("withdrawal", "fee") and m.amount >= 0:
                erros.append(f"{rot}: saída tem de ser negativa.")
            if m.aggregate and not m.period_start:
                erros.append(f"{rot}: agregado precisa de period_start.")
            if m.quota is not None and m.quotas is not None and m.quotas != 0:
                esperado = m.amount / m.quota
                if abs(esperado - m.quotas) > QUOTA_REL_TOL * max(abs(m.quotas), 1.0):
                    erros.append(
                        f"{rot}: valor ÷ cota = {esperado:.8f}, mas as cotas são {m.quotas:.8f}."
                    )

        for b in f.balances:
            rot = f"{f.key} saldo {b.origin} {b.date}"
            if b.date > amanha:
                erros.append(f"{rot}: data no futuro.")
            if b.quota is not None and b.quotas is not None:
                calc = b.quota * b.quotas
                if abs(calc - b.amount) > MONEY_TOL:
                    msg = (f"{rot}: cotas × cota = {calc:.2f}, mas o saldo impresso é "
                           f"{b.amount:.2f}.")
                    (avisos if b.role == "opening" else erros).append(msg)

        # cotas que fecham: abertura + movimentos = fechamento, por origem
        for origem in ("employee", "employer", "unknown"):
            ab = [b for b in f.balances if b.origin == origem and b.role == "opening"]
            fe = [b for b in f.balances if b.origin == origem and b.role == "closing"]
            if len(ab) != 1 or len(fe) != 1:
                continue
            a, c = ab[0], fe[0]
            if a.quotas is None or c.quotas is None:
                continue
            movs = [m for m in f.movements
                    if m.origin == origem and not m.aggregate and a.date < _eff(m) <= c.date]
            if any(m.quotas is None for m in movs):
                avisos.append(f"{f.key} {origem}: há movimento sem cotas; a soma não foi conferida.")
                continue
            soma = a.quotas + sum(m.quotas for m in movs)
            if abs(soma - c.quotas) > QUOTA_SUM_TOL * max(1, len(movs)):
                erros.append(
                    f"{f.key} {origem}: abertura + movimentos = {soma:.8f} cotas, mas o "
                    f"fechamento tem {c.quotas:.8f}."
                )

    ck = p.check
    if ck is not None:
        def no_periodo(m) -> bool:
            if m.aggregate:
                return False
            if st.period_start and m.date < st.period_start:
                return False
            return m.date <= st.period_end

        for origem, esperado in ck.contributions_by_origin.items():
            soma = sum(m.amount for f in p.funds for m in f.movements
                       if m.origin == origem and m.kind == "contribution" and no_periodo(m))
            if abs(soma - esperado) > MONEY_TOL:
                erros.append(
                    f"contribuições de {origem}: as linhas somam {soma:.2f}, o extrato diz "
                    f"{esperado:.2f}."
                )

        for origem, esperado in ck.returns_by_origin.items():
            abert = fech = fluxo = 0.0
            completo = True
            for f in p.funds:
                ab = [b for b in f.balances if b.origin == origem and b.role == "opening"]
                fe = [b for b in f.balances if b.origin == origem and b.role == "closing"]
                if len(ab) != 1 or len(fe) != 1:
                    completo = completo and not (ab or fe)
                    continue
                abert += ab[0].amount
                fech += fe[0].amount
                fluxo += sum(m.amount for m in f.movements
                             if m.origin == origem and m.kind in FLOW_KINDS and not m.aggregate
                             and ab[0].date < _eff(m) <= fe[0].date)
            if not completo:
                erros.append(f"rendimento de {origem}: falta saldo de abertura ou de fechamento.")
                continue
            resid = fech - abert - fluxo
            if abs(resid - esperado) > RESIDUAL_TOL:
                erros.append(
                    f"rendimento de {origem}: fechamento − abertura − aportes = {resid:.2f}, "
                    f"o extrato diz {esperado:.2f}."
                )

        por_chave = {f.key: f for f in p.funds}
        for t in ck.fund_totals:
            f = por_chave.get(t.fund)
            if f is None:
                erros.append(f"conferência cita o fundo '{t.fund}', que não está no extrato.")
                continue
            soma = sum(
                m.amount for m in f.movements
                if m.kind == "contribution"
                and t.period_start <= (m.period_start or m.date) and m.date <= t.period_end
            )
            if abs(soma - t.amount) > MONEY_TOL:
                erros.append(
                    f"{t.fund}: contribuições de {t.period_start} a {t.period_end} somam "
                    f"{soma:.2f}, o extrato diz {t.amount:.2f}."
                )

        if ck.balance_total is not None:
            soma = sum(b.amount for f in p.funds for b in f.balances
                       if b.date == ck.balance_total.date)
            if abs(soma - ck.balance_total.amount) > MONEY_TOL:
                erros.append(
                    f"saldos de {ck.balance_total.date} somam {soma:.2f}, o extrato diz "
                    f"{ck.balance_total.amount:.2f}."
                )

    if not any(f.balances for f in p.funds):
        avisos.append(
            "nenhum saldo no extrato: sem âncora, a conta não tem valor até um saldo chegar."
        )
    return erros, avisos


def statement_key(p: PensionImport) -> Dict[str, Optional[str]]:
    return {"source": p.source, "period_start": p.statement.period_start,
            "period_end": p.statement.period_end}
