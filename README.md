# 今天吃啥？EatToday

南京航空航天大学《软件工程原理与应用课程设计》项目

一个人吃饭时，可以按预算、口味和忌口挑菜，搭配一餐，吃完再记实际份量。多人聚餐时，成员先对菜品表态，房主可以快速确认一套搭配，也可以组织投票。网页和鸿蒙客户端连接同一个后端，共享房间状态。

## 主要功能

| 场景 | 可以做什么 |
| --- | --- |
| 个人选餐 | 在 312 道样例菜品中搜索，查看推荐理由，转盘随机选菜，按类别管理收藏 |
| 搭配一餐 | 设置整餐预算，预览换菜价差，锁定菜品后补齐，保存或复制餐单 |
| 多人聚餐 | 通过邀请码加入，提交口味和人均上限，反馈喜欢或反对，申请必选菜，投票或快速决定 |
| 饮食记录 | 从餐单勾选实际吃过的菜，按克数换算营养，查看每日摄入和近七日趋势 |
| 图片识别 | 用 RapidOCR 读取菜单和包装营养成分表，核对识别结果后再使用 |
| 个人设置 | 注册登录、密保找回、长期偏好、忌口、身体资料和每日能量参考 |

## 快速启动

以下命令在 Windows PowerShell 中执行。验证环境使用 Python 3.14.3。首次安装依赖需要联网。

```powershell
git clone https://github.com/cncjdkyyy/EatToday.git
cd EatToday
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

已下载源码的用户可直接进入包含 `requirements.txt` 的目录，从创建虚拟环境开始。

### SQLite 快速体验

在未设置 `DATABASE_URL` 的终端执行以下命令。程序会在项目目录创建 `eat.db`，自动初始化数据，无需手动导入 SQL。

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app
```

