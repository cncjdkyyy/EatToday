import os, random, math
from decimal import Decimal
from itertools import combinations, islice
from pathlib import Path
from fastapi import HTTPException
from .nutrition import table as nutrition_table


def check(ok, msg="参数不正确", status=400):
    if not ok:
        raise HTTPException(status, msg)


def money(v, allow_zero=False):
    try:
        n = Decimal(str(v))
        check(
            n.is_finite()
            and 0 <= n < 100000000
            and n * 100 == int(n * 100)
            and (n or allow_zero)
        )
        return int(n * 100)
    except (ValueError, ArithmeticError):
        raise HTTPException(400, "金额须为正数，最多两位小数")


aliases = {
    "落花生": "花生",
    "花生仁": "花生",
    "花生油": "花生",
    "黄豆": "大豆",
    "豆腐": "大豆",
    "牛乳": "牛奶",
    "乳粉": "牛奶",
    "面粉": "小麦",
    "鸡蛋清": "鸡蛋",
}


def canonical(x):
    return aliases.get(x.strip(), x.strip())


def seed():
    rows = []
    for line in (
        (Path(__file__).parents[1] / "database/menu.txt").read_text("utf8").splitlines()
    ):
        if line.startswith("#"):
            continue
        if line.startswith("@"):
            category, cuisine, taste = line[1:].split()
            continue
        name, price, ingredients = line.split()
        rows.append(
            dict(
                id=len(rows) + 1,
                name=name,
                price=money(price),
                category=category,
                cuisine=cuisine,
                taste=taste,
                ingredients=[] if ingredients == "?" else ingredients.split(","),
                nutrition=nutrition_table().get(name),
            )
        )
    return rows


def eligible(d, banned):
    parts = {canonical(x) for x in d["ingredients"]}
    return not banned or bool(parts and not parts.intersection(map(canonical, banned)))


def configured_weights(name, default):
    values = tuple(map(float, os.getenv(name, default).split(",")))
    if len(values) != 4 or not all(math.isfinite(x) and x >= 0 for x in values) or not math.isclose(sum(values), 1):
        raise ValueError(f"{name} must contain four non-negative weights summing to 1")
    return values


weights = configured_weights("SCORE_WEIGHTS", "0.35,0.25,0.20,0.20")
plan_weights = configured_weights("PLAN_SCORE_WEIGHTS", "0.35,0.30,0.25,0.10")


def rank(menu, p):
    out = []
    unlimited = p.get("unlimited", False)
    for d in menu:
        in_budget = unlimited or p.get("min", 0) <= d["price"] <= p["budget"]
        if not in_budget or not eligible(d, p.get("avoid", [])):
            continue
        profiles = p.get("member_preferences") or [p]
        matches = [
            sum(d[field] in profile.get(key, []) for profile in profiles) / len(profiles)
            for field, key in [("taste", "taste"), ("cuisine", "cuisine")]
        ] + [1, sum(d["category"] in profile.get("goal", []) for profile in profiles) / len(profiles)]
        # 预算项只在评分中保留固定权重，不写入推荐理由（价格不对用户展示）
        why = [
            d["taste"] + "口味",
            d["cuisine"] + "菜系",
            None,
            d["category"] + "目标",
        ]
        score = sum(match * w for match, w in zip(matches, weights))
        hits = sorted(
            [(match * w, r) for match, w, r in zip(matches, weights, why) if match and r],
            reverse=True,
        )
        reason = " · ".join(r for _, r in hits[:2]) or "综合推荐"
        if not d["ingredients"]:
            reason += " · 食材待核对"
        out.append(dict(d, score=round(score, 3), reason=reason))
    return sorted(out, key=lambda d: -d["score"])


def plan(items, budget):
    total = sum(x["price"] for x in items)
    check(total <= budget, "超出预算")
    return dict(
        items=items,
        total=total,
        balance=budget - total,
        categories=sorted(set(x["category"] for x in items)),
        review=[x["name"] for x in items if not x["ingredients"]],
    )


def generate(menu, p, count, required=()):
    pool = rank(menu, dict(p, min=0))
    # Include cheapest feasible combinations even if the search limit is reached.
    required = set(required)
    fixed = [d for d in pool if d["id"] in required]
    check(len(fixed) == len(required) <= count, "申请的菜品不符合条件")
    rest = [d for d in pool if d not in fixed]
    k = count - len(fixed)
    cheapest = sorted(rest, key=lambda d: d["price"])
    limit = int(os.getenv("SEARCH_LIMIT", "3000"))
    found = {}

    def consider(group):
        items = fixed + list(group)
        cost = sum(d["price"] for d in items)
        if cost > p["budget"]:
            return
        key = tuple(sorted(x["id"] for x in items))
        diversity = len(set(x["category"] for x in items)) / count
        found[key] = (
            plan_weights[0] * cost / p["budget"]
            + plan_weights[1] * sum(x["score"] for x in items) / count
            + plan_weights[2] * diversity
            + plan_weights[3] * sum(bool(d["ingredients"]) for d in items) / count,
            items,
        )

    if len(rest) >= k:
        consider(cheapest[:k])
        if k:
            for d in cheapest[k:]:
                consider(cheapest[: k - 1] + [d])
    # Interleave categories before bounded enumeration.
    groups = {}
    for d in rest:
        groups.setdefault(d["category"], []).append(d)
    ordered = [g[i] for i in range(len(rest)) for g in groups.values() if i < len(g)]
    truncated = False
    for i, group in enumerate(islice(combinations(ordered, k), limit + 1)):
        if i == limit:
            truncated = True
            break
        consider(group)
    best = sorted(found.values(), key=lambda x: -x[0])[:3]
    return dict(
        plans=[
            dict(plan(items, p["budget"]), id=i + 1, score=round(score, 6))
            for i, (score, items) in enumerate(best)
        ],
        truncated=truncated,
        message="" if best else "无可行组合，请提高预算或减少菜品数",
    )


def random_one(items):
    check(items, "无符合预算和忌口的菜品，请调整条件")
    return random.choice(items)
