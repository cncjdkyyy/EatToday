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
def literal(v):
    if type(v) == int:
        return str(v)
    if isinstance(v, (dict, list)):
        v = json.dumps(v, ensure_ascii=False)
    elif v is None:
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


for row in seed():
    row["ingredients"] = json.dumps(row["ingredients"], ensure_ascii=False)
    row["nutrition"] = json.dumps(row["nutrition"], ensure_ascii=False)
    sql.append(
        "INSERT INTO dishes ("
        + ",".join(row)
        + ") VALUES ("
        + ",".join(literal(v) for v in row.values())
        + ")"
    )
Path("database/init.sql").write_text(
    ";\n".join(
        "\n".join(line.rstrip() for line in statement.splitlines()) for statement in sql
    )
    + ";\n",
    encoding="utf8",
    newline="\n",
)
