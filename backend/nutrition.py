"""课程模拟营养数据与分析：每 100 克估算值，仅用于教学演示，不作医学建议。"""
from collections import Counter
from functools import lru_cache
from pathlib import Path

RICE_SOURCE = "北京市卫健委《喝粥有营养吗？》2024-11-21"
EST_SOURCE = "课程估算：常见中式菜肴每 100 克参考值"

ENERGY_REF = 1800
PROTEIN_REF = 60
FAT_RANGE = (0.20, 0.30)
CARB_RANGE = (0.50, 0.65)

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


def reference(target=None):
    energy = target or ENERGY_REF
    return dict(
        energy_kcal=energy,
        protein_g=PROTEIN_REF,
        fat_g=round(energy * 0.25 / 9, 1),
        carbs_g=round(energy * 0.575 / 4, 1),
        fat_ratio=list(FAT_RANGE),
        carb_ratio=list(CARB_RANGE),
    )


def _level(value, ref, low, high):
    if value < ref * low:
        return "low"
    if value > ref * high:
        return "high"
    return "ok"


def analyze(rows, target=None, avoid=()):
    """rows 为 enrich() 的结果（同一用户、任意日期）。返回某日汇总请先筛选。"""
    ref = reference(target)
    est = [r for r in rows if r["kcal"] is not None]
    missing = sorted({r["dish_name"] for r in rows if r["kcal"] is None and r["dish_name"]})
    categories = Counter(r["category"] for r in rows)

    def total(key):
        return round(sum(r[key] or 0 for r in est), 1)

    totals = dict(
        energy_kcal=total("kcal"),
        protein_g=total("protein_g"),
        fat_g=total("fat_g"),
        carbs_g=total("carbs_g"),
    )
    findings, suggestions = [], []
    ratios = dict(fat=None, carb=None, protein=None)
    if est and not missing:
        macro_kcal = totals["protein_g"] * 4 + totals["fat_g"] * 9 + totals["carbs_g"] * 4
        if macro_kcal > 0:
            ratios = dict(
                protein=round(totals["protein_g"] * 4 / macro_kcal, 3),
                fat=round(totals["fat_g"] * 9 / macro_kcal, 3),
                carb=round(totals["carbs_g"] * 4 / macro_kcal, 3),
            )
        energy_level = _level(totals["energy_kcal"], ref["energy_kcal"], 0.8, 1.2)
        findings.append(
            dict(
                code="energy",
                label=LABELS["energy"],
                level=energy_level,
                text=f"估算能量 {totals['energy_kcal']:.0f} kcal，参考 {ref['energy_kcal']} kcal",
            )
        )
        protein_level = _level(totals["protein_g"], ref["protein_g"], 0.8, 1.5)
        findings.append(
            dict(
                code="protein",
                label=LABELS["protein"],
                level=protein_level,
                text=f"蛋白质 {totals['protein_g']:.1f} g，参考 {ref['protein_g']} g",
            )
        )
        if ratios["fat"] is not None:
            fat_level = (
                "low" if ratios["fat"] < FAT_RANGE[0] else "high" if ratios["fat"] > FAT_RANGE[1] else "ok"
            )
            carb_level = (
                "low" if ratios["carb"] < CARB_RANGE[0] else "high" if ratios["carb"] > CARB_RANGE[1] else "ok"
            )
            findings.append(
                dict(
                    code="fat",
                    label=LABELS["fat"],
                    level=fat_level,
                    text=f"脂肪供能比 {ratios['fat'] * 100:.0f}%，参考 20%–30%",
                )
            )
            findings.append(
                dict(
                    code="carb",
                    label=LABELS["carb"],
                    level=carb_level,
                    text=f"碳水供能比 {ratios['carb'] * 100:.0f}%，参考 50%–65%",
                )
            )
        veg = categories.get("素菜", 0)
        staple = categories.get("主食", 0)
        findings.append(
            dict(
                code="veg",
                label=LABELS["veg"],
                level="ok" if veg else "low",
                text=f"素菜 {veg} 道" if veg else "今天还没有吃蔬菜（素菜）",
            )
        )
        findings.append(
            dict(
                code="staple",
                label=LABELS["staple"],
                level="ok" if staple else "low",
                text=f"主食 {staple} 道" if staple else "今天还没有吃主食",
            )
        )
        levels = {f["code"]: f["level"] for f in findings}
        if levels["protein"] == "low":
            suggestions.append("再来点优质蛋白吧，比如鱼虾、鸡蛋、牛奶、豆制品或瘦肉。")
        if levels["veg"] == "low":
            suggestions.append("别忘了加点蔬菜，像清炒西兰花、蒜蓉生菜都很不错。")
        if levels["staple"] == "low":
            suggestions.append("配点主食会更均衡，米饭、杂粮饭或蒸玉米都可以。")
        if levels.get("fat") == "high":
            suggestions.append("今天油脂有点多，下顿清淡一些，少选油炸、红烧和重油菜。")
        if levels.get("carb") == "high":
            suggestions.append("甜食和含糖饮料可以少一点，多配些蔬菜和蛋白质会更舒服。")
        if levels["energy"] == "high":
            suggestions.append("今天的能量已经超过参考目标啦，下一餐清淡低脂一点就好。")
        if levels["energy"] == "low":
            suggestions.append("今天吃得有点少，可以适当加点主食或加餐。")
        if avoid:
            suggestions = ["结合已记录的营养比例和个人忌口，在推荐页挑下一餐吧。"]
    elif rows:
        findings.append(
            dict(
                code="missing",
                label=LABELS["missing"],
                level="warn",
                text=f"仅 {len(est)}/{len(rows)} 条记录有营养数据，暂不判断全天摄入",
            )
        )
    if missing:
        suggestions.append(
            f"有 {len(missing)} 种记录缺少营养数据（{'、'.join(missing[:3])}），暂时没算进合计。"
        )
    if not rows:
        suggestions = ["今天还没有饮食记录，去“个人选餐”记一笔，就能看到营养分析啦。"]
    elif est and not suggestions:
        suggestions = ["各项营养都挺均衡，继续保持就好。"]

    return dict(
        count=len(rows),
        estimated_count=len(est),
        missing=missing,
        totals=totals,
        reference=ref,
        ratios=ratios,
        categories=dict(categories),
        findings=findings,
        suggestions=suggestions,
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
                protein_g=round(sum(r["protein_g"] or 0 for r in est), 1) if est else None,
            )
        )
    return out


def advice(result):
    """根据当日分析生成推荐建议条目（含权重与匹配键）。"""
    if result["missing"] or not result["estimated_count"]:
        return []
    levels = {f["code"]: f["level"] for f in result["findings"]}
    totals, ref = result["totals"], result["reference"]
    specs = []
    if levels.get("protein") == "low":
        need = max(0.0, ref["protein_g"] - totals["protein_g"])
        specs.append(
            dict(
                key="protein",
                label="补充蛋白质",
                weight=0.15,
                text=f"今天蛋白质还差 {need:.0f} 克，优先推荐高蛋白菜品。",
            )
        )
    if levels.get("veg") == "low":
        specs.append(
            dict(key="veg", label="补充蔬菜", weight=0.12, text="今天还没有吃蔬菜，推荐搭配一份素菜。")
        )
    if levels.get("staple") == "low":
        specs.append(
            dict(key="staple", label="补充主食", weight=0.08, text="今天还没有吃主食，建议搭配一份主食。")
        )
    if levels.get("fat") == "high" or levels.get("energy") == "high":
        specs.append(
            dict(key="light", label="清淡低脂", weight=0.10, text="今天脂肪或能量偏高，推荐清淡低脂菜品。")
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
