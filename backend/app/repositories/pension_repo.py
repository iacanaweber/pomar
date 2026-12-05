"""Repositório da previdência: contas, fundos, extratos, saldos, movimentos e cotas da CVM.

Persiste; o cálculo de valor e histórico é puro em `services/pension.py`, e a conferência
do extrato em `services/pension_import.py`.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.models.pension import PensionImportReport, PensionImport
from app.repositories.db import Database
from app.services import pension_import as pimp


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# --- leitura ------------------------------------------------------------------------


async def list_accounts(db: Database, include_archived: bool = False) -> List[Dict[str, Any]]:
    sql = "SELECT * FROM pension_accounts"
    if not include_archived:
        sql += " WHERE archived = 0"
    return await db.fetchall(sql + " ORDER BY name")


async def get_account(db: Database, account_id: int) -> Optional[Dict[str, Any]]:
    return await db.fetchone("SELECT * FROM pension_accounts WHERE id = ?", (account_id,))


async def get_fund(db: Database, fund_id: int) -> Optional[Dict[str, Any]]:
    return await db.fetchone("SELECT * FROM pension_funds WHERE id = ?", (fund_id,))


def _fund_row(row: Dict[str, Any]) -> Dict[str, Any]:
    try:
        returns = json.loads(row.get("returns_json") or "{}")
    except (TypeError, ValueError):
        returns = {}
    return {**row, "returns": returns}


async def load_account(db: Database, account: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Tudo o que o cálculo de uma conta precisa, por fundo, no formato de
    `services.pension.prepare`."""
    funds = await db.fetchall(
        "SELECT * FROM pension_funds WHERE account_id = ? ORDER BY name", (account["id"],)
    )
    statements = await list_statements(db, account["id"])
    out = []
    for f in funds:
        balances = await db.fetchall(
            "SELECT * FROM pension_balances WHERE fund_id = ? ORDER BY date, id", (f["id"],)
        )
        movements = await db.fetchall(
            "SELECT * FROM pension_movements WHERE fund_id = ? ORDER BY date, id", (f["id"],)
        )
        cvm: List[Tuple[date, float]] = []
        if f.get("cnpj"):
            cvm = [(date.fromisoformat(r["date"]), float(r["quota"]))
                   for r in await quotes_for(db, f["cnpj"])]
        out.append({
            "fund": _fund_row(f),
            "balances": balances,
            "movements": [{**m, "aggregate": bool(m["aggregate"])} for m in movements],
            "cvm": cvm,
            "statements": statements,
        })
    return out


async def list_statements(db: Database, account_id: int) -> List[Dict[str, Any]]:
    return await db.fetchall(
        "SELECT * FROM pension_statements WHERE account_id = ? ORDER BY period_end DESC, id DESC",
        (account_id,),
    )


async def list_entries(db: Database, account_id: int) -> List[Dict[str, Any]]:
    """Saldos e movimentos da conta, do mais novo ao mais velho, para a tela listar."""
    saldos = await db.fetchall(
        """SELECT b.id, b.fund_id, f.name AS fund_name, 'balance' AS type, b.origin,
                  b.role AS kind, b.date, b.amount, b.quota, b.statement_id
             FROM pension_balances b JOIN pension_funds f ON f.id = b.fund_id
            WHERE f.account_id = ?""",
        (account_id,),
    )
    movs = await db.fetchall(
        """SELECT m.id, m.fund_id, f.name AS fund_name, 'movement' AS type, m.origin,
                  m.kind, m.date, m.amount, m.quota, m.statement_id
             FROM pension_movements m JOIN pension_funds f ON f.id = m.fund_id
            WHERE f.account_id = ?""",
        (account_id,),
    )
    linhas = [{**r, "manual": r["statement_id"] is None} for r in saldos + movs]
    return sorted(linhas, key=lambda r: (r["date"], r["type"]), reverse=True)


# --- edição -------------------------------------------------------------------------


