from docx import Document
from docx.shared import Pt, Cm
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from pathlib import Path
from copy import deepcopy
import os

os.chdir(Path(__file__).parent)
d = Document("课程要求/4. 软件测试报告模板.docx")
src = Document(next(Path("正式报告").glob("*设计*.docx")))
p = d.paragraphs


def setp(i, s):
    for r in p[i].runs:
        r.text = ""
    (p[i].runs[0] if p[i].runs else p[i].add_run()).text = s


texts = {
    25: "记录“今天吃啥”课程原型的本机测试范围、复现条件和已发现问题，为小组安排鸿蒙端联调及验收提供依据。",
    27: "课程指导教师、项目组成员及现场验收人员。",
    29: "系统面向个人选餐和小组聚餐。用户可按预算和忌口筛选菜品，成员在同一房间提交条件、反馈、投票并保存清单。当前在 Windows 上运行 FastAPI 和 MySQL，使用浏览器验证共享业务界面。OpenHarmony 工程尚未完成构建验证。",
    31: "第 2 章界定测试条件，第 3 章列出步骤与预期，第 4 章汇总两轮证据和缺陷，第 5 章说明交付限制。",
    33: "以下术语用于解释测试数据的统计方式。",
    36: "（1）项目小组，《今天吃啥》软件领域调研与需求构思，第 6 章。用于确定个人推荐与多人协同的优先级。\n（2）项目小组，《今天吃啥》软件需求规格说明书，第 3、4 章。测试范围依据 F-01～F-18，验收场景依据 A1～A6。\n（3）项目小组，《今天吃啥》软件设计规格说明书，第 3 章。用于核对预算计算、房间快照与投票轮次。\n（4）南京航空航天大学，课程设计说明及软件测试报告模板。\n（5）项目小组，2026 年 12 月 17 日初测、回归测试和双浏览器联调记录，见项目内的测试证据目录。",
    39: "确认推荐结果遵守硬性限制，验证预算计算、成员权限和投票一致性，检查记录增删后的汇总。",
    40: "以需求 A1～A6 为主线。自动化结果按独立测试函数计数，浏览器流程另计一项。一次用例内的重复请求不重复计数。",
    42: "仅对已执行的环境给出结果。设备验收项另列，不将未执行项记为通过。",
    46: "按正常流程、边界值、权限与状态转换组织用例。对同一用户重复投票、不同用户越权读取、旧版本提交及断开连接进行对照。",
    56: "TC-01～TC-11 覆盖功能及性能，TC-12 为独立的双浏览器端到端流程。",
    59: "异常用例均以服务端响应和写入后的状态为判断依据。",
    68: "统计开发过程中可复现并已修复的问题。两轮用例总数存在重叠，汇总仅取回归轮次。",
    72: "下表保留修复记录。实际分工和贡献比例待小组核定。",
    75: "第一次启动隔离实例时，MySQL 对含中文的数据目录解析失败。将实例移到用户目录下的英文路径后恢复。首次截图发现长账号挤压标题，调整账号按钮宽度及省略规则后重新截图。",
    78: "本轮 15 项自动化用例及 1 项双浏览器流程通过。推荐和整餐接口各请求 20 次，按耗时由小到大取第 19 个，分别为 16.67 ms 和 47.53 ms。双用户条件提交至收到通知的一次观测为 33.52 ms，含客户端调用及服务端计算。以上为本机数据。",
    80: "待测项目包括 HAP 构建安装、设备端图片选择、稳定局域网首屏、四人广播、实际断网恢复和三房间并发。A6 只覆盖合成文字图与手工降级。仅米饭有来源明确的热量数据，未接入无文字单菜图分类。",
    82: "本机原型通过本轮用例。暂不判定整体验收通过。待指定设备完成 A1～A6 复测、核对小组分工并补录数据后再定稿。",
}
for i, s in texts.items():
    setp(i, s)
for i in (55, 58, 71):
    setp(i, p[i].text.replace("（模板）", ""))


