# 今天吃啥 · 主分支数据库复测证据（2026 年 12 月 26 日）

受测代码为 `c9a8764`（2026 年 12 月 25 日主分支），与 `docs/测试证据/2026-12-25/` 为同一版本。本次在同机环境补跑 SQLite 与 MySQL 8.0.45 两套数据库，用于确认主分支的数据库兼容性。

| 记录 | 环境 | 结果 |
| --- | --- | --- |
| [sqlite.txt](sqlite.txt) | Windows，Python 3.14.3，pytest 9.2.0，隔离 SQLite 文件 | 95 项通过，用时 105.16 秒，1 条 Starlette TestClient 弃用警告 |
| [mysql.txt](mysql.txt) | Windows，Python 3.14.3，pytest 9.2.0，MySQL 8.0.45（`local_mysql.py` 启动的独立实例） | 95 项通过，用时 132.57 秒，1 条 Starlette TestClient 弃用警告 |

两套日志均按 `pytest -v --tb=short` 生成，仅将本机仓库绝对路径与 MySQL 运行目录替换为占位符。用例编号与报告表3-6、表3-7 的 TC/EC 编号一一对应，原 T 编号见 `docs/测试证据/2026-12-21/用例索引.txt`。

## 未覆盖内容

本次只补测数据库兼容性，不替代 OpenHarmony 目标环境构建与真机安装、真实多设备局域网、实拍菜单与包装识别验证。12 月 25 日的四套 Edge 回归与运行截图仍见 `docs/测试证据/2026-12-25/README.md`。

## 复现

在仓库根目录执行（需要 MySQL 8.0，或设置 `MYSQLD` 指向 `mysqld.exe`）：

```powershell
$env:PYTHONUTF8 = '1'
$out = Join-Path $env:TEMP ('EatToday-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out -Force | Out-Null
$env:DATABASE_URL = 'sqlite:///' + $out.Replace('\','/') + '/pytest.db'
.\.venv\Scripts\python.exe -m pytest -v --tb=short
Remove-Item Env:DATABASE_URL
.\.venv\Scripts\python.exe local_mysql.py pytest -v --tb=short
```
