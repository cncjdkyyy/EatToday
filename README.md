# 今天吃啥——基于 OpenHarmony 的个性化饮食推荐与多人协同决策系统

[小组协作指南](CONTRIBUTING.md) · [本机接口文档](http://127.0.0.1:8000/docs)

## 项目目录与资料

| 目录 | 修改内容 |
|---|---|
| backend/site | 网页布局、样式、交互 |
| backend | 用户、推荐、房间、识别和数据存储 |
| client | OpenHarmony 工程，仍需在目标 SDK 验证 |
| database | 模拟菜品、建表和导出脚本 |
| tests | 接口、算法和双浏览器测试 |
| [docs/正式报告](docs/正式报告) | 第一至第四份报告（前三份未修改） |
| [docs/课程要求](docs/课程要求) | 课程说明、课堂图片、第四份模板 |
| [docs/测试证据](docs/测试证据) | 历史截图和日志；本轮证据见下文D盘目录 |
| [第四份报告阶段稿](docs/今天吃啥_软件测试报告_阶段稿.docx) | 历史阶段稿，不代表2026-12-19本轮结果 |

本仓库含成员个人信息，仅供小组私下协作。请修改此目录内的文件，外层同名文件不会同步。`docs/build_report.py` 是历史固定数据预览脚本，不作为本轮结果来源。本轮第四份报告为 `docs/正式报告/今天吃啥_软件测试报告.docx`；备份、执行脚本和证据在 `D:/桌面/EatToday-local-fix-20261219`。

## 组员首次运行（Windows PowerShell）

在克隆下来的 EatToday 根目录执行。首次安装需要联网，推荐使用 Python 3.14。每台电脑单独创建虚拟环境。

```powershell
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m uvicorn backend.main:app
```

打开 http://127.0.0.1:8000 。未设置 DATABASE_URL 时此命令使用 SQLite，便于先看界面。按 Ctrl+C 停止。正式联调使用下方 MySQL 方式，两个数据库的账号互不相通。

## 已安装 MySQL 8.0 时

在资源管理器中双击原项目里的 start.cmd，启动后自动打开浏览器。如未弹出网页，请打开 http://127.0.0.1:8000 。首次启动要初始化独立数据库。使用两个独立窗口（普通和 InPrivate）注册两个不同的测试账号，密码至少六位。建议仅使用虚构信息。关闭时在控制台按 Ctrl+C。

若启动脚本未找到 MySQL，请在本目录用 PowerShell 执行以下命令，路径按实际安装位置填写。MYSQLD 指向实际 mysqld.exe，不能填 Workbench 或 mysql.exe。

```powershell
$env:MYSQLD="D:/Programs/software/mysql/mysql-8.0.45-winx64/bin/mysqld.exe"
.venv/Scripts/python local_mysql.py
```

local_mysql.py 复用 MySQL 程序，单独初始化数据目录、随机口令和本机端口 13386。测试使用 13387。含中文路径的工程默认使用 `D:/EatToday-runtime` 下 EatToday_ 开头的目录，可用 `EATTODAY_RUNTIME_DIR` 指定其他 D 盘目录，实际位置在启动时输出。不要分享其中的 password、init.sql 或数据库文件。无需修改本机 MySQL80 服务。手动部署到空库时可用 database/init.sql，或设置 DATABASE_URL 为专用 MySQL 连接后运行 .venv/Scripts/python -m uvicorn backend.main:app。没有指定连接且绕过 local_mysql.py 时使用 SQLite 开发库。

## 鸿蒙端需要先准备什么

1. 核对学习通的 OpenHarmony 版本、指定设备、模拟器要求以及是否接受 ArkUI + Web 混合应用。项目材料未指定具体版本。当前 client 暂以 API 12、Stage 工程为起点，未经 SDK 编译。不要据此认定课程要求 API 12。
2. 使用与目标设备配套的 DevEco Studio、OpenHarmony SDK、构建插件及 hdc。先验证空白 ArkTS 工程能构建并在目标设备运行。至少准备两个独立实例。DevEco Studio 选择打开 client 目录，按实际 SDK 调整 build-profile 和签名配置。不要把签名材料放进提交包。
3. 在可信测试局域网中运行以下命令，把示例 IP 替换为开发机实际局域网 IPv4。只允许测试设备访问服务端口，不要对公网开放。设备端填写相同地址，如 http://192.168.1.20:8000 。设备自己的 127.0.0.1 无法访问电脑。当前仅为明文 HTTP 实验环境，正式部署需 HTTPS/WSS。

```powershell
.venv/Scripts/python local_mysql.py uvicorn backend.main:app --host 192.168.1.20 --port 8000
```

ArkUI 提供连接、刷新和三栏导航，业务页由 FastAPI 提供，Web 组件承载。尚未验证目标系统的明文网络策略、文件选择、会话存储、WebSocket 和签名安装。无原生相机桥接。浏览器可先独立演示。

## 接口、数据与限制

启动后访问 /docs 查看接口。请求前缀 /api/v1，登录返回 Bearer 令牌，WebSocket /api/v1/ws/rooms/{id} 使用令牌首帧，收到事件后重新读取快照。输入金额以元计，返回金额字段为整数分。服务使用单 worker，在线状态在进程内维护。与报告三相比，房间成员、方案、票数和清单使用含版本号的 JSON 快照保存，偏好与限制保存在用户行中。服务端通过行锁和版本检查处理写入。房间以当前人数和最低人均上限约束预算。个人搭配按指定菜品数和总预算组合，不估算每人食量。

100 道菜均为课程模拟数据，不能用来判断真实过敏风险。米饭每 100 克按 116 千卡换算，参考[北京市卫健委科普](https://wjw.beijing.gov.cn/bmfw_20143/jkzs/jksh/202411/t20241121_3947159.html)。其余营养字段留空。菜单和配料表用本地 RapidOCR，超时或失败允许手输，可设 OCR_ENABLED=0 关闭。识别匹配仅返回候选，未接入无文字菜品图像分类。OCR 结果不直接更新菜品库。菜品维护通过种子数据或数据库完成，当前没有管理员编辑页。

## 测试复现

```powershell
.venv/Scripts/python local_mysql.py pytest -v -s
.venv/Scripts/python local_mysql.py tests.browser_run
```

浏览器测试需 Edge、Node 和 Playwright。运行浏览器测试前在项目目录执行 npm install --no-save --package-lock=false playwright。OCR 测试图使用 Windows 微软雅黑。测试账号随机生成，测试数据留在隔离库。浏览器测试截图保存在本机 docs 目录，不随源码提交。

## 十分钟演示

- 0～2 分钟。游客检索菜品，登录，设置偏辣、不含花生、预算 30 元，查看理由和随机抽取。
- 2～4 分钟。4 人、200 元生成整餐，替换菜品，检查余额与冲突提示。
- 4～7 分钟。第二账号用邀请码加入，设置人均上限 50 元，两人合计上限 100 元。反馈、发起投票、改票、结束投票并保存。刷新另一端核对清单。
- 7～9 分钟。收藏和实际记录分开演示。用新账号记录 150 克米饭，核对估算和来源，再增加无营养资料的菜品，检查类别汇总。
- 9～10 分钟。核对菜单文字、手动输入配料表，说明未测设备和剩余限制。

## 2026-12-19 本地修复与第四份报告

已修复房间条件刷新回填、同成员同菜重复申请、审批历史被重算清空、成员普通偏好平均评分与搭配权重不一致。搭配权重按设计表3-11：预算利用率0.35、普通偏好0.30、类别多样性0.25、信息完整度0.10，可用 `PLAN_SCORE_WEIGHTS` 设置；单菜使用 `SCORE_WEIGHTS`。四项须非负、有限且总和为1，错误配置在启动时拒绝。

本轮 SQLite、MySQL 各25项自动化测试均24通过、1失败；新增10项回归全部通过，双 Edge 页面综合流程通过。唯一失败为 OCR 自动识别，当前虚拟环境缺少 rapidocr；人工核对降级通过。HAP、指定设备、实际断网、四人广播、三房间并发及长时间稳定性未测试。个人搭配的 `people` 仅校验范围，不据此估算菜量；同预算同菜数的1人与8人可得到相同方案。

修复前备份为 `D:/桌面/EatToday-local-fix-20261219/before-fix.zip`。本轮证据位于同目录的 `outputs`，包括双库日志、JUnit XML、浏览器日志、截图和模板格式核验。前三份正式报告经 SHA-256 比对保持不变。本轮仅同步下述源码、说明、回归测试和第四份报告；本机数据库、运行缓存、备份和原始调试日志保留在 D 盘。

本机归档中的 `run_tests.py`、`run_browser.py`、`run_mysql.py` 和 `build_final_report.py` 不属于仓库共享文件；其路径仅用于定位本次测试证据。其他成员可使用仓库的 `tests/test_api.py` 与新增的 `tests/test_local_regression.py` 复核接口和规则。测试前将 `TEMP`、`TMP`、`DATABASE_URL` 指向新的 D 盘隔离目录和数据库；MySQL 方式还需将 `MYSQLD` 设为本机有效程序路径，并用 `EATTODAY_RUNTIME_DIR` 指定 D 盘运行目录。避免复用已有测试库中的账号、记录或幂等键。

### 本次文件更新细节

- `backend/site/app.js`：首次进入或整页刷新时，回填本人的口味、忌口和人均上限；人均上限为空时恢复为空。收到预算、菜品数、人数上限的房间广播后更新对应字段；无关反馈广播不覆盖正在编辑的条件草稿。
- `backend/rooms.py`：相同成员对同一道菜的待处理申请重复提交时直接返回当前快照，不重复新增或提升版本。审批后保留“已批准/已拒绝”及原因；普通条件重算将待处理申请标为“已失效”，保留历史。申请编号持续递增，批准菜品去重，同菜待处理申请同步为已批准；审批失败不提交部分状态。
- `backend/rules.py`：先逐成员计算匹配值再取平均，避免口味简单合并后少数偏好与多数偏好同分；重复标签不增加成员权重。搭配按设计表3-11使用预算0.35、偏好0.30、类别0.25、完整度0.10，并返回 `score`；新增 `PLAN_SCORE_WEIGHTS` 及两类权重的数量、有限值、非负与总和校验。
- `local_mysql.py`：含中文路径的工程默认将独立 MySQL 实例文件保存在 `D:/EatToday-runtime`，支持 `EATTODAY_RUNTIME_DIR`；自动建立缺少的父目录。
- `tests/test_local_regression.py`：新增10项回归，覆盖7比1成员偏好、重复标签、搭配公式与排序、权重切换和非法配置、重复申请、审批留痕、拒绝与失效编号、失败回滚、本人条件回读与他人隐私。
- `docs/正式报告/今天吃啥_软件测试报告.docx`：补充第四份报告，保留模板章节编号、字体字号和表格结构；字体统一黑色，并参照前三份报告调整正式表述。填写真实双库与浏览器结果，明确OCR自动识别失败、6组未测试专项及贡献比例待核定。前三份正式报告保持原文件内容。
- `README.md`：更新报告入口、D盘运行说明和中文变更明细，区分历史阶段稿与本次报告，并记录测试结果和未验证范围。