def table(i, rows):
    t = d.tables[i]
    while len(t.rows) > 1:
        t._tbl.remove(t.rows[-1]._tr)
    t.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
    for line in rows:
        vals = line.split("|")
        row = t.add_row()
        row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
        assert len(vals) == len(row.cells), (i, line)
        for cell, v in zip(row.cells, vals):
            cell.text = v
            a = cell.paragraphs[0]
            a.paragraph_format.line_spacing = 1.15
            a.paragraph_format.space_before = Pt(3)
            a.paragraph_format.space_after = Pt(3)
            for r in a.runs:
                r.font.size = Pt(9 if len(vals) > 4 else 10.5)


table(0, ["1|2026-12-17|项目组|记录本机测试和待验收项|0.1"])
table(
    1,
    [
        "P95|按耗时排序的第 95 百分位数。",
        "快照|服务端保存的房间当前状态，包含方案、票数及版本。",
        "OCR|从菜单或配料表图片读取文字，需人工核对。",
    ],
)
table(
    2,
    [
        "测试范围|个人推荐、搭配、协同决策、记录、收藏和文字识别。",
        "环境|本机独立数据库，浏览器会话相互隔离。",
        "依据|需求 F-01～F-18、验收场景 A1～A6。",
        "测试数据|100 道模拟菜品，临时账号及合成菜单文字图。",
        "限制|无鸿蒙设备实测，性能结果不外推至移动设备。",
    ],
)
table(
    3,
    [
        "规则测试|是|别名过滤及食材缺失。",
        "集成测试|是|HTTP、WebSocket、数据库读写。",
        "系统测试|部分|Edge 双会话。",
        "性能测试|部分|推荐与整餐接口。",
        "兼容性测试|待测|课程指定 SDK 和设备。",
        "验收测试|待测|真实终端及网络。",
    ],
)
table(
    4,
    [
        "硬件|开发机|Windows 本机，未采集硬件负载。",
        "软件|运行环境|Python 3.14.3、MySQL 8.0.45、FastAPI。",
        "网络|本机回环|测试数据库 13387，界面服务 18765。",
        "设备|浏览器|Edge 两个独立上下文，390 × 844。",
        "数据|初始化|database/menu.txt 与测试脚本。",
    ],
)
table(
    5,
    [
        "pytest|接口断言和耗时记录。",
        "Playwright|操作两个独立会话并截图。",
        "RapidOCR|识别合成中文菜单文字。",
        "MySQL|保存用户、记录与房间快照。",
    ],
)
table(
    6,
    [
        f"{s}|{n}|{n}|{n}|0|0|100%"
        for s, n in [("功能与性能", 11), ("异常与边界", 4), ("双会话", 1), ("合计", 16)]
    ],
)
cases = [
    "菜品|食材缺失|已初始化|读取菜品并检查花生别名|排除未知及冲突|100 道，过滤通过",
    "推荐|A1 忌口|已登录|偏辣、禁花生、30 元|排除花生并解释|排序和过滤通过",
    "搭配|A2 替换|已登录|4 人 200 元，换菜|至少两套，余额正确|通过",
    "房间|A3/A4 同步|双账号|提交人均 40，断开后改票再连|上限 80，票数一致|通过",
    "投票|平票|两人|零票关票，再各投一套|先退回，再保留并列|通过",
    "反馈|改选加菜|有方案|先赞后反对，审批加菜|覆盖反馈，版本更新|通过",
    "记录|A5 汇总|无记录|写两条、重复请求、删一条|最终一条|通过",
    "收藏|取消|已登录|收藏菜品 1 再取消|收藏清空|通过",
    "性能|接口耗时|100 道菜|两接口各 20 次|P95 ≤ 3 秒|均通过",
    "营养|周汇总|已有米饭|记录 150 克|估算 174 kcal|通过",
    "识别|A6 文字|合成图片|上传宫保鸡丁 26 元|读出菜名|菜名与金额识别通过",
    "界面|端到端|双会话|注册、推荐、记录、建房、投票|双方看到保存结果|通过",
]
table(7, [f"TC-{i:02}|" + s for i, s in enumerate(cases, 1)])
table(
    8,
    [
        "EC-01|认证|错误口令|重复注册并尝试错误密码|拒绝|通过",
        "EC-02|版本|旧票与越权|调预算后投旧票，非成员读取|409 和 403|通过",
        "EC-03|降级|关闭 OCR|上传后手输落花生|命中花生|通过",
        "EC-04|边界|非法金额和数量|输入 0、负数、三位小数或 9 道菜|拒绝|通过",
    ],
)
table(
    9,
    [
        "初测|未单列|12 月 17 日|13 项自动化通过|待核定",
        "回归|未单列|12 月 17 日|15 项自动化及 1 项界面通过|待核定",
    ],
)
table(
    10,
    [
        "本轮计划用例数|16",
        "已执行用例数|16",
        "通过用例数|16",
        "失败用例数|0",
        "阻塞用例数|0",
        "本轮通过率|100%",
    ],
)
table(11, ["数量|0|0|1|1|2"])
table(12, ["数量|0|0|2|0|2"])
table(
    13,
    [
        "B-01|环境|中文路径导致独立库启动失败|一般|高|已修复|待核定",
        "B-02|界面|长用户名挤压标题|轻微|中|已修复|待核定",
    ],
)

