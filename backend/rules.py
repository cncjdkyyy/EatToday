import os, random
from decimal import Decimal
from itertools import combinations, islice
from pathlib import Path
from fastapi import HTTPException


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
            )
        )
    return rows


def eligible(d, banned):
    parts = {canonical(x) for x in d["ingredients"]}
    return not banned or bool(parts and not parts.intersection(map(canonical, banned)))


weights = list(map(float, os.getenv("SCORE_WEIGHTS", "0.35,0.25,0.20,0.20").split(",")))


def rank(menu, p):
    out = []
    for d in menu:
        if not p.get("min", 0) <= d["price"] <= p["budget"] or not eligible(
            d, p.get("avoid", [])
        ):
            continue
        matches = [d[k] in p.get(k, []) for k in ["taste", "cuisine"]] + [
            True,
            d["category"] in p.get("goal", []),
        ]
        why = [
            d["taste"] + "口味",
            d["cuisine"] + "菜系",
            "预算内",
            d["category"] + "目标",
        ]
        hits = sorted(
            [(w, r) for ok, w, r in zip(matches, weights, why) if ok], reverse=True
        )
        out.append(
            dict(
                d,
                score=round(sum(w for w, _ in hits), 3),
                reason=" · ".join(r for _, r in hits[:2])
                + (" · 食材待核对" if not d["ingredients"] else ""),
            )
        )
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
            0.35 * sum(x["score"] for x in items) / count
            + 0.30 * diversity
            + 0.25 * cost / p["budget"]
            + 0.10 * sum(bool(d["ingredients"]) for d in items) / count,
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
            dict(plan(items, p["budget"]), id=i + 1)
            for i, (_, items) in enumerate(best)
        ],
        truncated=truncated,
        message="" if best else "无可行组合，请提高预算或减少菜品数",
    )


def random_one(items):
    check(items, "无符合预算和忌口的菜品，请调整条件")
    return random.choice(items)
