from pathlib import Path
import json
from sqlalchemy.schema import CreateTable, CreateIndex
from sqlalchemy.dialects.mysql import dialect
from backend.store import Base
from backend.rules import seed

sql = [
    "CREATE DATABASE IF NOT EXISTS eat_today CHARACTER SET utf8mb4",
    "USE eat_today",
    "SET NAMES utf8mb4",
]
for table in Base.metadata.sorted_tables:
    sql.append(str(CreateTable(table).compile(dialect=dialect())))
    for idx in table.indexes:
        sql.append(str(CreateIndex(idx).compile(dialect=dialect())))
for row in seed():
    row["ingredients"] = json.dumps(row["ingredients"], ensure_ascii=False)
    sql.append(
        "INSERT INTO dishes ("
        + ",".join(row)
        + ") VALUES ("
        + ",".join(
            str(v) if type(v) == int else "'" + v.replace("'", "''") + "'"
            for v in row.values()
        )
        + ")"
    )
sql.append(
    """UPDATE dishes SET nutrition=JSON_OBJECT('energy_kcal',116,'source','北京市卫健委《喝粥有营养吗？》2024-11-21') WHERE name='米饭'"""
)
Path("database/init.sql").write_text(
    ";\n".join(
        "\n".join(line.rstrip() for line in statement.splitlines()) for statement in sql
    )
    + ";\n",
    encoding="utf8",
)
