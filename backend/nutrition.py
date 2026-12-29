"""课程模拟营养数据与分析：每 100 克估算值，仅用于教学演示，不作医学建议。"""

from collections import Counter
from functools import lru_cache
from pathlib import Path

RICE_SOURCE = "北京市卫健委《喝粥有营养吗？》2024-11-21"
EST_SOURCE = "常见中式菜肴每 100 克参考值"
LABEL_SOURCE = "包装营养成分表（人工核对）"

GENERAL_ENERGY = 2000
PROTEIN_RANGE = (0.10, 0.15)
FAT_RANGE = (0.20, 0.30)
CARB_RANGE = (0.50, 0.65)
ACTIVITY_FACTORS = {"light": 1.55, "moderate": 1.75, "high": 2.10}
ACTIVITY_NAMES = {"light": "轻体力活动", "moderate": "中体力活动", "high": "高体力活动"}

SOURCES = [
    {
        "title": "中国营养学会《平衡膳食宝塔（2022）修订和解析》",
        "url": "http://dg.cnsoc.org/article/04/RMAbPdrjQ6CGWTwmo62hQg.html",
    },
    {
        "title": "中国营养学会《准则七 会烹会选，会看标签》及公开课件能量表",
        "url": "http://dg.cnsoc.org/article/04/jqRp8FyyRYi2YDh3bSnLKw.html",
    },
    {
        "title": "WHO《Healthy diet》",
        "url": "https://www.who.int/news-room/fact-sheets/detail/healthy-diet",
    },
    {
        "title": "FAO/WHO/UNU《Human energy requirements》第5章表5.2、5.3",
        "url": "https://www.fao.org/4/y5686e/y5686e07.htm",
    },
]

SCOPE = "适用于 18～64 岁一般健康成年人的日常饮食记录参考；孕期、哺乳期、患病、青少年及运动员等人群请咨询专业人员。"
ENERGY_CONTEXT = "能量参考用于对照全天估算摄入；只记录一餐或几餐时，记录值低于全天参考并不直接代表摄入不足。"
LIMITATIONS = (
    "不用于疾病诊断、治疗或食物过敏判断；菜肴份量、营养值与个人能量估算均为近似值。"
)
GUIDELINES = [
    "脂肪供能比 20%～30%、碳水化合物供能比 50%～65% 采用中国营养学会《中国居民膳食指南（2022）》平衡膳食宝塔解释。",
    "成人蛋白质一般按总能量 10%～15% 估算，参考 WHO《Healthy diet》说明。",
    "基础代谢采用 FAO/WHO/UNU《Human energy requirements》表 5.2 的 Schofield 性别、年龄、体重方程，乘活动系数；身高只用于 BMI 与减脂保护。",
    "已记录热量不代表全天实际摄入；营养数据缺失不按零解释，菜肴克数也不能当作生谷物、蔬菜、油或盐的重量。",
]

LABELS = {
    "energy": "能量",
    "protein": "蛋白质",
    "fat": "脂肪供能比",
    "carb": "碳水供能比",
    "veg": "蔬菜",
    "staple": "主食",
    "missing": "数据",
}


