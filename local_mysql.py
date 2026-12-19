"""Start a private MySQL instance for this checkout only."""

import os, sys, secrets, subprocess, time, shutil, socket
from pathlib import Path
import pymysql

root = Path(__file__).resolve().parent
os.chdir(root)
import hashlib

folder = (
    Path(os.getenv("EATTODAY_RUNTIME_DIR", "D:/EatToday-runtime"))
    / ("EatToday_" + hashlib.sha256(str(root).encode()).hexdigest()[:12])
    if not str(root).isascii()
    else root / ".local"
)
print(folder)
folder.mkdir(parents=True, exist_ok=True)
port = 13387 if {"pytest", "tests.browser_run"} & set(sys.argv) else 13386
if port == 13387:
    folder = folder / "tests"
    folder.mkdir(parents=True, exist_ok=True)
default_mysql = (
    Path(os.environ.get("ProgramFiles", "C:/Program Files"))
    / "MySQL/MySQL Server 8.0/bin/mysqld.exe"
)
server = Path(
    os.getenv("MYSQLD")
    or shutil.which("mysqld")
    or (
        default_mysql
        if default_mysql.is_file()
        else "D:/Programs/software/mysql/mysql-8.0.45-winx64/bin/mysqld.exe"
    )
)
if not server.is_file():
    sys.exit("没有找到 MySQL Server。请按 README 设置 MYSQLD，或使用 SQLite 快速试用。")
data = folder / "data"
key = folder / "password"
if not key.exists():
    key.write_text(secrets.token_hex(24))
pwd = key.read_text().strip()
args = [
    str(server),
    "--no-defaults",
    "--datadir=" + str(data),
    "--bind-address=127.0.0.1",
    "--port=" + str(port),
    "--mysqlx=OFF",
    "--secure-file-priv=NULL",
    "--console",
]
with socket.socket() as sock:
    if sock.connect_ex(("127.0.0.1", port)) == 0:
        sys.exit("测试端口已占用")
sql = folder / "init.sql"
sql.write_text(
    "ALTER USER 'root'@'localhost' IDENTIFIED BY '"
    + pwd
    + "';\nCREATE DATABASE IF NOT EXISTS eat_today CHARACTER SET utf8mb4;\nCREATE USER IF NOT EXISTS 'eat'@'localhost' IDENTIFIED BY '"
    + pwd
    + "';\nGRANT ALL ON eat_today.* TO 'eat'@'localhost';\n"
)
with (folder / "mysql.log").open("ab") as log:
    if not data.exists():
        subprocess.run(args + ["--initialize-insecure"], check=True, stderr=log)
    proc = subprocess.Popen(args + ["--init-file=" + str(sql)], stderr=log)
    try:
        for _ in range(100):
            if proc.poll() != None:
                sys.exit("check mysql.log")
            try:
                con = pymysql.connect(
                    host="127.0.0.1",
                    port=port,
                    user="root",
                    password=pwd,
                    database="eat_today",
                )
                break
            except pymysql.Error:
                time.sleep(0.2)
        else:
            sys.exit("启动超时")
        print("MySQL", con.get_server_info(), flush=True)
        os.environ["DATABASE_URL"] = (
            f"mysql+pymysql://eat:{pwd}@127.0.0.1:{port}/eat_today?charset=utf8mb4"
        )
        try:
            result = subprocess.call(
                [
                    sys.executable,
                    "-m",
                    *(sys.argv[1:] or ["uvicorn", "backend.main:app"]),
                ]
            )
        finally:
            with con.cursor() as c:
                c.execute("SHUTDOWN")
            proc.wait(timeout=20)
        sys.exit(result)
    finally:
        if proc.poll() is None:
            proc.terminate()