async def update_account(db: Database, account_id: int, fields: Dict[str, Any]) -> None:
    """PATCH parcial. `growth_custom` pode ser zerado de propósito: aceita None só quando o
    modo deixa de ser 'custom'."""
    allowed = {"name", "retirement_date", "income_factor", "growth_mode", "growth_custom",
               "archived"}
    escada: Dict[str, Any] = {}
    if "ladder" in fields:  # veio no PATCH: um valor grava, null tira
        lad = fields["ladder"] or {}
        escada = {f"ladder_{k}": lad.get(k) for k in ("rate", "since", "step", "cap")}
    sets = {k: v for k, v in fields.items() if k in allowed}
    if "archived" in sets and sets["archived"] is not None:
        sets["archived"] = int(bool(sets["archived"]))
    sets = {k: v for k, v in sets.items() if v is not None or k == "growth_custom"}
    if sets.get("growth_mode") == "custom" and sets.get("growth_custom") is None:
        atual = await get_account(db, account_id)
        if atual is None or atual.get("growth_custom") is None:
            raise ValueError("crescimento personalizado precisa de um valor.")
        sets.pop("growth_custom", None)
    sets.update(escada)
    if not sets:
        return
    cols = ", ".join(f"{k} = ?" for k in sets)
    await db.execute(
        f"UPDATE pension_accounts SET {cols} WHERE id = ?", (*sets.values(), account_id)
    )


async def update_fund(db: Database, fund_id: int, fields: Dict[str, Any]) -> None:
    sets: Dict[str, Any] = {}
    if fields.get("name"):
        sets["name"] = fields["name"].strip()
    if "cnpj" in fields:
        sets["cnpj"] = pimp.normalize_cnpj(fields["cnpj"])
    if not sets:
        return
    cols = ", ".join(f"{k} = ?" for k in sets)
    await db.execute(f"UPDATE pension_funds SET {cols} WHERE id = ?", (*sets.values(), fund_id))


async def add_balance(
    db: Database, fund_id: int, origin: str, when: str, amount: float,
    quota: Optional[float] = None,
) -> int:
    """Saldo informado à mão. Substitui um saldo da mesma origem na mesma data: corrigir
    um número digitado errado não pode exigir apagar antes."""
    await db.execute(
        "DELETE FROM pension_balances WHERE fund_id = ? AND origin = ? AND date = ?",
        (fund_id, origin, when),
    )
    return await db.insert(
        """INSERT INTO pension_balances
               (fund_id, statement_id, origin, date, amount, quota, quotas, role, created_at)
           VALUES (?, NULL, ?, ?, ?, ?, NULL, 'reported', ?)""",
        (fund_id, origin, when, float(amount), quota, _now()),
    )


async def add_movement(
    db: Database, fund_id: int, origin: str, kind: str, when: str, amount: float,
) -> int:
    valor = abs(float(amount)) if kind == "contribution" else -abs(float(amount))
    try:
        return await db.insert(
            """INSERT INTO pension_movements
                   (fund_id, statement_id, origin, kind, date, quota_date, amount, quota,
                    quotas, aggregate, period_start, description, created_at)
               VALUES (?, NULL, ?, ?, ?, NULL, ?, NULL, NULL, 0, NULL, 'lançamento manual', ?)""",
            (fund_id, origin, kind, when, valor, _now()),
        )
    except sqlite3.IntegrityError as exc:
        raise ValueError("já existe um lançamento igual nesta data.") from exc


async def delete_entry(db: Database, kind: str, entry_id: int) -> bool:
    tabela = "pension_balances" if kind == "balance" else "pension_movements"
    linha = await db.fetchone(f"SELECT id FROM {tabela} WHERE id = ?", (entry_id,))
    if linha is None:
        return False
    await db.execute(f"DELETE FROM {tabela} WHERE id = ?", (entry_id,))
    return True


async def delete_statement(db: Database, statement_id: int) -> bool:
    """Desfaz uma importação: saldos e movimentos dela saem junto (ON DELETE CASCADE).

    Movimento que dois extratos sobrepostos traziam foi gravado só pelo primeiro; apagar
    esse primeiro o leva junto. Reimportar o outro o devolve."""
    linha = await db.fetchone("SELECT id FROM pension_statements WHERE id = ?", (statement_id,))
    if linha is None:
        return False
    await db.execute("DELETE FROM pension_statements WHERE id = ?", (statement_id,))
    return True


# --- importação ---------------------------------------------------------------------