@lru_cache
def table():
    """名称 -> 每 100 克营养字典。"""
    path = Path(__file__).parents[1] / "database/nutrition.txt"
    out = {}
    for line in path.read_text("utf8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        name, kcal, protein, fat, carbs = line.split()
        out[name] = dict(
            energy_kcal=float(kcal) if "." in kcal else int(kcal),
            protein_g=float(protein),
            fat_g=float(fat),
            carbs_g=float(carbs),
            source=RICE_SOURCE if name == "米饭" else EST_SOURCE,
        )
    return out


def enrich(record, dishes):
    """给一条饮食记录补上营养数值；记录内已保存的字段优先。"""
    dish = dishes.get(record.get("dish_id"))
    n = (dish or {}).get("nutrition") or {}
    if not n.get("source"):
        n = {}
    portion = record.get("portion") or 0

    def value(own, ref):
        v = record.get(own)
        if v is None and n.get(ref) is not None:
            v = round(n[ref] * portion / 100, 1)
        return v

    return dict(
        record_date=record["record_date"],
        dish_name=record.get("dish_name") or "",
        category=record.get("category") or "未分类",
        portion=portion,
        kcal=value("estimated_kcal", "energy_kcal"),
        protein_g=value("protein_g", "protein_g"),
        fat_g=value("fat_g", "fat_g"),
        carbs_g=value("carbs_g", "carbs_g"),
    )


def _round10(value):
    return int(round(value / 10.0) * 10)


def _schofield(sex, age, weight):
    """FAO/WHO/UNU (2004) 表 5.2 成人 Schofield 基础代谢方程，kcal/天。"""
    if sex == "male":
        if age < 30:
            return 15.057 * weight + 692.2
        if age < 60:
            return 11.472 * weight + 873.1
        return 11.711 * weight + 587.7
    if age < 30:
        return 14.818 * weight + 486.6
    if age < 60:
        return 8.126 * weight + 845.6
    return 13.384 * weight + 692.6


def personal_estimate(body):
    """根据身体资料给出自动能量估算；不完整或不适用时明确标记 available=False。"""
    body = body or {}
    reason = ""
    if not body:
        reason = "尚未填写身体资料，请补充性别、年龄、体重和身高，并确认适用于一般健康成年人。"
    elif body.get("sex") not in ("male", "female"):
        reason = "请选择生理性别以估算每日参考。"
    elif body.get("age") is None:
        reason = "年龄未填写，暂时无法自动估算。"
    elif not (18 <= body.get("age") < 65):
        reason = "自动估算适用于 18～64 岁一般健康成年人；其他年龄请填写专业人员提供的每日参考。"
    elif not body.get("general_adult"):
        reason = "请确认适用于一般健康成年人，或使用自定义参考。"
    elif body.get("weight_kg") is None:
        reason = "体重未填写，暂时无法自动估算。"
    elif body.get("height_cm") is None:
        reason = "身高未填写，暂时无法自动估算。"
    elif body.get("activity") not in ACTIVITY_FACTORS:
        reason = "活动量未选择，暂时无法自动估算。"
    if reason:
        return dict(
            available=False,
            basal_kcal=None,
            maintenance_kcal=None,
            adjustment_kcal=0,
            reason=reason,
            method="",
            note="",
            bmi=None,
        )

    sex, age, weight = body["sex"], int(body["age"]), float(body["weight_kg"])
    activity = body["activity"]
    bmr = _schofield(sex, age, weight)
    factor = ACTIVITY_FACTORS[activity]
    maintenance_raw = bmr * factor
    bmi = round(weight / ((float(body["height_cm"]) / 100) ** 2), 1)
    sex_name = "男性" if sex == "male" else "女性"
    equation = (
        "15.057 × 体重 + 692.2"
        if sex == "male" and age < 30
        else "11.472 × 体重 + 873.1"
        if sex == "male" and age < 60
        else "11.711 × 体重 + 587.7"
        if sex == "male"
        else "14.818 × 体重 + 486.6"
        if age < 30
        else "8.126 × 体重 + 845.6"
        if age < 60
        else "13.384 × 体重 + 692.6"
    )
    return dict(
        available=True,
        basal_kcal=int(round(bmr)),
        maintenance_kcal=_round10(maintenance_raw),
        maintenance_raw=maintenance_raw,
        adjustment_kcal=0,
        reason="",
        bmi=bmi,
        method=(
            f"FAO/WHO/UNU《Human energy requirements》表 5.2 Schofield 方程（{sex_name}，{age} 岁）："
            f"基础代谢 = {equation} ≈ {round(bmr)} kcal/天；"
            f"{ACTIVITY_NAMES[activity]}系数取 {factor:.2f}，维持估算 ≈ {round(bmr)} × {factor:.2f} = "
            f"{maintenance_raw:.0f} kcal/天，展示时取整到 10 kcal。"
        ),
        note="减脂起点为维持估算减少 10%、最多 300 kcal；增肌为增加 5%、最多 200 kcal。两项调整是本项目透明的体验版起点，不是统一处方。",
    )


def _ranges(energy):
    def pair(ratio, divisor):
        return [
            int(round(energy * ratio[0] / divisor)),
            int(round(energy * ratio[1] / divisor)),
        ]

    return dict(
        protein_g_range=pair(PROTEIN_RANGE, 4),
        fat_g_range=pair(FAT_RANGE, 9),
        carbs_g_range=pair(CARB_RANGE, 4),
    )


def reference(target=None, body=None, goal="maintain"):
    """每日能量与三大营养素参考。自定义优先；否则按身体资料估算；不适用时用 2000 kcal 通用基线。"""
    goal = goal if goal in ("maintain", "loss", "gain") else "maintain"
    estimate = personal_estimate(body)
    custom = target is not None and target > 0

    if custom:
        energy = int(round(target))
        label = "自定义每日参考"
        personalized = False
        if estimate["available"]:
            estimate["note"] = (
                "当前采用自定义每日参考，自动估算仅供对照；" + estimate["note"]
            )
        adjustment = estimate["adjustment_kcal"]
    elif estimate["available"]:
        maintenance_raw = estimate["maintenance_raw"]
        adjustment = 0
        note_extra = ""
        if goal == "loss":
            if estimate["bmi"] is not None and estimate["bmi"] < 18.5:
                adjustment = 0
                note_extra = "当前 BMI 低于 18.5，不自动下调参考热量；如有减重需求请咨询专业人员。"
            else:
                adjustment = -int(round(min(maintenance_raw * 0.10, 300)))
        elif goal == "gain":
            adjustment = int(round(min(maintenance_raw * 0.05, 200)))
        energy = _round10(maintenance_raw + adjustment)
        estimate["adjustment_kcal"] = adjustment
        if note_extra:
            estimate["note"] = note_extra + " " + estimate["note"]
        label = "个人估算参考"
        personalized = True
    else:
        energy = GENERAL_ENERGY
        label = "默认参考（非个人需要量）"
        personalized = False
        adjustment = 0

    reference_value = dict(
        energy_kcal=energy,
        energy_label=label,
        personalized=personalized,
        custom=custom,
        goal=goal,
        **{key: value for key, value in _ranges(energy).items()},
        protein_ratio=list(PROTEIN_RANGE),
        fat_ratio=list(FAT_RANGE),
        carb_ratio=list(CARB_RANGE),
        protein_g=round(energy * 0.125 / 4, 1),
        fat_g=round(energy * 0.25 / 9, 1),
        carbs_g=round(energy * 0.575 / 4, 1),
        estimate=estimate,
        scope=SCOPE,
        energy_context=ENERGY_CONTEXT,
        limitations=LIMITATIONS,
        guidelines=list(GUIDELINES),
        sources=[dict(source) for source in SOURCES],
    )
    return reference_value


def analyze(rows, target=None, avoid=(), body=None, goal="maintain"):
    """分析指定日期的饮食记录；缺失数据不按零解释，单餐也不作全天诊断。"""
    ref = reference(target, body, goal)
    fields = ("kcal", "protein_g", "fat_g", "carbs_g")
    missing = sorted(
        {
            r.get("dish_name")
            for r in rows
            if r.get("dish_name") and any(r.get(key) is None for key in fields)
        }
    )
    estimated = [r for r in rows if r.get("kcal") is not None]
    complete = [r for r in rows if all(r.get(key) is not None for key in fields)]
    nutrient_counts = {
        "energy_kcal": sum(r.get("kcal") is not None for r in rows),
        "kcal": sum(r.get("kcal") is not None for r in rows),
        "protein_g": sum(r.get("protein_g") is not None for r in rows),
        "fat_g": sum(r.get("fat_g") is not None for r in rows),
        "carbs_g": sum(r.get("carbs_g") is not None for r in rows),
    }

    def total(key):
        return round(sum((r.get(key) or 0) for r in rows), 1)

    totals = dict(
        energy_kcal=total("kcal"),
        protein_g=total("protein_g"),
        fat_g=total("fat_g"),
        carbs_g=total("carbs_g"),
    )
    categories = Counter(r.get("category") or "未分类" for r in rows)
    coverage_note = (
        f"共 {len(rows)} 条记录，其中 {len(complete)} 条营养数据完整；"
        "估算只覆盖已记录份量，不代表全天实际摄入。"
    )

    ratios = dict(protein=None, fat=None, carb=None)
    findings, suggestions = [], []
    if not rows:
        suggestions = ["今天还没有饮食记录，去“个人选餐”记一笔，就能看到营养分析啦。"]
    elif missing:
        findings = [
            dict(
                code="missing",
                label=LABELS["missing"],
                level="warn",
                text=f"仅 {len(complete)}/{len(rows)} 条记录营养数据完整，暂不判断整体摄入比例",
            )
        ]
        suggestions = [
            f"有 {len(missing)} 条记录缺少营养数据（{'、'.join(missing[:3])}），暂未计入合计，也不做整体判断。",
            "补齐这些记录的营养信息后，比例和趋势会更完整。",
        ]
    else:
        energy = totals["energy_kcal"]
        if energy > 0:
            ratios = dict(
                protein=round(totals["protein_g"] * 4 / energy, 4),
                fat=round(totals["fat_g"] * 9 / energy, 4),
                carb=round(totals["carbs_g"] * 4 / energy, 4),
            )
        findings.append(
            dict(
                code="energy",
                label=LABELS["energy"],
                level="neutral",
                text=f"已记录能量 {energy:.0f} kcal；全天参考 {ref['energy_kcal']} kcal（{ref['energy_label']}）",
            )
        )
        if ratios["protein"] is not None:
            findings.append(
                dict(
                    code="protein",
                    label=LABELS["protein"],
                    level="neutral",
                    text=f"已记录蛋白质 {totals['protein_g']:.1f} g，供能比 {ratios['protein'] * 100:.1f}%（成人参考 10%～15%）",
                )
            )
            findings.append(
                dict(
                    code="fat",
                    label=LABELS["fat"],
                    level="neutral",
                    text=f"已记录脂肪 {totals['fat_g']:.1f} g，供能比 {ratios['fat'] * 100:.1f}%（参考 20%～30%）",
                )
            )
            findings.append(
                dict(
                    code="carb",
                    label=LABELS["carb"],
                    level="neutral",
                    text=f"已记录碳水 {totals['carbs_g']:.1f} g，供能比 {ratios['carb'] * 100:.1f}%（参考 50%～65%）",
                )
            )
        veg = categories.get("素菜", 0)
        staple = categories.get("主食", 0)
        findings.append(
            dict(
                code="veg",
                label=LABELS["veg"],
                level="neutral",
                text=f"已记录素菜 {veg} 道" if veg else "已记录餐次中暂未出现素菜",
            )
        )
        findings.append(
            dict(
                code="staple",
                label=LABELS["staple"],
                level="neutral",
                text=f"已记录主食 {staple} 道"
                if staple
                else "已记录餐次中暂未出现主食",
            )
        )
        if ratios["protein"] is not None and ratios["protein"] < PROTEIN_RANGE[0]:
            suggestions.append(
                "已记录餐次的蛋白质供能比低于成人参考区间，下一餐可以搭配一些优质蛋白食物。"
            )
        if ratios["fat"] is not None and ratios["fat"] > FAT_RANGE[1]:
            suggestions.append(
                "已记录餐次的脂肪供能比高于参考区间，下一餐可以选清淡少油的菜。"
            )
        if ratios["carb"] is not None and ratios["carb"] > CARB_RANGE[1]:
            suggestions.append(
                "已记录餐次的碳水供能比较高，下一餐可以多配蔬菜和蛋白质。"
            )
        if not veg:
            suggestions.append("已记录餐次里还没有素菜，下一餐可以加一份蔬菜。")
        suggestions.append(
            "以上只反映已记录份量，不代表全天摄入；继续记录其他餐次后再看趋势会更准确。"
        )
        if len(suggestions) == 1:
            suggestions.insert(
                0, "已记录的营养比例在参考区间内，继续按平常节奏记录即可。"
            )

    return dict(
        count=len(rows),
        estimated_count=len(estimated),
        complete_count=len(complete),
        missing=missing,
        nutrient_counts=nutrient_counts,
        totals=totals,
        reference=ref,
        ratios=ratios,
        categories=dict(categories),
        findings=findings,
        suggestions=suggestions,
        coverage_note=coverage_note,
    )


def trend(rows, end_day, days=7):
    """以 end_day 结尾的连续 days 天每日能量/蛋白质趋势。"""
    out = []
    for i in range(days - 1, -1, -1):
        d = end_day.fromordinal(end_day.toordinal() - i).isoformat()
        day_rows = [r for r in rows if r["record_date"] == d]
        est = [r for r in day_rows if r["kcal"] is not None]
        out.append(
            dict(
                date=d,
                count=len(day_rows),
                partial=len(est) != len(day_rows),
                energy_kcal=round(sum(r["kcal"] for r in est), 1) if est else None,
                protein_g=round(sum(r["protein_g"] or 0 for r in est), 1)
                if est
                else None,
            )
        )
    return out


def advice(result, for_recommendation=False):
    """根据当日分析生成推荐建议条目（含权重与匹配键）。

    单独查看一餐时不做“蛋白质不足”等判断；推荐页可按已记录比例做温和搭配提示。
    """
    if result.get("missing") or not result.get("estimated_count"):
        return []
    ratios = result.get("ratios") or {}
    if not for_recommendation:
        levels = {f["code"]: f["level"] for f in result.get("findings", [])}
        if not any(level in ("low", "high") for level in levels.values()):
            return []
    specs = []
    protein = ratios.get("protein")
    fat = ratios.get("fat")
    if protein is not None and protein < PROTEIN_RANGE[0]:
        specs.append(
            dict(
                key="protein",
                label="搭配蛋白质",
                weight=0.15,
                text="已记录餐次的蛋白质供能比低于参考区间，可以搭配一些高蛋白菜品。",
            )
        )
    if fat is not None and fat > FAT_RANGE[1]:
        specs.append(
            dict(
                key="light",
                label="清淡低脂",
                weight=0.10,
                text="已记录餐次脂肪供能比较高，推荐清淡少油的菜品。",
            )
        )
    if result.get("categories", {}).get("素菜", 0) == 0:
        specs.append(
            dict(
                key="veg",
                label="补充蔬菜",
                weight=0.12,
                text="已记录餐次还没有蔬菜，推荐搭配一份素菜。",
            )
        )
    return specs


def matches(key, dish):
    n = dish.get("nutrition") or {}
    if key == "protein":
        return (n.get("protein_g") or 0) >= 12
    if key == "veg":
        return dish.get("category") == "素菜"
    if key == "staple":
        return dish.get("category") == "主食"
    if key == "light":
        return (
            n.get("energy_kcal") is not None
            and n.get("energy_kcal") <= 120
            and (n.get("fat_g") or 0) <= 5
            and dish.get("category") != "甜品"
        )
    return False
