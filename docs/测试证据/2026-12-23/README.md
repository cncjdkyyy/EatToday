# 2026-12-23 评审分支验证

[受测代码 0a5f11a](https://github.com/cncjdkyyy/EatToday/commit/0a5f11add4d113f950a4178997b3b62dbc0ac003) · [正式报告](../../正式报告/) · [12 月 21 日历史基线](../2026-12-21/README.md)

Windows 本机，临时 SQLite。pytest 在提交后执行，两套 Edge 回归在提交前对同一版界面执行。报告整理时在该提交上补跑双端脚本并重新截图。浏览器检查点、视口数和截图均不计入 pytest 用例数。

| 记录 | 如何核查 | 实测 |
| --- | --- | --- |
| [SQLite 逐项日志](sqlite.txt) | 按文件名与函数名检索。test_api、test_experience、test_health_plan、test_local_regression 各 36、10、10、22 项 | 78 项通过，43.65 秒。1 条 Starlette TestClient 使用 httpx 的弃用警告。本机项目路径替换为点号 |
| [主流程](browser.txt) | tests/browser.cjs，游客搜菜、套餐换菜、注册、推荐、记录、转盘、识别核对、入房及保存 | Edge 输出 PASS |
| [协同与布局](rooms.json) | tests/browser_room_desktop.cjs，查看 checks 与 layouts。成员越权设置返回 403，旧票返回 409，离线禁写、重连回读 | 24 个检查点，13 组布局，errors 为空 |
| [双端脚本](review.cjs) · [输出](review.txt) | 分别从 390 × 844 和 1440 × 900 启动，记录米饭 150 克，选清淡和 25 元，检查预算回填，保存自定义参考 1950 kcal，打开个人设置。创建两间房，确认当前行唯一，切换后点返回 | 两轮均输出 two rooms OK，错误数组为空 |

双房间列表另以 320、360、375、390、430、767、768、1024、1440 像素宽度检查标题单行及脚本指定容器的横向溢出（容差 2 像素）。脚本启用减少动态效果，未对自动轮播周期计时。截图取自正常视口，示例昵称和餐次为测试数据。

| 页面 | 桌面 | 移动视口 |
| --- | --- | --- |
| 个人选餐 | [首页](1440-home.png) | [首页](390-home.png) |
| 页内推荐 | [结果](1440-recommend.png) | [结果](390-recommend.png) |
| 无房间 | [创建与加入](1440-lobby.png) | [加入与创建](390-lobby.png) |
| 我的聚餐 | [双房间](1440-two.png) | [双房间](390-two.png) |
| 健康管理 | [饮食分析](1440-health.png) | [记录与趋势](390-health.png) |
| 我的 | [资料与安全](1440-me.png) | [资料与安全](390-me.png) |

## 报告插图

以下图号对应评审版测试报告。12 月 21 日证据目录内的图号只对应当时的报告。各图来自独立测试场景，预算、忌口和记录按所在场景解读。

| 图号 | 界面与来源 |
| --- | --- |
| 图4-1 | [首页](390-home.png)、[页内推荐](390-recommend.png)取自 review.cjs。[四人换菜](390-combo.png)取自 tests/browser.cjs 的 combo.png，四项合计 164 元，余额 36 元 |
| 图4-2 | [共同编辑本桌菜单](1440-table.png)，房主加菜，另一会话收到一条草稿 |
| 图4-3 | [整套投票](1440-voting.png)，成员由方案 1 改投方案 2，房主也选方案 2 |
| 图4-4 | [确认与保存](1440-saved.png)，两端回读历史一致 |
| 图4-5 | [桌面饮食分析](1440-health.png)，米饭 150 克对应 174 千卡 |
| 图4-6 | [上传超限后保留手填文字](390-ocr.png)，来自 tests/browser.cjs 的 ocr.png，未使用实拍菜单 |
| 图4-7 | [无房间](390-lobby.png)与[已有两间房](390-two.png) |
| 图4-8 | [桌面聚餐大厅](1440-two.png) |
| 图4-9 | [健康管理](390-health.png)与[我的](390-me.png) |

图4-2 至图4-4 来自 0a5f11a 上的[双会话补验脚本](rooms-view.cjs)与[通过记录](rooms-view.txt)。在 1440 × 1050 视口直接截取房间操作区，排除含邀请码的顶栏。两名测试成员先查看同一份草稿，再切换到候选投票。脚本检查改票、仅房主可保存和两端历史一致，不增加 pytest 用例数。首次取图因页面顶栏包含邀请码而中止，改用操作区取图后完整通过。

## 独立复现

在评审分支按[项目说明](../../../README.md)安装 Python 依赖，另备 Edge、Node.js、npm 和可写 D 盘。用新 PowerShell 窗口在仓库根目录执行。脚本为浏览器各建一个临时库。完成后关闭窗口，输出目录中的数据库与服务日志仅供本地核查。

~~~powershell
$py = ".\.venv\Scripts\python.exe"
$out = "D:/EatToday-tests/" + [guid]::NewGuid().ToString("N")
New-Item -ItemType Directory -Path $out | Out-Null
$env:PYTHONUTF8 = "1"
$env:DATABASE_URL = "sqlite:///$out/cases.db"
& $py -m pytest -v -s tests
if ($LASTEXITCODE -ne 0) { throw "pytest 失败" }
npm install --no-save --package-lock=false playwright
foreach ($case in @("browser.cjs","browser_room_desktop.cjs","../docs/测试证据/2026-12-23/review.cjs","../docs/测试证据/2026-12-23/rooms-view.cjs")) {
    $env:EATTODAY_BROWSER_SCRIPT = $case
    $env:EATTODAY_TEST_OUTPUT = "$out/" + [IO.Path]::GetFileNameWithoutExtension($case)
    & $py tests/run_room_desktop.py
    if ($LASTEXITCODE -ne 0) { throw "检查失败 $case" }
}
~~~

本版未复测 MySQL、三房并发及历史性能指标。浏览器模拟不覆盖目标 SDK 构建、真机或真实多设备联网。合成菜单 OCR 不证明实拍准确率，未实现无文字单菜分类。