def _fill_account(conn: sqlite3.Connection, p: PensionImport) -> Tuple[int, bool]:
    """Cria a conta, ou completa só os campos VAZIOS de uma existente: o que o usuário
    editou na tela (nome, saída, fator) nunca é sobrescrito por um extrato."""
    a = p.account
    campos = {
        "name": a.name.strip(), "institution": a.institution, "sponsor": a.sponsor,
        "plan_type": a.plan_type, "tax_regime": a.tax_regime, "start_date": a.start_date,
        "retirement_date": a.retirement_date, "income_type": a.income_type,
        "income_factor": a.income_factor,
    }
    row = conn.execute("SELECT * FROM pension_accounts WHERE key = ?", (a.key,)).fetchone()
    if row is None:
        cur = conn.execute(
            f"""INSERT INTO pension_accounts (key, {', '.join(campos)}, created_at)
                VALUES (?, {', '.join('?' for _ in campos)}, ?)""",
            (a.key, *campos.values(), _now()),
        )
        return int(cur.lastrowid), True
    vazios = {k: v for k, v in campos.items() if v is not None and row[k] is None}
    if vazios:
        conn.execute(
            f"UPDATE pension_accounts SET {', '.join(f'{k} = ?' for k in vazios)} WHERE id = ?",
            (*vazios.values(), row["id"]),
        )
    return int(row["id"]), False