打开 [应用首页](http://127.0.0.1:8000/) 或 [接口文档](http://127.0.0.1:8000/docs)。游客可以搜索菜品。注册时需要填写账号、密码和密保信息。使用期间保留终端，结束时按 Ctrl+C。

### MySQL 本地运行

安装 MySQL Server 8.0 并完成上述 Python 环境配置后，双击 [start.cmd](start.cmd)。脚本启动独立的 MySQL 实例和后端，并打开浏览器。若找不到服务端程序，按本机安装位置指定路径。

```powershell
$env:MYSQLD = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe"
.\start.cmd
```

- SQLite 和 MySQL 各自保存账号与房间。切换前先停止旧服务，否则启动器可能直接打开 8000 端口上已有的应用。
- [local_mysql.py](local_mysql.py) 默认使用 13386 端口，测试实例使用 13387。纯 ASCII 项目路径使用 `.local`，含中文的路径默认使用 `D:/EatToday-runtime` 下的独立目录，可用 `EATTODAY_RUNTIME_DIR` 指定可写位置。请勿上传运行目录、口令和本机签名文件。

## 多人协同

**单机体验**　用 Edge 普通窗口和 InPrivate 窗口打开同一个首页，分别登录两个测试账号。普通标签页可能共享登录状态。

**多设备连接**　所有设备连接同一可信 Wi-Fi 或热点。先停止原服务，在主机执行 `ipconfig` 查看当前网卡的 IPv4 地址。将下例中的地址替换为实际地址，选择一条命令启动。

```powershell
# SQLite
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 192.168.1.20 --port 8000
# MySQL
.\.venv\Scripts\python.exe local_mysql.py uvicorn backend.main:app --host 192.168.1.20 --port 8000
```

所有人访问同一个主机地址，例如 `http://192.168.1.20:8000/`。手机上的 `127.0.0.1` 指向手机自身。连接失败时检查热点设备隔离和主机防火墙的专用网络规则。只需开放应用端口，无需开放数据库端口。示例使用明文 HTTP，请仅在可信网络中使用测试账号，避免暴露到公网。

1. 房主创建聚餐，其他成员输入邀请码加入并提交条件。假设两人平摊，整桌预算 200 元，一人上限 50 元，另一人不限，实际整桌上限为 100 元。
2. 成员对候选菜品表态。生成搭配时排除被反对的菜，必选菜与反对意见冲突时先处理冲突。待审批的加菜申请由房主处理。
3. 房主可预览一套搭配并确认，或发起投票。每人一票，结束前可改票。换批成功后旧票失效，找不到新方案时保留原投票。
4. 投票结束后由房主确认最高票方案，平票时从并列第一中选择。保存后的清单只读，可复制或导出。需要继续选餐时开启下一轮。

## 技术栈与系统架构

网页使用 HTML、CSS 和 JavaScript。鸿蒙端用 ArkTS 和 ArkUI 提供导航、相册选择和剪贴板交互，通过 Web 组件加载业务页面。后端由 Uvicorn 运行 FastAPI 服务，通过 SQLAlchemy 访问数据库。

```mermaid
flowchart TD
    A[网页浏览器] -->|HTTP| C[FastAPI]
    B[鸿蒙客户端] -->|HTTP| C
    C --> D[账号与饮食记录]
    C --> E[推荐与套餐组合]
    C --> F[多人房间与投票]
    C --> G[营养分析与文字识别]
    D --> H[SQLAlchemy]
    E --> H
    F --> H
    H --> I[(SQLite 或 MySQL)]
    F -->|WebSocket 通知| A
    F -->|WebSocket 通知| B
```

- **推荐规则**　先排除超预算或与忌口冲突的菜品，再计算偏好得分。套餐按预算利用率、平均单菜得分、类别多样性和食材信息完整度排序，默认权重依次为 35%、30%、25%、10%。组合搜索限制枚举数量，返回最多三套方案，不能保证全局最优。
- **房间同步**　客户端通过 `/api/v1` 下的 HTTP 接口提交操作。服务端保存带版本的房间快照，通过 WebSocket 通知成员重新获取状态。在线连接保存在进程中，协同运行时使用单个 worker。

## 项目结构

| 路径 | 主要内容 |
| --- | --- |
| [backend](backend/) | 接口、数据模型、推荐、多人决策、营养与 OCR |
| [backend/site](backend/site/) | 网页结构、样式、交互脚本和插画 |
| [client](client/) | 鸿蒙客户端源码及构建配置 |
| [database](database/) | 菜品、营养样例、初始化 SQL 和导出脚本 |
| [tests](tests/) | 接口、规则、浏览器交互和布局回归 |
| [launch.py](launch.py) | Windows 启动检查与浏览器入口 |
| [requirements.txt](requirements.txt) | Python 依赖版本 |

## 鸿蒙客户端

使用 DevEco Studio 打开 [client](client/)，按 [工程配置](client/build-profile.json5) 准备 HarmonyOS SDK 26.0.1 和本机签名。构建并安装到匹配设备或模拟器后，在连接页填写电脑后端的局域网地址。指定 OpenHarmony 环境的构建及真机兼容性仍需单独验证。

## 自动化测试

使用独立的临时 SQLite 文件，避免测试数据写入日常使用的数据库。

```powershell
$env:PYTHONUTF8 = "1"
$env:DATABASE_URL = "sqlite:///" + (Join-Path $env:TEMP ((New-Guid).ToString() + ".db")).Replace("\", "/")
try {
    .\.venv\Scripts\python.exe -m pytest -q
} finally {
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
}
```

已安装 MySQL Server 8.0 时，可以用 `.\.venv\Scripts\python.exe local_mysql.py pytest -q` 运行独立的 MySQL 测试实例。

浏览器回归另需 Node.js、可供 Node 加载的 Playwright 和 Microsoft Edge。请在独立测试目录使用测试账号。[个人流程脚本](tests/browser_run.py) 会自动创建截图输出目录 `docs/`。[多人流程脚本](tests/run_room_desktop.py) 要求 `EATTODAY_TEST_OUTPUT` 指向 D 盘可写目录。

| 受测代码 | 环境 | 结果 |
| --- | --- | --- |
| `d5a3778` | SQLite，Python 3.14.3 | 95 项通过，1 条测试客户端弃用警告 |
| `c9a8764` | SQLite 和 MySQL 8.0.45 | 同一套 95 项用例在两库分别通过，各有 1 条弃用警告 |

两行对应不同版本，不能累加为独立用例数。上述结果不覆盖真实多设备无线网络、实拍菜单识别率或目标设备安装。

## 数据与使用边界

- 样例菜价、食材和营养数据仅供参考。明确设置忌口时会过滤配料不明的菜品，实际配料和过敏风险仍需向商家确认。
- 保存餐单不会增加热量。用户选择吃过的菜并填写克数后才计入摄入量。能量估算和健康建议不能代替医疗判断。
- OCR 在本地处理菜单和包装文字，图片最多 5,000,000 字节。识别后请人工核对，可手动修正或录入。暂不支持从无文字的菜肴照片判断菜名和热量。设置 `OCR_ENABLED=0` 可关闭自动识别。
