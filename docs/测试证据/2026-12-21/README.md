# 2026-12-21 测试证据

[返回项目说明](../../../README.md) · [软件测试报告](../../正式报告/今天吃啥_软件测试报告.docx) · [用例索引](用例索引.txt) · [受测文件校验值](SHA256.txt)

受测版本为 `0f144c1`。报告按独立场景计数，37 项功能与性能用例、21 项异常与边界用例、4 项专项合计 62 项。前 58 项分别在两个数据库执行，共 116 次。专项中的操作检查点和视口数不重复计入总数。

## 从报告查到原始结果

在[索引](用例索引.txt)中找到编号，复制右侧的 `文件名::函数名`，在两份日志里搜索。T01–T41 沿用早期编号，T42–T47 来自 `417439d`，T48–T58 来自 `0f144c1`。例如 T48 对应 `test_pending_blocks_vote`，验证有待处理申请时无法开票。

| 自动化记录 | 通过 | 总耗时 | 推荐 P95 | 套餐 P95 |
| --- | ---: | ---: | ---: | ---: |
| [SQLite](sqlite.txt) | 58/58 | 19.68 秒 | 11.07 ms | 22.16 ms |
| [MySQL 8.0.45](mysql.txt) | 58/58 | 21.33 秒 | 13.49 ms | 22.68 ms |

T24 每个接口各采样 20 次。两份日志各有 1 条 Starlette 测试客户端弃用警告。S03 另有 27 条 WebSocket 连接用法警告。日志中的本机路径已作脱敏处理。

| 专项 | 核对内容 | 证据 |
| --- | --- | --- |
| S01 | Edge 主流程，覆盖游客搜菜、换菜、份量、识别、投票及重复导入 | [通过记录](browser.txt) · [脚本](../../../tests/browser.cjs) |
| S02 | 24 个协同检查点、13 组布局，覆盖 320 至 1920 像素 | [逐项结果](desktop-room-results.json) · [脚本](../../../tests/browser_room_desktop.cjs) |
| S03 | 3 个房间各 8 条连接，每间更新 10 次。离线时其余 7 人投票，重连后均读到 7 票 | [日志](rooms.txt) · [脚本](rooms24.py) |
| S04 | 320 × 640 下，账号、偏好、套餐、识别结果、记录五个弹窗的横向溢出均为 0 像素 | [日志](narrow.txt) · [脚本](narrow.cjs) |

| 房间 | 广播并读取快照最大耗时 | 重连并读取快照 |
| --- | ---: | ---: |
| 1 | 65.69 ms | 102.38 ms |
| 2 | 68.21 ms | 19.24 ms |
| 3 | 65.74 ms | 56.94 ms |

S03 为本机回环短时模拟，计时不含设备绘制。日志中的 `test_rooms_5825312.py` 是归档前的脚本名。以上数据不能推算实际无线网络延迟。T31 使用合成菜单，实拍菜单、包装配料、目标系统安装和多设备断网恢复仍需单独取证。

## 报告截图

| 图号 | 文件 |
| --- | --- |
| 图 4-1 | [个人推荐](personal.png) · [四人套餐](combo.png) |
| 图 4-2 | [投票方案](desktop-voting.png) |
| 图 4-3 | [已保存清单](desktop-saved.png) |
| 图 4-4 | [饮食分析](desktop-health.png) |

另存有[桌面个人页](desktop-personal.png)、[房间工作区](desktop-room.png)和[菜单核对](ocr.png)。移动视口由 Edge 模拟，截图未用于证明真机运行。

## 在 Windows 上复现

按[项目说明](../../../README.md)安装 Python 依赖。在仓库根目录新开一个 PowerShell 窗口，依次执行。输出使用独立目录，避免覆盖本次证据。请勿将 `DATABASE_URL` 指向日常使用的数据库。

### T01–T58 和 S03

```powershell
$py = ".\.venv\Scripts\python.exe"
$ev = "docs/测试证据/2026-12-21"
$out = "D:/EatToday-tests/" + [guid]::NewGuid().ToString("N")
New-Item -ItemType Directory -Path $out | Out-Null
$env:PYTHONUTF8 = "1"
$env:DATABASE_URL = "sqlite:///$out/cases.db"
& $py -m pytest -v -s tests
# MySQL Server 8.0 已安装时执行，需要时先设置 MYSQLD
& $py local_mysql.py pytest -v -s tests
# S03 单独启动服务，需要本机 18766 端口空闲
$env:DATABASE_URL = "sqlite:///$out/rooms.db"
& $py -m pytest -q -s "$ev/rooms24.py"
```

MySQL 启动器会为子进程设置专用连接，使用 13387 端口。SQLite 的独立路径只对当前 PowerShell 会话生效。全部专项执行完后请关闭该窗口，避免后续手动启动时沿用测试库。

### S01、S02 和 S04

在同一窗口关闭前执行下列步骤。需要 Edge、Node.js、npm 和 D 盘可写目录。三个流程分别生成独立数据库和日志，S04 通过相对路径从 `tests` 目录定位到证据脚本。

```powershell
npm install --no-save --package-lock=false playwright
foreach ($case in @("browser.cjs", "browser_room_desktop.cjs", "../$ev/narrow.cjs")) {
    $env:EATTODAY_BROWSER_SCRIPT = $case
    $env:EATTODAY_TEST_OUTPUT = "$out/" + [IO.Path]::GetFileNameWithoutExtension($case)
    & $py tests/run_room_desktop.py
    if ($LASTEXITCODE -ne 0) { throw "测试失败 $case" }
}
Write-Output $out
```

### 复核版本

在仓库根目录运行以下命令。无输出表示清单中的文件逐字节一致。若出现差异，先核对检出版本和 Git 换行符设置。校验清单只覆盖受测源文件、配置与数据。

```powershell
Get-Content -Encoding UTF8 "docs/测试证据/2026-12-21/SHA256.txt" | ForEach-Object {
    $hash, $path = $_ -split '  ', 2
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $hash) { Write-Output $path }
}
```