d.add_heading("附录　浏览器联调截图", 1)
a = d.add_paragraph()
for name in ["personal", "room", "health"]:
    a.add_run().add_picture("测试证据/{}.png".format(name), width=Cm(4.75))
d.add_paragraph(
    "图 1　从左至右依次为个人推荐、多人投票和当日记录。截图来自 Edge 移动尺寸视口。"
)
d.add_paragraph(
    "测试证据：docs/测试证据中的 mysql-test.txt、regression.txt、browser.txt。米饭参考值来源：北京市卫生健康委员会《喝粥有营养吗？》（2024 年 11 月 21 日）。"
)
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
import re

# Retain the test template's headings, data and column labels. Reuse
# the approved design report's cover and paragraph styles.
body = d._element.body
ref = src._element.body
for node in list(body):
    if node is p[23]._p:
        break
    body.remove(node)
for i, node in enumerate(list(ref)[:24]):
    body.insert(i, deepcopy(node))
cover = d.paragraphs
cover[4].runs[0].text = "软件测试报告"
for i in [8, 11, 14, 17]:
    cover[i].runs[-1].text = "待核定"
cover[18].runs[5].text = "  17"
history = d.tables[0]
while len(history.rows) > 2:
    history._tbl.remove(history.rows[-1]._tr)
for c, value in zip(
    history.rows[1].cells,
    ["1", "2026-12-17", "项目组", "记录本机测试、缺陷修复和待验收项目。", "V0.1"],
):
    a = c.paragraphs[0]
    for r in a.runs:
        r.text = ""
    (a.runs[0] if a.runs else a.add_run()).text = value
    for extra in c.paragraphs[1:]:
        c._tc.remove(extra._p)

for node in list(d.styles.element):
    d.styles.element.remove(node)
for node in src.styles.element:
    d.styles.element.append(deepcopy(node))
sec = d.sections[-1]
for key in [
    "page_width",
    "page_height",
    "left_margin",
    "right_margin",
    "top_margin",
    "bottom_margin",
    "header_distance",
    "footer_distance",
]:
    setattr(sec, key, getattr(src.sections[-1], key))
sec.different_first_page_header_footer = True
grid = sec._sectPr.find(qn("w:docGrid"))
if grid is not None:
    sec._sectPr.remove(grid)
sec._sectPr.append(deepcopy(src.sections[-1]._sectPr.find(qn("w:docGrid"))))
footer = sec.footer.paragraphs[0]
footer.clear()
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
footer.paragraph_format.first_line_indent = Pt(0)
field = OxmlElement("w:fldSimple")
field.set(qn("w:instr"), "PAGE")
footer._p.append(field)
toc = p[23].insert_paragraph_before()


def marker(kind):
    x = OxmlElement("w:fldChar")
    x.set(qn("w:fldCharType"), kind)
    toc.add_run()._r.append(x)


marker("begin")
code = OxmlElement("w:instrText")
code.text = r' TOC \o "1-2" \h \z \u '
toc.add_run()._r.append(code)
marker("separate")
toc.add_run("请在 Word 中更新目录")
marker("end")


