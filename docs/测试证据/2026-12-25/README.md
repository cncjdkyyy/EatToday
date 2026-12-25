# 今天吃啥 · 主分支测试证据（2026 年 12 月 25 日）

受测代码为 [c9a8764](https://github.com/cncjdkyyy/EatToday/commit/c9a876466d56bc7fe9370fa782586925f064822b)。测试环境为 Windows、Python 3.14.3、FastAPI 0.168.1、pytest 9.2.0、SQLite 3.50.4 和 Edge。每套浏览器测试使用独立 SQLite 文件及本机回环服务。报告中的 M01—M08 为场景索引，浏览器断言、布局检查与截图均不累加到 pytest 总数。

## 结果与复核位置

| 证据 | 复核内容 |
| --- | --- |
| [sqlite.txt](sqlite.txt) | 本轮独立复跑 95 项全部通过，100.17 秒，1 条 Starlette TestClient 弃用警告。仅将本地仓库绝对路径替换成占位符。 |
| [browser.txt](browser.txt) | 个人选餐、收藏、饮食、菜单文字核对及多人投票主流程。 |
| [personal-meals.json](personal-meals.json) | M01、M02、M06。两步注册、锁定补齐、餐单持久化与部分记账、连续录入、删除确认、包装营养复用及五种宽度检查。 |
| [rooms.json](rooms.json) | M04、M08。24 个检查点，13 组布局，含拒绝旧票与模拟离线恢复。 |
| [room-choices.json](room-choices.json) | M04、M05。候选池、忌口与检索、换批、快速决定及四种投票布局。 |
| [fresh.txt](fresh.txt) 与 [fresh.cjs](fresh.cjs) | M03。两种视口、分类收藏、双房间切换。三条记录按 174、130、26 千卡除以 330，进度值取整为 53%、39%、8%。 |
| [rooms.txt](rooms.txt) 与 [rooms.cjs](rooms.cjs) | 两个会话取消快速预览后继续投票，改投后方案 2 获两票，房主保存，两端历史相同。 |
| [SHA256.txt](SHA256.txt) | 本目录除校验文件自身以外的文件摘要。 |

M07 的输入与断言见 tests/test_api.py 中的 test_nutrition_label_parser_and_record。千焦换算、包装文字解析及合成图片实验不能代替餐厅实拍识别率。未复测主分支 MySQL、历史并发计时、OpenHarmony 构建与真机、多台物理设备局域网。12 月 21 日和 23 日的记录保存在各自目录。

## 复现

在受测版本根目录按项目说明安装依赖，使用可加载 Playwright 的 Node.js、Microsoft Edge 及可用的中文字体。将本目录放在 docs/测试证据 下。以下 PowerShell 命令要求 D 盘有可写临时目录，沿用项目的 tests/run_room_desktop.py。输出包含测试数据库，不要整目录提交。

```powershell
$root = Join-Path 'D:/Temp' ('EatToday-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $root -Force | Out-Null
$env:PYTHONUTF8 = '1'
$env:DATABASE_URL = 'sqlite:///' + $root.Replace('\','/') + '/pytest.db'
$python = '.venv/Scripts/python.exe'
& $python -m pytest -v --tb=short
if ($LASTEXITCODE) { throw 'pytest 未通过' }
$proof = (Resolve-Path 'docs/测试证据/2026-12-25').Path
foreach ($case in 'core','personal-meals','room','room-choices','fresh','rooms') {
    $env:EATTODAY_TEST_OUTPUT = Join-Path $root $case
    $env:EATTODAY_TEST_SCENARIO = $case
    $env:EATTODAY_BROWSER_SCRIPT = switch ($case) {
        'core' { 'browser.cjs' }
        'personal-meals' { 'browser.cjs' }
        'room' { 'browser_room_desktop.cjs' }
        'room-choices' { 'browser_room_desktop.cjs' }
        default { Join-Path $proof "$case.cjs" }
    }
    & $python tests/run_room_desktop.py
    if ($LASTEXITCODE) { throw "未通过 $case" }
}
```

## 截图索引

图4-2 至图4-4 取自 rooms.cjs 的对话框、投票区及历史清单。其余来自 fresh.cjs 的浏览器视口和记录、收藏区域。使用临时账号，“小林”为测试昵称。未选用调整固定导航位置后另存的全页截图。图4-7 的空大厅与历史版界面相同，已在本轮重新采集。报价、日期和候选顺序以本次运行记录为准。

| 报告插图 | 运行截图 |
| --- | --- |

| 图4-1 | [390-home.png](390-home.png)、[390-recommend.png](390-recommend.png)、[390-combo.png](390-combo.png) |
| 图4-2 | [1440-quick.png](1440-quick.png) |
| 图4-3 | [1440-voting.png](1440-voting.png) |
| 图4-4 | [1440-saved.png](1440-saved.png) |
| 图4-5 | [1440-health.png](1440-health.png)、[1440-records.png](1440-records.png) |
| 图4-6 | [390-ocr.png](390-ocr.png) |
| 图4-7 | [390-lobby.png](390-lobby.png)、[390-two.png](390-two.png) |
| 图4-8 | [1440-two.png](1440-two.png) |
| 图4-9 | [390-health.png](390-health.png)、[390-me.png](390-me.png) |
| 图4-10 | [1440-stars.png](1440-stars.png) |
