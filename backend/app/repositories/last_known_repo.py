"""Último valor conhecido de uma fonte externa (tabela `last_known`, v13).

Guarda o que a tela precisa continuar mostrando quando o provedor cai, com a data em que
foi lido. Quem decide QUANDO usar a cópia é o serviço que a consome; aqui só se persiste.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from app.repositories.db import Database


async def get(db: Database, key: str) -> Optional[Dict[str, Any]]:
    """`{'value', 'as_of', 'source'}` ou `None`. JSON corrompido conta como ausente."""
    row = await db.fetchone(
        "SELECT value_json, as_of, source FROM last_known WHERE key = ?", (key,)
    )
    if not row:
        return None
    try:
        value = json.loads(row["value_json"])
    except (TypeError, ValueError):
        return None
    return {"value": value, "as_of": row["as_of"], "source": row["source"]}


async def put(db: Database, key: str, value: Any, source: Optional[str] = None) -> None:
    await db.execute(
        """
        INSERT INTO last_known (key, value_json, as_of, source) VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json, as_of = excluded.as_of, source = excluded.source
        """,
        (key, json.dumps(value), datetime.now(timezone.utc).isoformat(), source),
    )