def styled(a, t, style="Normal"):
    a.clear()
    if a._p.pPr is not None:
        a._p.remove(a._p.pPr)
    a.style = style
    a.add_run(t)


for i in range(23, 84):
    a = p[i]
    text = a.text.strip()
    if not text:
        a._p.getparent().remove(a._p)
        continue
    if i in texts:
        if i == 36:
            refs = text.splitlines()
            for ref_text in refs[:-1]:
                a.insert_paragraph_before(ref_text, style="Normal")
            text = refs[-1]
        styled(a, text)
    else:
        text = text.replace("、", ". ", 1).replace("\u3000", " ")
        level = (
            1
            if i in [23, 37, 44, 61, 76]
            else 3
            if i in [53, 55, 58, 67, 71, 74]
            else 2
        )
        styled(a, text, "Heading " + str(level))
        a.paragraph_format.keep_with_next = True
        if level == 1:
            a.paragraph_format.page_break_before = True

titles = [
    "",
    "表1-1  术语与缩略语",
    "表2-1  测试约束与限制",
    "表3-1  测试策略与方法",
    "表3-2  测试环境",
    "表3-3  测试工具",
    "表3-4  测试用例汇总",
    "表3-5  功能测试用例",
    "表3-6  异常与边界测试用例",
    "表4-1  测试执行进度",
    "表4-2  回归测试结果",
    "表4-3  缺陷严重程度分布",
    "表4-4  缺陷状态分布",
    "表4-5  缺陷列表",
]
widths = {
    1: [25, 75],
    2: [25, 75],
    3: [24, 18, 58],
    4: [18, 21, 61],
    5: [27, 73],
    6: [24, 16, 12, 12, 12, 12, 12],
    7: [10, 10, 13, 13, 21, 17, 16],
    8: [12, 13, 18, 22, 20, 15],
    9: [14, 16, 20, 34, 16],
    10: [60, 40],
    11: [25, 15, 15, 15, 15, 15],
    12: [25, 15, 15, 15, 15, 15],
    13: [12, 13, 29, 12, 10, 12, 12],
}
for i, t in enumerate(d.tables):
    if not i:
        continue
    cap = d.add_paragraph()
    cap._p.append(deepcopy(src.paragraphs[53]._p.pPr))
    run = cap.add_run(titles[i])
    run._r.insert(0, deepcopy(src.paragraphs[53].runs[0]._r.rPr))
    t._tbl.addprevious(cap._p)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    for key in ["tblW", "tblInd", "tblpPr", "tblBorders"]:
        for n in t._tbl.tblPr.findall(qn("w:" + key)):
            t._tbl.tblPr.remove(n)
    for col, w in zip(t.columns, widths[i]):
        col.width = Cm(14.6 * w / 100)
    for j, row in enumerate(t.rows):
        row.height = None
        for c, w in zip(row.cells, widths[i]):
            c.width = Cm(14.6 * w / 100)
            c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            txt = c.text.strip()
            c.text = txt
            a = c.paragraphs[0]
            a.paragraph_format.first_line_indent = Pt(0)
            a.paragraph_format.space_before = Pt(3)
            a.paragraph_format.space_after = Pt(3)
            a.paragraph_format.line_spacing = 1.12
            a.paragraph_format.keep_with_next = j == 0 or (i != 7 and j < len(t.rows)-1)
            a.alignment = (
                WD_ALIGN_PARAGRAPH.CENTER
                if j == 0 or len(txt) < 11
                else WD_ALIGN_PARAGRAPH.LEFT
            )
            for r in a.runs:
                r.font.size = Pt(9 if len(row.cells) >= 6 else 10.5)
                r.bold = j == 0
for a in d.paragraphs:
    if a.text.startswith("附录"):
        a.style="Heading 1"
        a.paragraph_format.page_break_before = True
    if a.text.startswith("3.3 "):
        a.paragraph_format.page_break_before = True
    if a._p.xpath(".//w:drawing") or a.text.startswith("图 1"):
        a.alignment = 1
        a.paragraph_format.first_line_indent = Pt(0)
        a.paragraph_format.line_spacing = 1.0
d.save("本机预览_软件测试报告.docx")