def _fill_fund(conn: sqlite3.Connection, account_id: int, f) -> int:
    cnpj = pimp.normalize_cnpj(f.cnpj)
    returns = f.returns.model_dump(by_alias=True) if f.returns else None
    row = conn.execute(
        "SELECT * FROM pension_funds WHERE account_id = ? AND key = ?", (account_id, f.key)
    ).fetchone()
    if row is None:
        cur = conn.execute(
            """INSERT INTO pension_funds (account_id, key, name, cnpj, admin_fee, returns_json)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (account_id, f.key, f.name.strip(), cnpj, f.admin_fee,
             json.dumps(returns) if returns else None),
        )
        return int(cur.lastrowid)
    sets: Dict[str, Any] = {}
    if cnpj and not row["cnpj"]:
        sets["cnpj"] = cnpj
    if f.admin_fee is not None:
        sets["admin_fee"] = f.admin_fee
    if returns:  # a rentabilidade informada mais NOVA vence
        try:
            atual = json.loads(row["returns_json"] or "{}")
        except (TypeError, ValueError):
            atual = {}
        if (returns.get("as_of") or "") >= (atual.get("as_of") or ""):
            sets["returns_json"] = json.dumps(returns)
    if sets:
        conn.execute(
            f"UPDATE pension_funds SET {', '.join(f'{k} = ?' for k in sets)} WHERE id = ?",
            (*sets.values(), row["id"]),
        )
    return int(row["id"])


def _write(conn: sqlite3.Connection, p: PensionImport, report: PensionImportReport) -> None:
    account_id, criada = _fill_account(conn, p)
    report.account_id, report.account_created = account_id, criada
    st = p.statement
    existente = conn.execute(
        """SELECT id FROM pension_statements
            WHERE account_id = ? AND source = ? AND period_end = ?
              AND COALESCE(period_start, '') = COALESCE(?, '')""",
        (account_id, p.source, st.period_end, st.period_start),
    ).fetchone()
    if existente:
        statement_id = int(existente["id"])
    else:
        statement_id = int(conn.execute(
            """INSERT INTO pension_statements
                   (account_id, source, period_start, period_end, issued, file, imported_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (account_id, p.source, st.period_start, st.period_end, st.issued, st.file, _now()),
        ).lastrowid)
    report.statement_id = statement_id

    for f in p.funds:
        fund_id = _fill_fund(conn, account_id, f)
        for b in f.balances:
            cur = conn.execute(
                """INSERT OR IGNORE INTO pension_balances
                       (fund_id, statement_id, origin, date, amount, quota, quotas, role,
                        created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (fund_id, statement_id, b.origin, b.date, b.amount, b.quota, b.quotas,
                 b.role, _now()),
            )
            if cur.rowcount:
                report.balances.new += 1
            else:
                report.balances.duplicate += 1
        detalhados = [m for m in f.movements if not m.aggregate]
        for m in f.movements:
            cur = conn.execute(
                """INSERT OR IGNORE INTO pension_movements
                       (fund_id, statement_id, origin, kind, date, quota_date, amount, quota,
                        quotas, aggregate, period_start, description, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (fund_id, statement_id, m.origin, m.kind, m.date, m.quota_date, m.amount,
                 m.quota, m.quotas, int(m.aggregate), m.period_start, m.description, _now()),
            )
            if cur.rowcount:
                report.movements.new += 1
            else:
                report.movements.duplicate += 1
        # Detalhe mensal que cobre um período que só existia somado substitui o total:
        # os dois juntos contariam o mesmo dinheiro duas vezes.
        if detalhados:
            datas = sorted(m.date for m in detalhados if m.kind == "contribution")
            if datas:
                agregados = conn.execute(
                    """SELECT id, period_start, date FROM pension_movements
                        WHERE fund_id = ? AND aggregate = 1 AND kind = 'contribution'""",
                    (fund_id,),
                ).fetchall()
                for ag in agregados:
                    cobre = (
                        datas[0] <= _plus_days(ag["period_start"], 31)
                        and datas[-1] >= _plus_days(ag["date"], -31)
                    )
                    if cobre:
                        conn.execute("DELETE FROM pension_movements WHERE id = ?", (ag["id"],))
                        report.replaced_aggregates += 1


def _plus_days(iso: str, n: int) -> str:
    from datetime import timedelta

    return (date.fromisoformat(iso) + timedelta(days=n)).isoformat()


async def import_statement(
    db: Database, p: PensionImport, today: date, dry_run: bool = False
) -> PensionImportReport:
    erros, avisos = pimp.validate(p, today)
    report = PensionImportReport(ok=not erros, dry_run=dry_run, errors=erros, warnings=avisos)
    if erros:
        return report

    def run(conn: sqlite3.Connection) -> None:
        _write(conn, p, report)

    await db.transaction(run, commit=not dry_run)
    if report.replaced_aggregates:
        report.warnings.append(
            f"{report.replaced_aggregates} total(is) de período substituído(s) pelo detalhe mensal."
        )
    return report


# --- cotas da CVM -------------------------------------------------------------------


async def tracked_cnpjs(db: Database) -> List[str]:
    rows = await db.fetchall(
        """SELECT DISTINCT f.cnpj FROM pension_funds f
             JOIN pension_accounts a ON a.id = f.account_id
            WHERE f.cnpj IS NOT NULL AND f.cnpj <> ''"""
    )
    return [r["cnpj"] for r in rows]


async def quotes_for(db: Database, cnpj: str) -> List[Dict[str, Any]]:
    return await db.fetchall(
        "SELECT date, quota FROM pension_quotes WHERE cnpj = ? ORDER BY date", (cnpj,)
    )


async def last_quote_dates(db: Database) -> Dict[str, str]:
    rows = await db.fetchall("SELECT cnpj, MAX(date) AS d FROM pension_quotes GROUP BY cnpj")
    return {r["cnpj"]: r["d"] for r in rows}


async def earliest_data_date(db: Database, cnpj: str) -> Optional[str]:
    row = await db.fetchone(
        """SELECT MIN(d) AS d FROM (
               SELECT MIN(b.date) AS d FROM pension_balances b
                 JOIN pension_funds f ON f.id = b.fund_id WHERE f.cnpj = ?
               UNION ALL
               SELECT MIN(m.date) FROM pension_movements m
                 JOIN pension_funds f ON f.id = m.fund_id WHERE f.cnpj = ?)""",
        (cnpj, cnpj),
    )
    return row["d"] if row else None


async def save_quotes(db: Database, rows: Iterable[Tuple[str, str, float]]) -> int:
    linhas = list(rows)
    if not linhas:
        return 0

    def run(conn: sqlite3.Connection) -> int:
        conn.executemany(
            """INSERT INTO pension_quotes (cnpj, date, quota) VALUES (?, ?, ?)
               ON CONFLICT(cnpj, date) DO UPDATE SET quota = excluded.quota""",
            linhas,
        )
        return len(linhas)

    return await db.transaction(run)
